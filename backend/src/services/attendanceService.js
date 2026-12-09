import { Op } from 'sequelize';
import { Attendance, Employee, Shift, Kiosk, SystemSetting } from '../models/index.js';

const DUPLICATE_COOLDOWN_SECONDS = 240; // 4 minutes cooldown to prevent accidental duplicate punches
export const MAX_MONTHLY_PERMISSIONS = 2;
export const MAX_PERMISSION_HOURS_PER_USE = 1.0;

/**
 * Helper to parse time string like "09:00:00" or "09:00" on a given base date into Date object
 */
function parseTimeToDate(dateStr, timeStr) {
  if (!timeStr) return null;
  const parts = timeStr.split(':');
  const d = new Date(dateStr + 'T00:00:00');
  d.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), parseInt(parts[2] || '0', 10), 0);
  return d;
}

/**
 * Format Date as readable local IST time (e.g., "09:05 am")
 */
function formatShortTime(dateInput) {
  return new Date(dateInput).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Get IST hour (0-23) for smart punch labeling (Lunch Out / Evening Out vs extra Punch Out)
 */
function getIstHourDecimal(dateInput) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  }).formatToParts(new Date(dateInput));
  const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
  const m = Number(parts.find(p => p.type === 'minute')?.value || 0);
  return h + m / 60;
}

/**
 * Format remaining cooldown seconds into readable text (e.g., "3 min 40 sec")
 */
function formatWaitDuration(totalSeconds) {
  const safeSec = Math.max(1, Math.ceil(totalSeconds));
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  if (mins > 0 && secs > 0) return `${mins} min ${secs} sec`;
  if (mins > 0) return `${mins} min`;
  return `${secs} sec`;
}

/**
 * Safely parse punch_logs JSON array from an Attendance record.
 * Falls back to legacy 4 columns for older records created before multi-punch logging.
 */
export function parsePunchLogs(attRecord) {
  if (attRecord?.punch_logs) {
    try {
      const parsed = typeof attRecord.punch_logs === 'string'
        ? JSON.parse(attRecord.punch_logs)
        : attRecord.punch_logs;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .filter(entry => entry && entry.timestamp)
          .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      }
    } catch {
      // Fall through to legacy column reconstruction
    }
  }

  const legacy = [];
  if (attRecord?.morning_in_punch) {
    legacy.push({ seq: 1, direction: 'IN', label: 'Morning In', timestamp: new Date(attRecord.morning_in_punch).toISOString() });
  }
  if (attRecord?.lunch_out_punch) {
    legacy.push({ seq: 2, direction: 'OUT', label: 'Lunch Out', timestamp: new Date(attRecord.lunch_out_punch).toISOString() });
  }
  if (attRecord?.lunch_in_punch) {
    legacy.push({ seq: 3, direction: 'IN', label: 'Lunch In', timestamp: new Date(attRecord.lunch_in_punch).toISOString() });
  }
  if (attRecord?.evening_out_punch) {
    legacy.push({ seq: 4, direction: 'OUT', label: 'Evening Out', timestamp: new Date(attRecord.evening_out_punch).toISOString() });
  }
  return legacy.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

/**
 * Calculates daily attendance hours across all 6 factory scenarios:
 *
 * 1. Standard 8h shift -> 8.00h worked, 0h OT, 0h shortfall.
 * 2. Standard shift + extra work -> 8.00h regular + excess OT (1.0x straight rate).
 * 3. Additional OUT/IN for Office Work matched with verified Physical Slip ->
 *    office_slip_hours added to inside-factory worked hours to tally 8h (and OT if >8h).
 * 4. Approved 1-hour Monthly Permission (max 2/month) ->
 *    permission_hours (<= 1.0h) credits up to the 8.00h tally ONLY (never creates OT).
 * 5. Permissions exhausted, personal exit taken, worker stays past shift to make up time ->
 *    inside-factory hours reach 8.00h -> 0h OT, 0h shortfall (no deduction).
 * 6. Permissions exhausted, personal exit taken, worker does NOT stay past shift ->
 *    effective hours < 8.00h -> shortfall_hours = 8.00 - effective -> salary deducted accordingly.
 */
