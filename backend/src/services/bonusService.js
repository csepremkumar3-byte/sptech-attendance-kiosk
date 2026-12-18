import { Op } from 'sequelize';
import { Employee, Attendance, Shift, Payroll } from '../models/index.js';
import { calculateEmployeeMonthlyPayroll } from './payrollService.js';
import { getTodayIst } from '../controllers/settingsController.js';

/**
 * Helper to generate sequential list of YYYY-MM strings between start and end
 */
export function getMonthRangeList(startMonth, endMonth) {
  const [startYear, startM] = startMonth.split('-').map(Number);
  const [endYear, endM] = endMonth.split('-').map(Number);

  const months = [];
  let curYear = startYear;
  let curMonth = startM;

  while (curYear < endYear || (curYear === endYear && curMonth <= endM)) {
    const mStr = String(curMonth).padStart(2, '0');
    months.push(`${curYear}-${mStr}`);

    curMonth++;
    if (curMonth > 12) {
      curMonth = 1;
      curYear++;
    }
  }

  return months;
}

/**
 * Format YYYY-MM to readable label like "Sep-26" (matches Image 1)
 */
export function formatMonthLabel(monthStr) {
  const [year, month] = monthStr.split('-').map(Number);
  const date = new Date(year, month - 1, 1);
  const monthName = date.toLocaleString('en-US', { month: 'short' });
  const shortYear = String(year).slice(-2);
  return `${monthName}-${shortYear}`;
}

/**
 * Calculates comprehensive bonus for all active employees across a custom month-year range.
 * Formula: (Total Eligible Base Salary * Bonus % / 100) + Bonus Incentives
 * CRITICAL RULE: Overtime (OT Salary) is strictly EXCLUDED from the bonus base.
 */
