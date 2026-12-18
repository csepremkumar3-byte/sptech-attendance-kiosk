import { Op } from 'sequelize';
import { Payroll, Employee, Attendance, Shift, Advance, SalarySlip } from '../models/index.js';
import { generateSalarySlipPdf } from './pdfService.js';
import { getEffectiveStartDateForEmployee, getTodayIst } from '../controllers/settingsController.js';

/**
 * Calculates payroll preview for a given employee and month (YYYY-MM)
 */
export async function calculateEmployeeMonthlyPayroll(employeeId, monthStr) {
  const employee = await Employee.findByPk(employeeId, {
    include: [{ model: Shift, as: 'shift' }]
  });

  if (!employee) {
    throw new Error('Employee not found');
  }

  // Parse start and end dates of the month
  const [year, month] = monthStr.split('-').map(Number);
  const startDate = `${monthStr}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const endDate = `${monthStr}-${String(lastDay).padStart(2, '0')}`;

  // Respect HR-configured Go-Live Start Date (Per-Employee or Global)
  const todayIst = getTodayIst();
  const attendanceStartDate = await getEffectiveStartDateForEmployee(employee);
  const isBeforeStartDate = todayIst < attendanceStartDate || endDate < attendanceStartDate;

  // Fetch attendances on or after HR-allowed start date within this month
  const effectiveFromDate = attendanceStartDate > startDate ? attendanceStartDate : startDate;
  const attendances = effectiveFromDate <= endDate
    ? await Attendance.findAll({
        where: {
          employee_id: employeeId,
          date: {
            [Op.between]: [effectiveFromDate, endDate]
          }
        }
      })
    : [];

  const isPartTime = String(employee.employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME';

  let totalWorkedHours = 0;
  let totalOtHours = 0;
  let totalOfficeSlipHours = 0;
  let totalPermissionHours = 0;
  let permissionsUsedCount = 0;
  let totalShortfallHours = 0;
  let pendingSlipDays = 0;
  let sundayCompDays = 0;
  let sundayCompHours = 0;
  let holidayDays = 0;
  const officeSlips = [];
  let presentDays = 0;
  let lateDays = 0;
  let halfDays = 0;
  let leaveDays = 0;

  for (const att of attendances) {
    const worked = Number(att.hours_worked) || 0;
    const ot = isPartTime ? 0 : (Number(att.ot_hours) || 0);
    const slipH = Number(att.office_slip_hours) || 0;
    const permH = isPartTime ? 0 : (Number(att.permission_hours) || 0);
    const shortfallH = isPartTime ? 0 : (Number(att.shortfall_hours) || 0);
    const outsideH = Number(att.outside_hours) || 0;

    const isSundayDate = att.date ? new Date(att.date + 'T12:00:00+05:30').getDay() === 0 : false;
    const isSundayComp = !isPartTime && (Boolean(att.is_sunday_comp) || (isSundayDate && worked > 0));

    totalWorkedHours += worked;
    totalOtHours += ot;
    totalOfficeSlipHours += slipH;
    totalPermissionHours += permH;
    totalShortfallHours += shortfallH;

    if (isSundayComp) {
      sundayCompDays++;
      sundayCompHours += worked;
    }

    if (permH > 0) permissionsUsedCount++;
    if (slipH > 0 || att.office_slip_no) {
      officeSlips.push({
        date: att.date,
        slipNo: att.office_slip_no || 'Verified',
        hours: slipH,
        outsideHours: outsideH,
      });
    }
    if (shortfallH > 0 && outsideH > 0 && slipH === 0) {
      pendingSlipDays++;
    }

    if (att.daily_status === 'PRESENT') presentDays++;
    else if (att.daily_status === 'LATE') { presentDays++; lateDays++; }
    else if (att.daily_status === 'HALF_DAY') halfDays++;
    else if (att.daily_status === 'HOLIDAY') {
      holidayDays++;
    } else if (att.daily_status === 'HALF_DAY_LEAVE') {
      leaveDays += 0.5;
      // Approved 0.5-day leave grants 4-hour paid credit (in addition to any half-day hours worked)
      if (!isPartTime) totalWorkedHours += 4;
    } else if (att.daily_status === 'LEAVE' || att.daily_status === 'ON_LEAVE') {
      leaveDays += 1;
      // Approved full-day paid leave grants 8-hour shift credit for Full-Time staff
      if (!isPartTime) totalWorkedHours += 8;
    }
  }

  const regularHours = isPartTime
    ? Math.max(0, totalWorkedHours)
    : Math.max(0, totalWorkedHours - totalOtHours);
  const hourlyRate = employee.salary_per_hour !== null && employee.salary_per_hour !== undefined
    ? Number(employee.salary_per_hour)
    : 0;
  // Properly preserve 0x OT multiplier (never fall back when 0) and enforce 0 OT for Part-Time
  const otMultiplier = isPartTime
    ? 0
    : (employee.shift && employee.shift.ot_rate_multiplier !== null && employee.shift.ot_rate_multiplier !== undefined
        ? Number(employee.shift.ot_rate_multiplier)
        : 1.0);

  // Base Pay = Regular Hours * Salary Per Hour
  const basePay = Math.round(regularHours * hourlyRate * 100) / 100;

  // OT Pay = OT Hours * Salary Per Hour * OT Multiplier (0 for Part-Time or 0x Shift)
  const otPay = isPartTime ? 0 : Math.round(totalOtHours * hourlyRate * otMultiplier * 100) / 100;

  // Informational shortfall deduction value (already reflected in basePay, not double-deducted)
  const shortfallDeductionAmount = isPartTime ? 0 : Math.round(totalShortfallHours * hourlyRate * 100) / 100;

  // Fetch pending advances eligible for settlement
  const pendingAdvances = await Advance.findAll({
    where: {
      employee_id: employeeId,
      status: 'PENDING',
      date_given: {
        [Op.lte]: endDate
      }
    }
  });

  const totalAdvanceToSettle = pendingAdvances.reduce((sum, adv) => sum + adv.amount, 0);

  // Optional Employee Provident Fund (EPF): 12% on Base Pay ONLY when explicitly enabled for Full-Time employee
  const pfEnabled = !isPartTime && Boolean(employee.pf_enabled);
  const epfDeduction = pfEnabled ? Math.round(basePay * 0.12 * 100) / 100 : 0;
  const estimatedTotal = Math.max(0, Math.round((basePay + otPay - epfDeduction - totalAdvanceToSettle) * 100) / 100);

  return {
    employee,
    month: monthStr,
    isPartTime,
    pfEnabled,
    attendanceStartDate,
    isBeforeStartDate,
    summary: {
      employmentType: isPartTime ? 'PART_TIME' : 'FULL_TIME',
      pfEnabled,
      presentDays,
      lateDays,
      halfDays,
      leaveDays: Math.round(leaveDays * 10) / 10,
      sundayCompDays,
      sundayCompHours: Math.round(sundayCompHours * 100) / 100,
      holidayDays,
      totalWorkedHours: Math.round(totalWorkedHours * 100) / 100,
      regularHours: Math.round(regularHours * 100) / 100,
      otHours: isPartTime ? 0 : Math.round(totalOtHours * 100) / 100,
      totalOfficeSlipHours: Math.round(totalOfficeSlipHours * 100) / 100,
      officeSlipsCount: officeSlips.length,
      officeSlips,
      permissionsUsedCount,
      permissionsLimit: isPartTime ? 0 : 2,
      totalPermissionHours: Math.round(totalPermissionHours * 100) / 100,
      totalShortfallHours: Math.round(totalShortfallHours * 100) / 100,
      shortfallDeductionAmount,
      pendingSlipDays,
      hourlyRate,
      otMultiplier,
    },
    basePay,
    otPay,
    epfDeduction,
    incentive: 0.0,
    benefits: 0.0,
    deductions: 0.0,
    advanceSettlement: totalAdvanceToSettle,
    pendingAdvanceRecords: pendingAdvances,
    estimatedTotal,
  };
}

/**
 * Process and save/finalize payroll for an employee
 */
export async function processPayrollRecord({
  employee_id,
  month,
  admin_id,
  incentive = 0,
  benefits = 0,
  deductions = 0,
  finalize = false,
  force = false,
}) {
  const calc = await calculateEmployeeMonthlyPayroll(employee_id, month);

  if (calc.isBeforeStartDate) {
    throw new Error(
      `Payroll processing for ${calc.employee?.name || 'employee'} starts on ${calc.attendanceStartDate} (configured by HR).`
    );
  }

  // Check if existing payroll exists
  let payroll = await Payroll.findOne({
    where: { employee_id, month }
  });

  const base_pay = calc.basePay;
  const ot_pay = calc.otPay;
  const epf_deduction = calc.epfDeduction;
  const advance_settled = calc.advanceSettlement;
  const inc = Number(incentive) || 0;
  const ben = Number(benefits) || 0;
  const ded = Number(deductions) || 0;

  const total_salary = Math.max(0, Math.round((base_pay + ot_pay + inc + ben - ded - epf_deduction - advance_settled) * 100) / 100);

  if (!payroll) {
    payroll = await Payroll.create({
      employee_id,
      month,
      base_pay,
      ot_pay,
      incentive: inc,
      benefits: ben,
      deductions: ded,
      epf_deduction,
      advance_settled,
      total_salary,
      finalized_by: finalize ? admin_id : null,
      is_locked: finalize,
    });
  } else {
    payroll.base_pay = base_pay;
    payroll.ot_pay = ot_pay;
    payroll.incentive = inc;
    payroll.benefits = ben;
    payroll.deductions = ded;
    payroll.epf_deduction = epf_deduction;
    payroll.advance_settled = advance_settled;
    payroll.total_salary = total_salary;
    if (finalize) {
      payroll.finalized_by = admin_id;
      payroll.is_locked = true;
    }
    await payroll.save();
  }

  // If finalized, settle advances and generate salary slip
  if (finalize) {
    for (const adv of calc.pendingAdvanceRecords) {
      adv.status = 'SETTLED';
      adv.settled_in_payroll_id = payroll.id;
      await adv.save();
    }

    // Auto-generate salary slip PDF
    try {
      await generateSalarySlipPdf(payroll.id);
    } catch (err) {
      console.error('PDF Slip generation error:', err);
    }
  }

  return payroll;
}

/**
 * Re-synchronizes existing saved/finalized Payroll rows for an employee whenever their
 * hourly rate, PF preference, shift, or employment type changes.
 * Preserves existing incentive, benefits, deductions, and already-settled advances.
 */
export async function resyncEmployeePayrolls(employeeId, extraMonths = []) {
  try {
    const currentMonth = getTodayIst().slice(0, 7);
    const monthsSet = new Set([currentMonth]);
    for (const m of extraMonths || []) {
      if (typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)) {
        monthsSet.add(m);
      }
    }

    const existingPayrolls = await Payroll.findAll({
      where: {
        employee_id: employeeId,
        month: { [Op.in]: [...monthsSet] },
      },
    });

    const updated = [];
    for (const payroll of existingPayrolls) {
      const calc = await calculateEmployeeMonthlyPayroll(employeeId, payroll.month);
      const base_pay = calc.basePay;
      const ot_pay = calc.otPay;
      const epf_deduction = calc.epfDeduction;
      const inc = Number(payroll.incentive) || 0;
      const ben = Number(payroll.benefits) || 0;
      const ded = Number(payroll.deductions) || 0;
      const adv = Number(payroll.advance_settled) || 0;

      const total_salary = Math.max(
        0,
        Math.round((base_pay + ot_pay + inc + ben - ded - epf_deduction - adv) * 100) / 100
      );

      payroll.base_pay = base_pay;
      payroll.ot_pay = ot_pay;
      payroll.epf_deduction = epf_deduction;
      payroll.total_salary = total_salary;
      await payroll.save();
      updated.push(payroll);
    }

    return updated;
  } catch (err) {
    console.warn(`Payroll auto-resync notice for employee ${employeeId}:`, err.message);
    return [];
  }
}

/**
 * Re-synchronizes current-month saved Payroll rows for all active employees on a given shift
 * (e.g. after Admin changes a shift's OT multiplier).
 */
export async function resyncShiftEmployeesCurrentPayroll(shiftId) {
  try {
    const employees = await Employee.findAll({
      where: { shift_id: shiftId, status: 'ACTIVE' },
      attributes: ['id'],
    });
    for (const emp of employees) {
      await resyncEmployeePayrolls(emp.id);
    }
  } catch (err) {
    console.warn(`Shift payroll auto-resync notice for shift ${shiftId}:`, err.message);
  }
}