export function calculateAttendanceHours(attRecord, shift, employee = null) {
  const empMeta = employee || attRecord?.employee || null;
  const isPartTime = String(empMeta?.employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME';
  const isNoLunchException = Boolean(empMeta?.no_lunch_punch);

  const logs = parsePunchLogs(attRecord);

  let totalWorkedMs = 0;
  let totalOutsideMs = 0;
  const outsideIntervals = [];

  let activeInTime = null;
  let lastOutTime = null;

  for (const log of logs) {
    const ts = new Date(log.timestamp).getTime();
    if (Number.isNaN(ts)) continue;

    if (log.direction === 'IN') {
      if (lastOutTime !== null && ts > lastOutTime) {
        const gapMs = ts - lastOutTime;
        totalOutsideMs += gapMs;
        outsideIntervals.push({
          outTime: new Date(lastOutTime).toISOString(),
          inTime: new Date(ts).toISOString(),
          durationHours: Math.round((gapMs / (1000 * 60 * 60)) * 100) / 100,
        });
        lastOutTime = null;
      }
      if (activeInTime === null) {
        activeInTime = ts;
      }
    } else if (log.direction === 'OUT') {
      if (activeInTime !== null && ts > activeInTime) {
        totalWorkedMs += (ts - activeInTime);
        activeInTime = null;
      }
      lastOutTime = ts;
    }
  }

  const insideHours = Math.round((totalWorkedMs / (1000 * 60 * 60)) * 100) / 100;
  const outsideHours = Math.round((totalOutsideMs / (1000 * 60 * 60)) * 100) / 100;
  const officeSlipHours = Math.max(0, Math.round((Number(attRecord?.office_slip_hours) || 0) * 100) / 100);

  // Sunday detection (IST calendar day)
  const dateObj = attRecord?.date ? new Date(attRecord.date + 'T12:00:00+05:30') : null;
  const isSunday = dateObj ? dateObj.getDay() === 0 : false;

  // PART-TIME RULE: Pure hourly salary (including full-day Sunday); NO OT, NO 8-hour shortfall penalty, NO permission burn
  if (isPartTime) {
    const totalPartTimeHours = Math.round((insideHours + officeSlipHours) * 100) / 100;
    return {
      inside_hours: insideHours,
      office_slip_hours: officeSlipHours,
      permission_hours_applied: 0,
      hours_worked: totalPartTimeHours,
      ot_hours: 0,
      outside_hours: outsideHours,
      outside_intervals: outsideIntervals,
      shortfall_hours: 0,
      required_hours: 0,
      is_sunday_comp: false,
      daily_status: 'PRESENT',
    };
  }

  // Standard 8.00-hour required daily tally for Full-Time employees (including No-Lunch exception employees)
  let scheduledHours = 8.0;
  let isLate = false;

  if (shift && !isNoLunchException) {
    const shiftStart = parseTimeToDate(attRecord.date, shift.morning_in);
    let shiftEnd = parseTimeToDate(attRecord.date, shift.evening_out);
    let lunchStart = parseTimeToDate(attRecord.date, shift.lunch_out);
    let lunchEnd = parseTimeToDate(attRecord.date, shift.lunch_in);

    if (shiftStart && shiftEnd) {
      if (shiftEnd <= shiftStart) {
        shiftEnd.setDate(shiftEnd.getDate() + 1);
      }
      let lunchDuration = 0.5;
      if (lunchStart && lunchEnd) {
        if (lunchStart < shiftStart) {
          lunchStart.setDate(lunchStart.getDate() + 1);
        }
        if (lunchEnd <= lunchStart) {
          lunchEnd.setDate(lunchEnd.getDate() + 1);
        }
        lunchDuration = (lunchEnd - lunchStart) / (1000 * 60 * 60);
      }
      const totalShiftTime = (shiftEnd - shiftStart) / (1000 * 60 * 60);
      const computedScheduled = Math.round((totalShiftTime - lunchDuration) * 100) / 100;
      if (computedScheduled > 0) {
        scheduledHours = computedScheduled;
      }
    }

    const firstIn = logs.find(l => l.direction === 'IN')?.timestamp || attRecord.morning_in_punch;
    if (firstIn && shiftStart) {
      const actualStart = new Date(firstIn);
      if (actualStart.getTime() > shiftStart.getTime() + (15 * 60 * 1000)) {
        isLate = true;
      }
    }
  } else if (shift && isNoLunchException) {
    // 3 exception members: In & Out only to tally strictly 8.00 hours (no lunch punches required)
    scheduledHours = 8.0;
  }

  // Verified Office Work Physical Slip hours count as valid company work
  const workWithOfficeSlip = Math.round((insideHours + officeSlipHours) * 100) / 100;

  // Approved Monthly Permission (max 1.00 hr) ONLY tallies up to scheduledHours (never creates OT)
  const rawPermission = Math.min(
    MAX_PERMISSION_HOURS_PER_USE,
    Math.max(0, Math.round((Number(attRecord?.permission_hours) || 0) * 100) / 100)
  );
  const appliedPermission = workWithOfficeSlip < scheduledHours
    ? Math.min(rawPermission, Math.round((scheduledHours - workWithOfficeSlip) * 100) / 100)
    : 0;

  const effectiveWorked = Math.round((workWithOfficeSlip + appliedPermission) * 100) / 100;

  // Strict 8-hour tally before OT: only work strictly exceeding scheduledHours counts as OT
  // If shift OT multiplier is explicitly 0, OT hours still recorded or 0? Keep ot_hours tracked, and otPay = 0 when multiplier = 0!
  const otHours = effectiveWorked > scheduledHours
    ? Math.round((effectiveWorked - scheduledHours) * 100) / 100
    : 0;

  const lastLog = logs.length > 0 ? logs[logs.length - 1] : null;
  const hasCompletedSession = lastLog?.direction === 'OUT';

  const shortfallHours = (hasCompletedSession || effectiveWorked > 0) && effectiveWorked < scheduledHours
    ? Math.round((scheduledHours - effectiveWorked) * 100) / 100
    : 0;

  let dailyStatus = 'PRESENT';
  if (isLate && appliedPermission === 0 && !isSunday) {
    dailyStatus = 'LATE';
  } else if (hasCompletedSession && effectiveWorked > 0 && effectiveWorked < (scheduledHours / 2)) {
    dailyStatus = 'HALF_DAY';
  }

  // Full-Time employee working on Sunday -> automatically flagged as Sunday Compensatory Work (compensates religious holiday)
  const isSundayComp = Boolean(isSunday && (logs.length > 0 || effectiveWorked > 0));

  return {
    inside_hours: insideHours,
    office_slip_hours: officeSlipHours,
    permission_hours_applied: appliedPermission,
    hours_worked: effectiveWorked,
    ot_hours: otHours,
    outside_hours: outsideHours,
    outside_intervals: outsideIntervals,
    shortfall_hours: shortfallHours,
    required_hours: scheduledHours,
    is_sunday_comp: isSundayComp,
    daily_status: dailyStatus,
  };
}

/**
 * Executes a punch action with Morning In, Lunch Out/In, Evening Out, plus unlimited
 * intermediate IN/OUT logging and 4-minute duplicate punch cooldown.
 */
export async function processPunch({
  employee_id,
  kiosk_id,
  punch_type, // Optional explicit legacy type (1-4); omitted for automatic alternating IN/OUT
  timestamp = new Date(),
  synced_offline = false,
  offline_txn_id = null,
  bypassStartDateCheck = false,
}) {
  const punchDate = new Date(timestamp);
  const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(punchDate);

  // 0. Check HR-configured Go-Live Attendance Start Date (blocks real kiosk punches before start date)
  if (!bypassStartDateCheck) {
    try {
      const setting = await SystemSetting.findOne({ where: { key: 'attendance_start_date' } });
      if (setting && setting.value && /^\d{4}-\d{2}-\d{2}$/.test(setting.value) && dateStr < setting.value) {
        throw new Error(`Attendance marking starts on ${setting.value}.`);
      }
    } catch (settingErr) {
      if (settingErr.message && settingErr.message.startsWith('Attendance marking starts on')) {
        throw settingErr;
      }
    }
  }

  // 1. Verify Employee is active
  const employee = await Employee.findByPk(employee_id, {
    include: [{ model: Shift, as: 'shift' }]
  });

  if (!employee) {
    throw new Error('Employee not found');
  }

  if (employee.status !== 'ACTIVE') {
    throw new Error('Attendance denied: Employee account is inactive');
  }

  // 2. Verify Kiosk is active if kiosk_id provided
  if (kiosk_id) {
    const kiosk = await Kiosk.findByPk(kiosk_id);
    if (!kiosk) {
      throw new Error('Attendance terminal not registered');
    }
    if (!kiosk.is_active) {
      throw new Error('Attendance denied: Terminal is inactive');
    }
    await kiosk.update({ last_synced_at: new Date() });
  }

  // 3. Check for offline idempotence if transaction ID is present
  if (offline_txn_id) {
    const existingTxn = await Attendance.findOne({ where: { offline_txn_id } });
    if (existingTxn) {
      return { attendance: existingTxn, message: 'Attendance punch already recorded' };
    }
  }

  // 4. Find or create daily attendance record
  let attendance = await Attendance.findOne({
    where: { employee_id, date: dateStr }
  });

  if (!attendance) {
    attendance = await Attendance.create({
      employee_id,
      kiosk_id,
      shift_id: employee.shift_id,
      date: dateStr,
      synced_offline,
      offline_txn_id,
      punch_logs: JSON.stringify([]),
    });
  }

  // 5. Parse all recorded punches for today
  const logs = parsePunchLogs(attendance);

  // 5a. Duplicate Punch Cooldown Check (4 minutes)
  if (logs.length > 0 && !punch_type) {
    const lastLog = logs[logs.length - 1];
    const diffSeconds = (punchDate.getTime() - new Date(lastLog.timestamp).getTime()) / 1000;

    if (diffSeconds >= 0 && diffSeconds < DUPLICATE_COOLDOWN_SECONDS) {
      const lastTimeFormatted = formatShortTime(lastLog.timestamp);
      const calc = calculateAttendanceHours(attendance, employee.shift, employee);

      return {
        alreadyPunched: true,
        lastPunchTime: lastTimeFormatted,
        punchName: lastLog.label,
        direction: lastLog.direction,
        punchCount: logs.length,
        punchLogs: logs,
        summary: calc,
        message: `${lastLog.label} already recorded at ${lastTimeFormatted}.`,
        attendance,
        employee: {
          id: employee.id,
          name: employee.name,
          employee_code: employee.employee_code,
          department: employee.department || 'Operations',
          designation: employee.designation || 'Staff',
          profile_photo: employee.profile_photo,
          shift_name: employee.shift ? employee.shift.shift_name : 'General',
        }
      };
    }
  }

  // 6. Determine next punch direction & clear label
  let direction = 'IN';
  let label = 'Morning In';
  const nextSeq = logs.length + 1;

  if (punch_type) {
    const pt = Number(punch_type);
    if (pt === 1) {
      direction = 'IN';
      label = 'Morning In';
      attendance.morning_in_punch = punchDate;
    } else if (pt === 2) {
      direction = 'OUT';
      label = 'Lunch Out';
      attendance.lunch_out_punch = punchDate;
    } else if (pt === 3) {
      direction = 'IN';
      label = 'Lunch In';
      attendance.lunch_in_punch = punchDate;
    } else if (pt === 4) {
      direction = 'OUT';
      label = 'Evening Out';
      attendance.evening_out_punch = punchDate;
    } else {
      throw new Error(`Invalid punch type: ${punch_type}`);
    }
  } else {
    if (logs.length === 0) {
      direction = 'IN';
      label = 'Morning In';
      attendance.morning_in_punch = punchDate;
    } else {
      const lastLog = logs[logs.length - 1];
      const istHour = getIstHourDecimal(punchDate);

      if (lastLog.direction === 'IN') {
        direction = 'OUT';
        if (employee.no_lunch_punch) {
          // 3 exception members: In & Out only (no lunch out/in labels)
          label = 'Evening Out';
          attendance.evening_out_punch = punchDate;
        } else if (!attendance.lunch_out_punch && istHour >= 11.75 && istHour <= 15.0) {
          label = 'Lunch Out';
          attendance.lunch_out_punch = punchDate;
        } else if (istHour >= 16.5 && attendance.lunch_in_punch) {
          label = 'Evening Out';
          attendance.evening_out_punch = punchDate;
        } else {
          label = 'Punch Out';
          if (!attendance.lunch_out_punch) {
            attendance.lunch_out_punch = punchDate;
          } else {
            attendance.evening_out_punch = punchDate;
          }
        }
      } else {
        direction = 'IN';
        if (!employee.no_lunch_punch && lastLog.label === 'Lunch Out' && !attendance.lunch_in_punch) {
          label = 'Lunch In';
          attendance.lunch_in_punch = punchDate;
        } else {
          label = 'Punch In';
          if (!employee.no_lunch_punch && !attendance.lunch_in_punch) {
            attendance.lunch_in_punch = punchDate;
          }
        }
      }
    }
  }

  const newEntry = {
    seq: nextSeq,
    direction,
    label,
    timestamp: punchDate.toISOString(),
  };

  const updatedLogs = [...logs, newEntry];
  attendance.punch_logs = JSON.stringify(updatedLogs);

  const outLogs = updatedLogs.filter(l => l.direction === 'OUT');
  if (outLogs.length >= 2) {
    attendance.evening_out_punch = new Date(outLogs[outLogs.length - 1].timestamp);
  }

  // 7. Recalculate worked hours (8-hour tally / Part-Time hourly), outside hours, shortfall, Sunday comp, and OT
  let calc = calculateAttendanceHours(attendance, employee.shift, employee);
  const isPartTime = String(employee.employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME';

  // 7a. Automatic Monthly Permission (2 x 1hr/month — Full-Time employees only):
  if (!isPartTime && direction === 'OUT' && !attendance.is_overridden) {
    const baseWork = Math.round((calc.inside_hours + calc.office_slip_hours) * 100) / 100;
    const reqHours = calc.required_hours || 8.0;

    if (baseWork >= reqHours && Number(attendance.permission_hours) > 0) {
      attendance.permission_hours = 0;
      calc = calculateAttendanceHours(attendance, employee.shift, employee);
    } else if (baseWork >= (reqHours - MAX_PERMISSION_HOURS_PER_USE) && baseWork < reqHours && Number(attendance.permission_hours) === 0) {
      const ym = String(attendance.date).slice(0, 7);
      const [year, m] = ym.split('-').map(Number);
      const lastDay = new Date(year, m, 0).getDate();
      const usedOtherDays = await Attendance.count({
        where: {
          employee_id: attendance.employee_id,
          id: { [Op.ne]: attendance.id },
          date: { [Op.between]: [`${ym}-01`, `${ym}-${String(lastDay).padStart(2, '0')}`] },
          permission_hours: { [Op.gt]: 0 },
        }
      });

      if (usedOtherDays < MAX_MONTHLY_PERMISSIONS) {
        attendance.permission_hours = Math.min(
          MAX_PERMISSION_HOURS_PER_USE,
          Math.round((reqHours - baseWork) * 100) / 100
        );
        calc = calculateAttendanceHours(attendance, employee.shift, employee);
      }
    }
  }

  attendance.hours_worked = calc.hours_worked;
  attendance.ot_hours = calc.ot_hours;
  attendance.outside_hours = calc.outside_hours;
  attendance.shortfall_hours = calc.shortfall_hours;
  attendance.is_sunday_comp = Boolean(calc.is_sunday_comp);
  attendance.daily_status = calc.daily_status;
  if (kiosk_id) attendance.kiosk_id = kiosk_id;
  if (synced_offline) attendance.synced_offline = true;
  if (offline_txn_id) attendance.offline_txn_id = offline_txn_id;

  await attendance.save();

  const formattedTime = formatShortTime(punchDate);

  return {
    alreadyPunched: false,
    attendance,
    employee: {
      id: employee.id,
      name: employee.name,
      employee_code: employee.employee_code,
      department: employee.department || 'Operations',
      designation: employee.designation || 'Staff',
      profile_photo: employee.profile_photo,
      epf_number: employee.epf_number || `TN/MAS/0048123/${employee.employee_code}`,
      shift_name: employee.shift ? employee.shift.shift_name : 'General',
    },
    punchType: nextSeq,
    punchName: label,
    direction,
    punchCount: updatedLogs.length,
    punchLogs: updatedLogs,
    summary: calc,
    timestamp: punchDate,
    message: `${label} recorded at ${formattedTime}`,
  };
}
