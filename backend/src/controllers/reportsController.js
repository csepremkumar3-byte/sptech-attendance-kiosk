import { Op } from 'sequelize';
import { Employee, Attendance, Kiosk, Payroll, LeaveRequest } from '../models/index.js';

export async function getDashboardStats(req, res) {
  try {
    const today = new Date().toISOString().split('T')[0];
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