export async function calculateRangeBonus({
  startMonth,
  endMonth,
  bonusPercentage = 8.33,
  bonusIncentive = 0,
  employeeId = null,
}) {
  const monthList = getMonthRangeList(startMonth, endMonth);
  if (monthList.length === 0) {
    throw new Error('Invalid month range: startMonth must be before or equal to endMonth');
  }

  // For audit accuracy, individual employee queries include soft-deleted (INACTIVE) staff;
  // company-wide queries include active staff plus any soft-deleted staff who have records in the period
  const empWhere = {};
  if (employeeId) {
    empWhere.id = employeeId;
  }

  const employees = await Employee.findAll({
    where: empWhere,
    include: [{ model: Shift, as: 'shift' }],
    order: [['employee_code', 'ASC']]
  });

  const parsedBonusPct = parseFloat(bonusPercentage) || 8.33;
  const parsedIncentive = parseFloat(bonusIncentive) || 0;

  const results = [];

  for (const emp of employees) {
    // Part-Time employees are strictly excluded from Bonus (hourly pay only, no OT, no Bonus)
    if (String(emp.employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME') {
      if (!employeeId) continue;
      results.push({
        employee_id: emp.id,
        id: emp.id,
        name: emp.name,
        employee_code: emp.employee_code,
        department: emp.department || 'Part-Time',
        designation: emp.designation || 'Part-Time Staff',
        employment_type: 'PART_TIME',
        notEligibleReason: 'Part-Time Employee (No Bonus)',
        epf_number: '',
        salary_per_hour: emp.salary_per_hour,
        shift_name: emp.shift?.shift_name || 'Part-Time',
        totalDaysWorked: 0,
        totalEligibleSalary: 0,
        totalOtHours: 0,
        totalOtSalary: 0,
        totalGrossEarnings: 0,
        bonusPercentage: 0,
        bonusFromBase: 0,
        bonusIncentive: 0,
        netBonus: 0,
        netBonusPayable: 0,
        employee: {
          id: emp.id,
          name: emp.name,
          employee_code: emp.employee_code,
          department: emp.department || 'Part-Time',
          designation: emp.designation || 'Part-Time Staff',
          employment_type: 'PART_TIME',
        },
        summary: {
          totalDaysWorked: 0,
          totalEligibleSalary: 0,
          totalOtHours: 0,
          totalOtSalary: 0,
          totalGrossEarnings: 0,
          bonusPercentage: 0,
          bonusFromBase: 0,
          bonusIncentive: 0,
          netBonusPayable: 0,
        },
        monthlyBreakdown: [],
      });
      continue;
    }

    const monthlyBreakdown = [];
    let periodDaysWorked = 0;
    let periodEligibleBaseSalary = 0; // EXCLUDES OT
    let periodOtHours = 0;
    let periodOtSalary = 0; // Tracked separately, NOT included in bonus
    let periodGrossTotalSalary = 0;

    const currentMonthIst = getTodayIst().slice(0, 7);

    for (const m of monthList) {
      const monthLabel = formatMonthLabel(m);

      // For the current active month, always calculate dynamically from live attendance & latest hourly rate
      // so salary rate edits reflect immediately without stale frozen payroll values.
      const existingPayroll = m === currentMonthIst
        ? null
        : await Payroll.findOne({
            where: { employee_id: emp.id, month: m }
          });

      let daysCount = 0;
      let monthBaseSalary = 0;
      let monthOtHours = 0;
      let monthOtSalary = 0;

      if (existingPayroll) {
        monthBaseSalary = existingPayroll.base_pay || 0;
        monthOtSalary = existingPayroll.ot_pay || 0;

        // Fetch attendance days for accurate count matching Image 1
        const [year, monthNum] = m.split('-').map(Number);
        const startDate = `${m}-01`;
        const lastDay = new Date(year, monthNum, 0).getDate();
        const endDate = `${m}-${String(lastDay).padStart(2, '0')}`;

        daysCount = await Attendance.count({
          where: {
            employee_id: emp.id,
            date: { [Op.between]: [startDate, endDate] },
            daily_status: { [Op.in]: ['PRESENT', 'LATE', 'HALF_DAY'] }
          }
        });

        // Approximate OT hours from payroll safely (preserving 0 rates/multipliers)
        const hourlyRate = emp.salary_per_hour !== null && emp.salary_per_hour !== undefined
          ? Number(emp.salary_per_hour)
          : 0;
        const multiplier = emp.shift?.ot_rate_multiplier !== null && emp.shift?.ot_rate_multiplier !== undefined
          ? Number(emp.shift.ot_rate_multiplier)
          : 1.0;
        monthOtHours = (monthOtSalary > 0 && hourlyRate * multiplier > 0)
          ? Math.round((monthOtSalary / (hourlyRate * multiplier)) * 100) / 100
          : 0;
      } else {
        // Calculate dynamically from attendance & current employee hourly rate
        const calc = await calculateEmployeeMonthlyPayroll(emp.id, m);
        daysCount = calc.summary.presentDays + calc.summary.halfDays * 0.5;
        monthBaseSalary = calc.basePay;
        monthOtHours = calc.summary.otHours;
        monthOtSalary = calc.otPay;
      }

      const monthTotal = Math.round((monthBaseSalary + monthOtSalary) * 100) / 100;

      periodDaysWorked += daysCount;
      periodEligibleBaseSalary += monthBaseSalary;
      periodOtHours += monthOtHours;
      periodOtSalary += monthOtSalary;
      periodGrossTotalSalary += monthTotal;

      monthlyBreakdown.push({
        month: m,
        monthLabel, // e.g. "Sep-26"
        noOfDays: Math.round(daysCount * 10) / 10,
        salary: Math.round(monthBaseSalary * 100) / 100, // Base Salary (Eligible)
        otHours: Math.round(monthOtHours * 100) / 100,
        otSalary: Math.round(monthOtSalary * 100) / 100, // OT Salary (EXCLUDED from bonus)
        total: monthTotal,
      });
    }

    periodEligibleBaseSalary = Math.round(periodEligibleBaseSalary * 100) / 100;
    periodOtSalary = Math.round(periodOtSalary * 100) / 100;
    periodGrossTotalSalary = Math.round(periodGrossTotalSalary * 100) / 100;

    // Skip archived (INACTIVE) ex-employees in company-wide report if they had zero activity during this period
    if (!employeeId && emp.status !== 'ACTIVE' && periodDaysWorked === 0 && periodEligibleBaseSalary === 0) {
      continue;
    }

    // Standard Bonus Formula: (Eligible Base Salary * Bonus % / 100) + Bonus Incentive
    // Overtime (periodOtSalary) is strictly excluded!
    const bonusFromBase = Math.round(periodEligibleBaseSalary * (parsedBonusPct / 100) * 100) / 100;
    const netBonusPayable = Math.round((bonusFromBase + parsedIncentive) * 100) / 100;

    results.push({
      employee_id: emp.id,
      id: emp.id,
      name: emp.name,
      employee_code: emp.employee_code,
      department: emp.department || 'Operations',
      designation: emp.designation || 'Staff',
      epf_number: emp.pf_enabled ? (emp.epf_number || `TN/MAS/0048123/${emp.employee_code}`) : '',
      pf_enabled: Boolean(emp.pf_enabled),
      salary_per_hour: emp.salary_per_hour,
      shift_name: emp.shift?.shift_name || 'General',
      totalDaysWorked: Math.round(periodDaysWorked * 10) / 10,
      totalEligibleSalary: periodEligibleBaseSalary, // Base Salary EXCLUDING OT
      totalOtHours: Math.round(periodOtHours * 100) / 100,
      totalOtSalary: periodOtSalary, // Excluded from bonus calculation
      totalGrossEarnings: periodGrossTotalSalary,
      bonusPercentage: parsedBonusPct,
      bonusFromBase,
      bonusIncentive: parsedIncentive,
      netBonus: netBonusPayable,
      netBonusPayable,
      employee: {
        id: emp.id,
        name: emp.name,
        employee_code: emp.employee_code,
        department: emp.department || 'Operations',
        designation: emp.designation || 'Staff',
        epf_number: emp.pf_enabled ? (emp.epf_number || `TN/MAS/0048123/${emp.employee_code}`) : '',
        pf_enabled: Boolean(emp.pf_enabled),
        salary_per_hour: emp.salary_per_hour,
        shift_name: emp.shift?.shift_name || 'General',
      },
      summary: {
        totalDaysWorked: Math.round(periodDaysWorked * 10) / 10,
        totalEligibleSalary: periodEligibleBaseSalary, // Base Salary EXCLUDING OT
        totalOtHours: Math.round(periodOtHours * 100) / 100,
        totalOtSalary: periodOtSalary, // Excluded from bonus calculation
        totalGrossEarnings: periodGrossTotalSalary,
        bonusPercentage: parsedBonusPct,
        bonusFromBase,
        bonusIncentive: parsedIncentive,
        netBonusPayable,
      },
      monthlyBreakdown,
    });
  }

  // Calculate Overall Company Summary
  const grandTotalEligibleSalary = Math.round(results.reduce((sum, r) => sum + r.totalEligibleSalary, 0) * 100) / 100;
  const grandTotalOtExcluded = Math.round(results.reduce((sum, r) => sum + r.totalOtSalary, 0) * 100) / 100;
  const grandTotalOtHoursExcluded = Math.round(results.reduce((sum, r) => sum + r.totalOtHours, 0) * 100) / 100;
  const grandTotalBonusPayable = Math.round(results.reduce((sum, r) => sum + r.netBonusPayable, 0) * 100) / 100;

  const summary = {
    totalEmployees: results.length,
    employeeCount: results.length,
    totalEligibleSalary: grandTotalEligibleSalary,
    totalOtSalaryExcluded: grandTotalOtExcluded,
    totalOtHoursExcluded: grandTotalOtHoursExcluded,
    totalBonusPayable: grandTotalBonusPayable,
  };

  return {
    period: {
      startMonth,
      endMonth,
      startLabel: formatMonthLabel(startMonth),
      endLabel: formatMonthLabel(endMonth),
      totalMonths: monthList.length,
      monthList,
    },
    config: {
      bonusPercentage: parsedBonusPct,
      bonusIncentive: parsedIncentive,
      otRule: 'EXCLUDED',
      formula: 'Net Bonus = (Eligible Base Salary × Bonus% / 100) + Bonus Incentive (Excluding OT)',
    },
    summary,
    companyTotals: summary,
    employees: results,
  };
}
