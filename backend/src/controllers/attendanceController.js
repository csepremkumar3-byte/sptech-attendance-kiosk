import { Op } from 'sequelize';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { Attendance, Employee, Shift, Kiosk, Admin } from '../models/index.js';
import { processPunch, calculateAttendanceHours, MAX_MONTHLY_PERMISSIONS, MAX_PERMISSION_HOURS_PER_USE } from '../services/attendanceService.js';
import { logAudit } from '../services/auditService.js';

dotenv.config();
const JWT_SECRET = process.env.JWT_SECRET || 'sptech_super_secret_jwt_key_2026_secure';

export async function punchAttendance(req, res) {
  try {
    const {
      employee_id,
      employee_code,
      password,
      kiosk_id,
      punch_type,
      verificationToken,
      offline_txn_id,
      timestamp,
      is_manual_fallback = false,
    } = req.body;

    let targetEmployeeId = employee_id;

    // Only biometric verification token is allowed on public kiosk punch endpoint;
    // manual attendance marking is strictly Administrator-only (/attendance/admin-manual-punch)
    if (verificationToken) {
      try {
        const decoded = jwt.verify(verificationToken, JWT_SECRET);
        targetEmployeeId = decoded.verified_employee_id;
      } catch (tokenErr) {
        return res.status(401).json({
          success: false,
          message: 'Face verification expired. Please scan your face again.'
        });
      }
    } else {
      return res.status(403).json({
        success: false,
        message: 'Manual attendance can only be recorded by an Administrator.'
      });
    }

    if (!targetEmployeeId) {
      return res.status(400).json({ success: false, message: 'Face verification is required.' });
    }

    const result = await processPunch({
      employee_id: targetEmployeeId,
      kiosk_id: kiosk_id ? parseInt(kiosk_id) : null,
      punch_type,
      timestamp: timestamp || new Date(),
      offline_txn_id,
      synced_offline: false,
    });

    return res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

/**
 * Admin-only Manual Attendance Marking
 */
export async function adminManualPunch(req, res) {
  try {
    const {
      employee_id,
      kiosk_id = null,
      punch_type,
      timestamp,
      reason = 'Manual attendance recorded by Administrator',
    } = req.body;

    if (!employee_id) {
      return res.status(400).json({ success: false, message: 'Please select an employee.' });
    }

    const punchTime = timestamp ? new Date(timestamp) : new Date();
    const result = await processPunch({
      employee_id: parseInt(employee_id, 10),
      kiosk_id: kiosk_id ? parseInt(kiosk_id, 10) : null,
      punch_type: punch_type || undefined,
      timestamp: punchTime,
      synced_offline: false,
      bypassStartDateCheck: false,
    });

    await logAudit({
      admin_id: req.user?.id,
      action: 'ADMIN_MANUAL_PUNCH',
      module: 'ATTENDANCE',
      record_id: result.attendance?.id,
      new_value: {
        employee_id,
        punchName: result.punchName,
        timestamp: punchTime.toISOString(),
        reason,
      },
      req,
    });

    return res.json({
      success: true,
      message: result.alreadyPunched
        ? result.message
        : `Manual ${result.punchName} recorded for ${result.employee?.name}`,
      ...result,
    });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: err.message,
    });
  }
}

async function attachMonthlyPermissionCounts(records) {
  if (!records || records.length === 0) return [];
  const monthKeys = new Set();
  const empIds = new Set();
  for (const r of records) {
    if (r.date && r.employee_id) {
      monthKeys.add(String(r.date).slice(0, 7));
      empIds.add(r.employee_id);
    }
  }

  // Count permissions per (employee_id, YYYY-MM)
  const countMap = new Map();
  for (const ym of monthKeys) {
    const [year, m] = ym.split('-').map(Number);
    const lastDay = new Date(year, m, 0).getDate();
    const start = `${ym}-01`;
    const end = `${ym}-${String(lastDay).padStart(2, '0')}`;
    const permRows = await Attendance.findAll({
      where: {
        employee_id: { [Op.in]: [...empIds] },
        date: { [Op.between]: [start, end] },
        permission_hours: { [Op.gt]: 0 },
      },
      attributes: ['employee_id', 'date', 'permission_hours'],
    });
    for (const pr of permRows) {
      const k = `${pr.employee_id}_${ym}`;
      countMap.set(k, (countMap.get(k) || 0) + 1);
    }
  }

  return records.map((rec) => {
    const json = rec.toJSON();
    const ym = String(json.date || '').slice(0, 7);
    const calc = calculateAttendanceHours(json, json.shift);
    return {
      ...json,
      monthly_permissions_used: countMap.get(`${json.employee_id}_${ym}`) || 0,
      monthly_permissions_limit: MAX_MONTHLY_PERMISSIONS,
      outside_intervals: calc.outside_intervals,
      inside_hours: calc.inside_hours,
      shortfall_hours: json.shortfall_hours ?? calc.shortfall_hours,
      outside_hours: json.outside_hours ?? calc.outside_hours,
    };
  });
}

