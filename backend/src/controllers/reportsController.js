import { Op } from 'sequelize';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { Employee, Attendance, Kiosk, Payroll, LeaveRequest, Shift } from '../models/index.js';
import { calculateEmployeeMonthlyPayroll } from '../services/payrollService.js';
import { getTodayIst } from './settingsController.js';

export async function getDashboardStats(req, res) {
  try {
    const today = getTodayIst();
    const currentMonth = today.substring(0, 7);

    // 1. Total active employees
    const totalEmployees = await Employee.count({ where: { status: 'ACTIVE' } });

    // 2. Today's attendance
    const todayAttendances = await Attendance.findAll({ where: { date: today } });
    let presentToday = 0;
    let lateToday = 0;
    let overtimeHoursToday = 0;

    for (const a of todayAttendances) {
      if (a.daily_status === 'PRESENT' || a.daily_status === 'LATE') presentToday++;
      if (a.daily_status === 'LATE') lateToday++;
      overtimeHoursToday += (a.ot_hours || 0);
    }

    // 3. Today's leave
    const onLeaveToday = await LeaveRequest.count({
      where: {
        status: 'APPROVED',
        from_date: { [Op.lte]: today },
        to_date: { [Op.gte]: today }
      }
    });

    const absentToday = Math.max(0, totalEmployees - presentToday - onLeaveToday);

    // 4. Active Kiosks
    const activeKiosks = await Kiosk.count({ where: { is_active: true } });
    const totalKiosks = await Kiosk.count();

    // 5. Current Month Payroll Total
    const currentPayrollSum = await Payroll.sum('total_salary', { where: { month: currentMonth } }) || 0;

    // 6. Recent 7-Day Attendance Trend
    const trend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dStr = d.toISOString().split('T')[0];
      const count = await Attendance.count({
        where: {
          date: dStr,
          daily_status: { [Op.in]: ['PRESENT', 'LATE'] }
        }
      });
      trend.push({
        date: dStr.substring(5), // MM-DD
        present: count,
      });
    }

    // 7. Department Attendance Breakdown (active employees only)
    const employees = await Employee.findAll({ where: { status: 'ACTIVE' }, attributes: ['id', 'department'] });
    const deptMap = {};
    employees.forEach(e => {
      const dept = e.department || 'General';
      deptMap[dept] = (deptMap[dept] || 0) + 1;
    });

    const departmentStats = Object.keys(deptMap).map(dept => ({
      name: dept,
      employees: deptMap[dept]
    }));

    return res.json({
      success: true,
      stats: {
        totalEmployees,
        presentToday,
        absentToday,
        lateToday,
        onLeaveToday,
        overtimeHoursToday: Math.round(overtimeHoursToday * 100) / 100,
        activeKiosks: `${activeKiosks} / ${totalKiosks}`,
        currentMonthPayroll: Math.round(currentPayrollSum * 100) / 100,
      },
      charts: {
        attendanceTrend: trend,
        departmentBreakdown: departmentStats,
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

function formatIstTime(dt) {
  if (!dt) return '';
  return new Date(dt).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function escapeCsvCell(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function getAttendanceReport(req, res) {
  try {
    const { date, month, startDate, endDate, employee_id, format } = req.query;
    const where = {};

    if (employee_id) {
      where.employee_id = parseInt(employee_id, 10);
    }

    if (date) {
      where.date = date;
    } else if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      where.date = { [Op.between]: [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`] };
    } else if (startDate && endDate) {
      where.date = { [Op.between]: [startDate, endDate] };
    }

    const records = await Attendance.findAll({
      where,
      include: [{ model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department', 'status'] }],
      order: [['date', 'DESC'], ['id', 'DESC']]
    });

    if (format === 'csv') {
      const headerRow = [
        'Date',
        'Employee Code',
        'Employee Name',
        'Department',
        'Employee Status',
        'Daily Status',
        'Morning In',
        'All Punch Logs (IST)',
        'Latest Out',
        'Worked Hours',
        'OT Hours',
        'Permission Hours',
        'Office Slip No',
        'Office Slip Hours',
        'Shortfall Hours',
        'Adjustment Note',
      ].join(',');

      const rows = records.map((r) => {
        let parsedLogs = [];
        if (r.punch_logs) {
          try {
            const raw = typeof r.punch_logs === 'string' ? JSON.parse(r.punch_logs) : r.punch_logs;
            if (Array.isArray(raw)) parsedLogs = raw;
          } catch {
            parsedLogs = [];
          }
        }
        const logsText = parsedLogs.length > 0
          ? parsedLogs.map((l) => `${l.direction} ${formatIstTime(l.timestamp)}`).join(' | ')
          : [
              r.morning_in_punch ? `IN ${formatIstTime(r.morning_in_punch)}` : '',
              r.lunch_out_punch ? `OUT ${formatIstTime(r.lunch_out_punch)}` : '',
              r.lunch_in_punch ? `IN ${formatIstTime(r.lunch_in_punch)}` : '',
              r.evening_out_punch ? `OUT ${formatIstTime(r.evening_out_punch)}` : '',
            ].filter(Boolean).join(' | ');

        const latestOut = [...parsedLogs].reverse().find((l) => l.direction === 'OUT')?.timestamp || r.evening_out_punch;

        return [
          escapeCsvCell(r.date),
          escapeCsvCell(r.employee?.employee_code || ''),
          escapeCsvCell(r.employee?.name || ''),
          escapeCsvCell(r.employee?.department || ''),
          escapeCsvCell(r.employee?.status || 'ACTIVE'),
          escapeCsvCell(r.daily_status || ''),
          escapeCsvCell(formatIstTime(r.morning_in_punch)),
          escapeCsvCell(logsText),
          escapeCsvCell(formatIstTime(latestOut)),
          escapeCsvCell(r.hours_worked ?? 0),
          escapeCsvCell(r.ot_hours ?? 0),
          escapeCsvCell(r.permission_hours ?? 0),
          escapeCsvCell(r.office_slip_no || ''),
          escapeCsvCell(r.office_slip_hours ?? 0),
          escapeCsvCell(r.shortfall_hours ?? 0),
          escapeCsvCell(r.override_reason || ''),
        ].join(',');
      });

      const fileSuffix = date || month || (startDate && endDate ? `${startDate}_to_${endDate}` : 'all');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="attendance_report_${fileSuffix}.csv"`);
      return res.send([headerRow, ...rows].join('\n'));
    }

    return res.json({ success: true, count: records.length, records });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Resolves flexible Attendance Report query filters:
 * - Default (date or month)
 * - Monthly (month=YYYY-MM)
 * - Quarterly (period=quarterly&year=YYYY&quarter=1..4)
 * - Yearly (period=yearly&year=YYYY)
 * - Selected Employee (employee_id) or All Employees
 */
function resolveAttendanceDateFilter(query, todayIst) {
  const { period, month, year, quarter, date, startDate, endDate, employee_id } = query;
  const where = {};
  if (employee_id) where.employee_id = parseInt(employee_id, 10);

  let periodLabel = month || todayIst.slice(0, 7);
  let periodDisplay = periodLabel;

  if (period === 'yearly' || (year && !quarter && !month && !date && !startDate)) {
    const y = parseInt(year || todayIst.slice(0, 4), 10);
    where.date = { [Op.between]: [`${y}-01-01`, `${y}-12-31`] };
    periodLabel = `Year_${y}`;
    periodDisplay = `Yearly (${y}: Jan 1 - Dec 31)`;
  } else if (period === 'quarterly' || (year && quarter)) {
    const y = parseInt(year || todayIst.slice(0, 4), 10);
    const q = Math.min(4, Math.max(1, parseInt(quarter || '1', 10)));
    const qRanges = {
      1: { start: `${y}-01-01`, end: `${y}-03-31`, title: `Q1 ${y} (Jan - Mar)` },
      2: { start: `${y}-04-01`, end: `${y}-06-30`, title: `Q2 ${y} (Apr - Jun)` },
      3: { start: `${y}-07-01`, end: `${y}-09-30`, title: `Q3 ${y} (Jul - Sep)` },
      4: { start: `${y}-10-01`, end: `${y}-12-31`, title: `Q4 ${y} (Oct - Dec)` },
    };
    where.date = { [Op.between]: [qRanges[q].start, qRanges[q].end] };
    periodLabel = `${y}_Q${q}`;
    periodDisplay = `Quarterly - ${qRanges[q].title}`;
  } else if (date) {
    where.date = date;
    periodLabel = date;
    periodDisplay = `Daily (${date})`;
  } else if (startDate && endDate) {
    where.date = { [Op.between]: [startDate, endDate] };
    periodLabel = `${startDate}_to_${endDate}`;
    periodDisplay = `${startDate} to ${endDate}`;
  } else {
    const mStr = month && /^\d{4}-\d{2}$/.test(month) ? month : todayIst.slice(0, 7);
    const [y, m] = mStr.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    where.date = { [Op.between]: [`${mStr}-01`, `${mStr}-${String(lastDay).padStart(2, '0')}`] };
    periodLabel = mStr;
    periodDisplay = `Monthly (${mStr})`;
  }

  return { where, periodLabel, periodDisplay, employee_id };
}

/**
 * Excel (.xlsx) Export: Individual or All Employees In/Out Timings & Working Days Summary
 * Supports Default, Monthly, Quarterly, and Yearly ranges.
 */
export async function exportAttendanceExcel(req, res) {
  try {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const { where, periodLabel, employee_id } = resolveAttendanceDateFilter(req.query, todayIst);

    const records = await Attendance.findAll({
      where,
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department', 'employment_type', 'status'] },
        { model: Shift, as: 'shift', attributes: ['id', 'shift_name'] },
      ],
      order: [['date', 'ASC'], ['employee_id', 'ASC']],
    });

    // Aggregate working days summary per employee
    const empSummaryMap = new Map();
    for (const r of records) {
      const emp = r.employee;
      if (!emp) continue;
      if (!empSummaryMap.has(emp.id)) {
        empSummaryMap.set(emp.id, {
          code: emp.employee_code,
          name: emp.name,
          type: emp.employment_type === 'PART_TIME' ? 'Part-Time' : 'Full-Time',
          department: emp.department || '',
          status: emp.status,
          workingDays: 0,
          sundayCompDays: 0,
          leaveDays: 0,
          totalHours: 0,
          otHours: 0,
          permissionsUsed: 0,
          officeSlipHours: 0,
          shortfallHours: 0,
        });
      }
      const s = empSummaryMap.get(emp.id);
      const worked = Number(r.hours_worked) || 0;
      const ot = emp.employment_type === 'PART_TIME' ? 0 : (Number(r.ot_hours) || 0);
      s.totalHours += worked;
      s.otHours += ot;
      s.officeSlipHours += Number(r.office_slip_hours) || 0;
      s.shortfallHours += Number(r.shortfall_hours) || 0;
      if (Number(r.permission_hours) > 0) s.permissionsUsed += 1;

      const isSun = r.date ? new Date(r.date + 'T12:00:00+05:30').getDay() === 0 : false;
      if (emp.employment_type !== 'PART_TIME' && (r.is_sunday_comp || (isSun && worked > 0))) {
        s.sundayCompDays += 1;
      }

      if (r.daily_status === 'PRESENT' || r.daily_status === 'LATE') s.workingDays += 1;
      else if (r.daily_status === 'HALF_DAY') s.workingDays += 0.5;
      else if (r.daily_status === 'HALF_DAY_LEAVE') { s.leaveDays += 0.5; if (worked > 0) s.workingDays += 0.5; }
      else if (r.daily_status === 'LEAVE' || r.daily_status === 'ON_LEAVE') s.leaveDays += 1;
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SPTech Attendance System';
    wb.created = new Date();

    // Sheet 1: Working Days Summary
    const summarySheet = wb.addWorksheet('Working Days Summary');
    summarySheet.columns = [
      { header: 'Employee Code', key: 'code', width: 15 },
      { header: 'Employee Name', key: 'name', width: 24 },
      { header: 'Employment Type', key: 'type', width: 15 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Working Days', key: 'workingDays', width: 14 },
      { header: 'Sunday Comp Days', key: 'sundayCompDays', width: 17 },
      { header: 'Leave Days', key: 'leaveDays', width: 12 },
      { header: 'Regular Hours', key: 'regularHours', width: 14 },
      { header: 'OT Hours', key: 'otHours', width: 12 },
      { header: 'Total Hours', key: 'totalHours', width: 13 },
      { header: 'Permissions Used', key: 'permissionsUsed', width: 16 },
      { header: 'Office Slip Hrs', key: 'officeSlipHours', width: 15 },
      { header: 'Shortfall Hrs', key: 'shortfallHours', width: 14 },
    ];
    summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };

    for (const s of empSummaryMap.values()) {
      const regH = Math.max(0, Math.round((s.totalHours - s.otHours) * 100) / 100);
      summarySheet.addRow({
        ...s,
        regularHours: regH,
        otHours: Math.round(s.otHours * 100) / 100,
        totalHours: Math.round(s.totalHours * 100) / 100,
        officeSlipHours: Math.round(s.officeSlipHours * 100) / 100,
        shortfallHours: Math.round(s.shortfallHours * 100) / 100,
      });
    }

    // Sheet 2: Daily In/Out Log
    const logSheet = wb.addWorksheet('Daily In-Out Log');
    logSheet.columns = [
      { header: 'Date', key: 'date', width: 13 },
      { header: 'Day', key: 'day', width: 10 },
      { header: 'Employee Code', key: 'code', width: 15 },
      { header: 'Employee Name', key: 'name', width: 22 },
      { header: 'Type', key: 'type', width: 12 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Morning In', key: 'morningIn', width: 13 },
      { header: 'Lunch Out', key: 'lunchOut', width: 13 },
      { header: 'Lunch In', key: 'lunchIn', width: 13 },
      { header: 'Evening Out', key: 'eveningOut', width: 13 },
      { header: 'All Punch Logs (IST)', key: 'allLogs', width: 38 },
      { header: 'Worked Hrs', key: 'worked', width: 12 },
      { header: 'OT Hrs', key: 'ot', width: 10 },
      { header: 'Sunday Comp', key: 'sunComp', width: 13 },
      { header: 'Permission Hrs', key: 'perm', width: 14 },
      { header: 'Office Slip No', key: 'slipNo', width: 15 },
      { header: 'Office Slip Hrs', key: 'slipHrs', width: 14 },
      { header: 'Shortfall Hrs', key: 'shortfall', width: 13 },
      { header: 'Notes', key: 'notes', width: 26 },
    ];
    logSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    logSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };

    for (const r of records) {
      let parsedLogs = [];
      if (r.punch_logs) {
        try {
          const raw = typeof r.punch_logs === 'string' ? JSON.parse(r.punch_logs) : r.punch_logs;
          if (Array.isArray(raw)) parsedLogs = raw;
        } catch {
          parsedLogs = [];
        }
      }
      const logsText = parsedLogs.length > 0
        ? parsedLogs.map((l) => `${l.direction} ${formatIstTime(l.timestamp)}`).join(' | ')
        : '';
      const latestOut = [...parsedLogs].reverse().find((l) => l.direction === 'OUT')?.timestamp || r.evening_out_punch;
      const dayName = r.date ? new Date(r.date + 'T12:00:00+05:30').toLocaleDateString('en-US', { weekday: 'short' }) : '';

      logSheet.addRow({
        date: r.date,
        day: dayName,
        code: r.employee?.employee_code || '',
        name: r.employee?.name || '',
        type: r.employee?.employment_type === 'PART_TIME' ? 'Part-Time' : 'Full-Time',
        status: r.daily_status || '',
        morningIn: formatIstTime(r.morning_in_punch),
        lunchOut: formatIstTime(r.lunch_out_punch),
        lunchIn: formatIstTime(r.lunch_in_punch),
        eveningOut: formatIstTime(latestOut),
        allLogs: logsText,
        worked: Number(r.hours_worked || 0),
        ot: r.employee?.employment_type === 'PART_TIME' ? 0 : Number(r.ot_hours || 0),
        sunComp: r.is_sunday_comp ? 'Yes' : 'No',
        perm: Number(r.permission_hours || 0),
        slipNo: r.office_slip_no || '',
        slipHrs: Number(r.office_slip_hours || 0),
        shortfall: Number(r.shortfall_hours || 0),
        notes: r.override_reason || '',
      });
    }

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const scope = employee_id ? `emp${employee_id}_${periodLabel}` : periodLabel;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="SPTech_Attendance_${scope}.xlsx"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Attendance Excel export error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Excel (.xlsx) Export: Monthly Salary & Working Days Report (All Employees or Individual Employee)
 */
export async function exportSalaryExcel(req, res) {
  try {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const { month = todayIst.slice(0, 7), employee_id } = req.query;

    const where = {};
    if (employee_id) {
      where.id = parseInt(employee_id, 10);
    }

    const employees = await Employee.findAll({ where, order: [['employee_code', 'ASC']] });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'SPTech Attendance & Payroll';
    wb.created = new Date();

    const sheet = wb.addWorksheet(`Salary Report ${month}`);
    sheet.columns = [
      { header: 'Employee Code', key: 'code', width: 15 },
      { header: 'Employee Name', key: 'name', width: 24 },
      { header: 'Type', key: 'type', width: 12 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Working Days', key: 'workingDays', width: 14 },
      { header: 'Sunday Comp Days', key: 'sundayCompDays', width: 17 },
      { header: 'Leave Days', key: 'leaveDays', width: 12 },
      { header: 'Regular Hours', key: 'regularHours', width: 14 },
      { header: 'OT Hours', key: 'otHours', width: 11 },
      { header: 'Rate/Hr (₹)', key: 'hourlyRate', width: 13 },
      { header: 'OT Mult', key: 'otMultiplier', width: 10 },
      { header: 'Base Pay (₹)', key: 'basePay', width: 15 },
      { header: 'OT Pay (₹)', key: 'otPay', width: 13 },
      { header: 'PF Status', key: 'pfStatus', width: 12 },
      { header: 'PF 12% (₹)', key: 'epfDeduction', width: 13 },
      { header: 'Advance (₹)', key: 'advanceSettlement', width: 14 },
      { header: 'Shortfall Ded (₹)', key: 'shortfallDed', width: 17 },
      { header: 'Net Payable (₹)', key: 'netPayable', width: 17 },
    ];
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };

    let totalBase = 0;
    let totalOt = 0;
    let totalEpf = 0;
    let totalAdv = 0;
    let totalNet = 0;

    for (const emp of employees) {
      const calc = await calculateEmployeeMonthlyPayroll(emp.id, month);
      // Skip archived employees with zero activity in this month for company-wide export
      if (!employee_id && emp.status !== 'ACTIVE' && calc.summary.totalWorkedHours === 0 && calc.summary.leaveDays === 0) {
        continue;
      }

      const workingDays = calc.summary.presentDays + calc.summary.halfDays * 0.5;
      totalBase += calc.basePay;
      totalOt += calc.otPay;
      totalEpf += calc.epfDeduction;
      totalAdv += calc.advanceSettlement;
      totalNet += calc.estimatedTotal;

      sheet.addRow({
        code: emp.employee_code,
        name: emp.name,
        type: calc.summary.employmentType === 'PART_TIME' ? 'Part-Time' : 'Full-Time',
        department: emp.department || '',
        workingDays,
        sundayCompDays: calc.summary.sundayCompDays || 0,
        leaveDays: calc.summary.leaveDays || 0,
        regularHours: calc.summary.regularHours,
        otHours: calc.summary.otHours,
        hourlyRate: calc.summary.hourlyRate,
        otMultiplier: calc.summary.otMultiplier,
        basePay: calc.basePay,
        otPay: calc.otPay,
        pfStatus: calc.pfEnabled ? 'PF 12%' : 'No PF',
        epfDeduction: calc.epfDeduction,
        advanceSettlement: calc.advanceSettlement,
        shortfallDed: calc.summary.shortfallDeductionAmount || 0,
        netPayable: calc.estimatedTotal,
      });
    }

    const totalRow = sheet.addRow({
      code: 'TOTAL',
      name: '',
      basePay: Math.round(totalBase * 100) / 100,
      otPay: Math.round(totalOt * 100) / 100,
      epfDeduction: Math.round(totalEpf * 100) / 100,
      advanceSettlement: Math.round(totalAdv * 100) / 100,
      netPayable: Math.round(totalNet * 100) / 100,
    });
    totalRow.font = { bold: true };
    totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const scope = employee_id ? `emp${employee_id}_${month}` : month;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="SPTech_Salary_Report_${scope}.xlsx"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Salary Excel export error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Helper to draw a clean corporate PDF table with automatic page breaks
 */
function drawPdfTable(doc, title, headers, rows, colWidths) {
  const startX = 32;
  const pageBottom = doc.page.height - 42;
  const totalWidth = colWidths.reduce((a, b) => a + b, 0);

  const drawHeader = (y) => {
    doc.rect(startX, y, totalWidth, 20).fill('#0f4c81');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5);
    let cx = startX;
    headers.forEach((h, i) => {
      doc.text(h, cx + 3, y + 6, { width: colWidths[i] - 6, align: i >= 3 ? 'right' : 'left', ellipsis: true, lineBreak: false });
      cx += colWidths[i];
    });
    return y + 20;
  };

  if (doc.y > pageBottom - 55) doc.addPage();
  doc.fillColor('#0f4c81').font('Helvetica-Bold').fontSize(10.5).text(title, startX, doc.y);
  doc.moveDown(0.35);

  let y = drawHeader(doc.y);
  doc.font('Helvetica').fontSize(7.5);

  if (rows.length === 0) {
    doc.rect(startX, y, totalWidth, 20).fillAndStroke('#f8fafc', '#e2e8f0');
    doc.fillColor('#64748b').text('No records found for this period.', startX + 8, y + 6);
    doc.y = y + 26;
    return;
  }

  rows.forEach((row, rIdx) => {
    if (y > pageBottom - 20) {
      doc.addPage();
      y = drawHeader(36);
      doc.font('Helvetica').fontSize(7.5);
    }

    const isTotal = row.__isTotal === true;
    const bg = isTotal ? '#e2e8f0' : rIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
    doc.rect(startX, y, totalWidth, 18).fillAndStroke(bg, '#e2e8f0');
    doc.fillColor('#0f172a').font(isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);

    let cx = startX;
    row.cells.forEach((val, i) => {
      doc.text(String(val ?? ''), cx + 3, y + 5, {
        width: colWidths[i] - 6,
        align: i >= 3 ? 'right' : 'left',
        ellipsis: true,
        lineBreak: false,
      });
      cx += colWidths[i];
    });
    y += 18;
  });

  doc.y = y + 14;
}

/**
 * PDF (.pdf) Export: Individual or All Employees In/Out Timings & Working Days Summary
 * Supports Default, Monthly, Quarterly, and Yearly ranges.
 */
export async function exportAttendancePdf(req, res) {
  try {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const { where, periodLabel, periodDisplay, employee_id } = resolveAttendanceDateFilter(req.query, todayIst);

    const records = await Attendance.findAll({
      where,
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department', 'employment_type', 'status'] },
        { model: Shift, as: 'shift', attributes: ['id', 'shift_name'] },
      ],
      order: [['date', 'ASC'], ['employee_id', 'ASC']],
    });

    const empSummaryMap = new Map();
    for (const r of records) {
      const emp = r.employee;
      if (!emp) continue;
      if (!empSummaryMap.has(emp.id)) {
        empSummaryMap.set(emp.id, {
          code: emp.employee_code,
          name: emp.name,
          type: emp.employment_type === 'PART_TIME' ? 'Part-Time' : 'Full-Time',
          workingDays: 0,
          sundayCompDays: 0,
          leaveDays: 0,
          totalHours: 0,
          otHours: 0,
          permissionsUsed: 0,
          officeSlipHours: 0,
          shortfallHours: 0,
        });
      }
      const s = empSummaryMap.get(emp.id);
      const worked = Number(r.hours_worked) || 0;
      const ot = emp.employment_type === 'PART_TIME' ? 0 : (Number(r.ot_hours) || 0);
      s.totalHours += worked;
      s.otHours += ot;
      s.officeSlipHours += Number(r.office_slip_hours) || 0;
      s.shortfallHours += Number(r.shortfall_hours) || 0;
      if (Number(r.permission_hours) > 0) s.permissionsUsed += 1;

      const isSun = r.date ? new Date(r.date + 'T12:00:00+05:30').getDay() === 0 : false;
      if (emp.employment_type !== 'PART_TIME' && (r.is_sunday_comp || (isSun && worked > 0))) {
        s.sundayCompDays += 1;
      }
      if (r.daily_status === 'PRESENT' || r.daily_status === 'LATE') s.workingDays += 1;
      else if (r.daily_status === 'HALF_DAY') s.workingDays += 0.5;
      else if (r.daily_status === 'HALF_DAY_LEAVE') { s.leaveDays += 0.5; if (worked > 0) s.workingDays += 0.5; }
      else if (r.daily_status === 'LEAVE' || r.daily_status === 'ON_LEAVE') s.leaveDays += 1;
    }

    const buffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 32, size: 'A4', layout: 'landscape' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor('#0f4c81').font('Helvetica-Bold').fontSize(15).text('SPTech Enterprises Pvt Ltd - Attendance & In/Out Timings Report', 32, 26);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(`Period: ${periodDisplay}   |   Scope: ${employee_id ? 'Selected Employee' : 'All Employees'}   |   Generated: ${todayIst}`, 32, 46);
      doc.moveDown(1.1);

      const summaryRows = [...empSummaryMap.values()].map((s) => {
        const regH = Math.max(0, Math.round((s.totalHours - s.otHours) * 100) / 100);
        return {
          cells: [
            s.code,
            s.name,
            s.type,
            s.workingDays,
            s.sundayCompDays,
            s.leaveDays,
            regH.toFixed(2),
            s.otHours.toFixed(2),
            s.totalHours.toFixed(2),
            s.permissionsUsed,
            s.officeSlipHours.toFixed(2),
            s.shortfallHours.toFixed(2),
          ],
        };
      });

      drawPdfTable(
        doc,
        '1. Working Days Summary',
        ['Code', 'Employee Name', 'Type', 'Work Days', 'Sun Comp', 'Leaves', 'Reg Hrs', 'OT Hrs', 'Total Hrs', 'Perms', 'Slip Hrs', 'Shortfall'],
        summaryRows,
        [58, 138, 62, 56, 56, 48, 56, 52, 58, 46, 56, 56]
      );

      const logRows = records.map((r) => {
        let parsedLogs = [];
        if (r.punch_logs) {
          try {
            const raw = typeof r.punch_logs === 'string' ? JSON.parse(r.punch_logs) : r.punch_logs;
            if (Array.isArray(raw)) parsedLogs = raw;
          } catch {
            parsedLogs = [];
          }
        }
        const latestOut = [...parsedLogs].reverse().find((l) => l.direction === 'OUT')?.timestamp || r.evening_out_punch;
        const allTimingsText = parsedLogs.length > 0
          ? parsedLogs.map((l) => `${l.direction === 'IN' ? 'I' : 'O'}:${formatIstTime(l.timestamp).replace(' AM', 'a').replace(' PM', 'p')}`).join(' ')
          : `${formatIstTime(r.morning_in_punch) || '-'} / ${formatIstTime(latestOut) || '-'}`;
        return {
          cells: [
            r.date,
            r.employee?.employee_code || '',
            r.employee?.name || '',
            r.daily_status || '',
            formatIstTime(r.morning_in_punch) || '-',
            formatIstTime(r.lunch_out_punch) || '-',
            formatIstTime(r.lunch_in_punch) || '-',
            formatIstTime(latestOut) || '-',
            allTimingsText,
            Number(r.hours_worked || 0).toFixed(1),
            (r.employee?.employment_type === 'PART_TIME' ? 0 : Number(r.ot_hours || 0)).toFixed(1),
            Number(r.shortfall_hours || 0).toFixed(1),
          ],
        };
      });

      drawPdfTable(
        doc,
        '2. Daily In / Out Punch Timings',
        ['Date', 'Code', 'Employee', 'Status', 'In', 'L-Out', 'L-In', 'Out', 'All In/Out Logs', 'Hrs', 'OT', 'Short'],
        logRows,
        [56, 44, 96, 60, 48, 46, 46, 48, 198, 34, 32, 34]
      );

      doc.end();
    });

    const scope = employee_id ? `emp${employee_id}_${periodLabel}` : periodLabel;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="SPTech_Attendance_${scope}.pdf"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Attendance PDF export error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * PDF (.pdf) Export: Monthly Salary & Working Days Statement (All Employees or Individual Employee)
 */
export async function exportSalaryPdf(req, res) {
  try {
    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const { month = todayIst.slice(0, 7), employee_id } = req.query;

    const where = {};
    if (employee_id) where.id = parseInt(employee_id, 10);

    const employees = await Employee.findAll({ where, order: [['employee_code', 'ASC']] });

    let totalBase = 0;
    let totalOt = 0;
    let totalEpf = 0;
    let totalAdv = 0;
    let totalNet = 0;

    const rows = [];
    for (const emp of employees) {
      const calc = await calculateEmployeeMonthlyPayroll(emp.id, month);
      if (!employee_id && emp.status !== 'ACTIVE' && calc.summary.totalWorkedHours === 0 && calc.summary.leaveDays === 0) {
        continue;
      }

      const workingDays = calc.summary.presentDays + calc.summary.halfDays * 0.5;
      totalBase += calc.basePay;
      totalOt += calc.otPay;
      totalEpf += calc.epfDeduction;
      totalAdv += calc.advanceSettlement;
      totalNet += calc.estimatedTotal;

      rows.push({
        cells: [
          emp.employee_code,
          emp.name,
          calc.summary.employmentType === 'PART_TIME' ? 'Part-Time' : 'Full-Time',
          workingDays,
          calc.summary.sundayCompDays || 0,
          calc.summary.leaveDays || 0,
          calc.summary.regularHours.toFixed(1),
          calc.summary.otHours.toFixed(1),
          `${calc.summary.hourlyRate}`,
          calc.basePay.toFixed(2),
          calc.otPay.toFixed(2),
          calc.epfDeduction.toFixed(2),
          calc.advanceSettlement.toFixed(2),
          calc.estimatedTotal.toFixed(2),
        ],
      });
    }

    if (rows.length > 0) {
      rows.push({
        __isTotal: true,
        cells: [
          'TOTAL',
          `${rows.length} Staff`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          totalBase.toFixed(2),
          totalOt.toFixed(2),
          totalEpf.toFixed(2),
          totalAdv.toFixed(2),
          totalNet.toFixed(2),
        ],
      });
    }

    const buffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 32, size: 'A4', layout: 'landscape' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor('#0f4c81').font('Helvetica-Bold').fontSize(15).text('SPTech Enterprises Pvt Ltd — Monthly Salary & Payroll Report', 32, 26);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(`Month: ${month}   |   Currency: INR (Rs.)   |   Generated: ${todayIst}`, 32, 46);
      doc.moveDown(1.1);

      drawPdfTable(
        doc,
        `Monthly Salary Statement (${month})`,
        ['Code', 'Employee Name', 'Type', 'Days', 'SunC', 'Leave', 'Reg H', 'OT H', 'Rate', 'Base (Rs)', 'OT (Rs)', 'EPF (Rs)', 'Adv (Rs)', 'Net (Rs)'],
        rows,
        [52, 118, 54, 34, 34, 36, 40, 38, 40, 64, 54, 56, 54, 68]
      );

      doc.end();
    });

    const scope = employee_id ? `emp${employee_id}_${month}` : month;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="SPTech_Salary_Report_${scope}.pdf"`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('Salary PDF export error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}