export async function getTodayAttendance(req, res) {
  try {
    const targetDate = req.query.date || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const records = await Attendance.findAll({
      where: { date: targetDate },
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department', 'designation'] },
        { model: Shift, as: 'shift', attributes: ['id', 'shift_name', 'morning_in', 'lunch_out', 'lunch_in', 'evening_out'] },
        { model: Kiosk, as: 'kiosk', attributes: ['id', 'device_name', 'location'] }
      ],
      order: [['updatedAt', 'DESC']]
    });

    const enriched = await attachMonthlyPermissionCounts(records);
    return res.json({ success: true, date: targetDate, attendances: enriched });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getAttendanceHistory(req, res) {
  try {
    const { employee_id, date, startDate, endDate, status } = req.query;
    const where = {};

    if (employee_id) where.employee_id = employee_id;
    if (date) where.date = date;
    if (startDate && endDate) {
      where.date = { [Op.between]: [startDate, endDate] };
    }
    if (status) where.daily_status = status;

    const records = await Attendance.findAll({
      where,
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department'] },
        { model: Shift, as: 'shift', attributes: ['id', 'shift_name', 'morning_in', 'lunch_out', 'lunch_in', 'evening_out'] },
        { model: Kiosk, as: 'kiosk', attributes: ['id', 'device_name', 'location'] },
        { model: Admin, as: 'overrideAdmin', attributes: ['id', 'name', 'username'] }
      ],
      order: [['date', 'DESC'], ['id', 'DESC']]
    });

    const enriched = await attachMonthlyPermissionCounts(records);
    return res.json({ success: true, attendances: enriched });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getMyAttendance(req, res) {
  try {
    const employee_id = req.user.id;
    const { month } = req.query; // optional YYYY-MM
    const where = { employee_id };

    if (month) {
      const [year, m] = month.split('-').map(Number);
      const lastDay = new Date(year, m, 0).getDate();
      where.date = { [Op.between]: [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`] };
    }

    const records = await Attendance.findAll({
      where,
      include: [
        { model: Shift, as: 'shift', attributes: ['id', 'shift_name'] },
        { model: Kiosk, as: 'kiosk', attributes: ['id', 'device_name', 'location'] }
      ],
      order: [['date', 'DESC']]
    });

    return res.json({ success: true, attendances: records });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function overrideAttendance(req, res) {
  try {
    const {
      attendance_id,
      morning_in_punch,
      lunch_out_punch,
      lunch_in_punch,
      evening_out_punch,
      punch_logs,
      permission_hours,
      office_slip_hours,
      office_slip_no,
      manual_hours_worked,
      manual_ot_hours,
      daily_status,
      override_reason
    } = req.body;

    if (!attendance_id) {
      return res.status(400).json({
        success: false,
        message: 'Attendance ID is required.'
      });
    }

    const attendance = await Attendance.findByPk(attendance_id, {
      include: [
        { model: Employee, as: 'employee' },
        { model: Shift, as: 'shift' }
      ]
    });

    if (!attendance) {
      return res.status(404).json({ success: false, message: 'Attendance record not found' });
    }

    const oldData = attendance.toJSON();

    // Validate & apply Monthly 1-Hour Permission (Max 2 per calendar month)
    if (permission_hours !== undefined) {
      const parsedPerm = Math.max(0, Number(permission_hours) || 0);
      if (parsedPerm > MAX_PERMISSION_HOURS_PER_USE) {
        return res.status(400).json({
          success: false,
          message: `Permission cannot exceed ${MAX_PERMISSION_HOURS_PER_USE} hour per day.`
        });
      }

      if (parsedPerm > 0) {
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

        if (usedOtherDays >= MAX_MONTHLY_PERMISSIONS) {
          return res.status(400).json({
            success: false,
            message: `Monthly permission limit reached (${MAX_MONTHLY_PERMISSIONS} of ${MAX_MONTHLY_PERMISSIONS} already used in ${ym}).`
          });
        }
      }
      attendance.permission_hours = Math.round(parsedPerm * 100) / 100;
    }

    // Apply Verified Office Work Physical Slip hours & reference number
    if (office_slip_hours !== undefined) {
      const parsedSlip = Math.max(0, Number(office_slip_hours) || 0);
      attendance.office_slip_hours = Math.round(parsedSlip * 100) / 100;
    }
    if (office_slip_no !== undefined) {
      attendance.office_slip_no = office_slip_no ? String(office_slip_no).trim() : null;
    }

    // Apply Punch Time Adjustments
    if (morning_in_punch !== undefined) attendance.morning_in_punch = morning_in_punch ? new Date(morning_in_punch) : null;
    if (lunch_out_punch !== undefined) attendance.lunch_out_punch = lunch_out_punch ? new Date(lunch_out_punch) : null;
    if (lunch_in_punch !== undefined) attendance.lunch_in_punch = lunch_in_punch ? new Date(lunch_in_punch) : null;
    if (evening_out_punch !== undefined) attendance.evening_out_punch = evening_out_punch ? new Date(evening_out_punch) : null;

    if (punch_logs !== undefined) {
      attendance.punch_logs = typeof punch_logs === 'string'
        ? punch_logs
        : JSON.stringify(punch_logs);
    } else if (
      morning_in_punch !== undefined ||
      lunch_out_punch !== undefined ||
      lunch_in_punch !== undefined ||
      evening_out_punch !== undefined
    ) {
      const rebuilt = [];
      if (attendance.morning_in_punch) rebuilt.push({ seq: 1, direction: 'IN', label: 'Morning In', timestamp: new Date(attendance.morning_in_punch).toISOString() });
      if (attendance.lunch_out_punch) rebuilt.push({ seq: 2, direction: 'OUT', label: 'Lunch Out', timestamp: new Date(attendance.lunch_out_punch).toISOString() });
      if (attendance.lunch_in_punch) rebuilt.push({ seq: 3, direction: 'IN', label: 'Lunch In', timestamp: new Date(attendance.lunch_in_punch).toISOString() });
      if (attendance.evening_out_punch) rebuilt.push({ seq: 4, direction: 'OUT', label: 'Evening Out', timestamp: new Date(attendance.evening_out_punch).toISOString() });
      attendance.punch_logs = JSON.stringify(rebuilt);
    }

    // Recalculate worked hours, outside hours, shortfall, Sunday comp, and OT
    const calc = calculateAttendanceHours(attendance, attendance.shift, attendance.employee);
    attendance.outside_hours = calc.outside_hours;
    attendance.is_sunday_comp = Boolean(calc.is_sunday_comp);

    // Support explicit manual hours override in case of system error
    if (manual_hours_worked !== undefined && manual_hours_worked !== '' && manual_hours_worked !== null) {
      const manualH = Math.max(0, Math.round(Number(manual_hours_worked) * 100) / 100);
      attendance.hours_worked = manualH;
      const reqH = calc.required_hours || 8.0;
      attendance.ot_hours = manual_ot_hours !== undefined && manual_ot_hours !== '' && manual_ot_hours !== null
        ? Math.max(0, Math.round(Number(manual_ot_hours) * 100) / 100)
        : (manualH > reqH ? Math.round((manualH - reqH) * 100) / 100 : 0);
      attendance.shortfall_hours = manualH < reqH ? Math.round((reqH - manualH) * 100) / 100 : 0;
    } else {
      attendance.hours_worked = calc.hours_worked;
      attendance.ot_hours = calc.ot_hours;
      attendance.shortfall_hours = calc.shortfall_hours;
    }

    if (daily_status) {
      attendance.daily_status = daily_status;
    } else {
      attendance.daily_status = calc.daily_status;
    }

    const effectiveReason = (override_reason && String(override_reason).trim())
      || (attendance.office_slip_hours > 0 ? `Office slip verified (${attendance.office_slip_no || 'Physical Slip'}: ${attendance.office_slip_hours}h)` : '')
      || (attendance.permission_hours > 0 ? `Monthly permission applied (${attendance.permission_hours}h)` : '');

    if (!effectiveReason) {
      return res.status(400).json({
        success: false,
        message: 'A reason is required for manual attendance overrides.'
      });
    }

    attendance.is_overridden = true;
    attendance.override_reason = effectiveReason;
    attendance.overridden_by = req.user.id;

    await attendance.save();

    await logAudit({
      admin_id: req.user.id,
      action: 'ATTENDANCE_OVERRIDE',
      module: 'ATTENDANCE',
      record_id: attendance.id,
      old_value: oldData,
      new_value: attendance.toJSON(),
      req,
    });

    return res.json({
      success: true,
      message: 'Attendance updated and audited successfully',
      attendance,
      summary: calc,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function syncOfflineBatch(req, res) {
  try {
    const { batch } = req.body; // array of offline punch records
    if (!Array.isArray(batch) || batch.length === 0) {
      return res.status(400).json({ success: false, message: 'Batch must be a non-empty array' });
    }

    const results = [];
    for (const item of batch) {
      try {
        const resPunch = await processPunch({
          employee_id: item.employee_id,
          kiosk_id: item.kiosk_id,
          punch_type: item.punch_type,
          timestamp: item.timestamp,
          synced_offline: true,
          offline_txn_id: item.offline_txn_id || `offline_${Date.now()}_${Math.random()}`
        });
        results.push({ offline_txn_id: item.offline_txn_id, success: true, data: resPunch });
      } catch (err) {
        results.push({ offline_txn_id: item.offline_txn_id, success: false, error: err.message });
      }
    }

    return res.json({
      success: true,
      message: `Processed ${results.length} offline attendance items`,
      results,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
