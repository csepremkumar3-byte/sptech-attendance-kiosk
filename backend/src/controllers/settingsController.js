import { SystemSetting, Employee } from '../models/index.js';
import { logAudit } from '../services/auditService.js';

export function getTodayIst() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

/**
 * Returns the global attendance start date (YYYY-MM-DD), falling back to today IST.
 */
export async function getGlobalAttendanceStartDate() {
  const todayIst = getTodayIst();
  try {
    const setting = await SystemSetting.findOne({ where: { key: 'attendance_start_date' } });
    if (setting?.value && /^\d{4}-\d{2}-\d{2}$/.test(setting.value)) {
      return setting.value;
    }
  } catch {
    // ignore if table not ready
  }
  return todayIst;
}

/**
 * Resolves effective start date for an individual employee:
 * Uses employee's HR-configured attendance_start_date if set, otherwise global start date.
 */
export async function getEffectiveStartDateForEmployee(employee, cachedGlobalStartDate = null) {
  if (employee?.attendance_start_date && /^\d{4}-\d{2}-\d{2}$/.test(String(employee.attendance_start_date))) {
    return String(employee.attendance_start_date);
  }
  return cachedGlobalStartDate || (await getGlobalAttendanceStartDate());
}

export async function getAttendanceStartDate(req, res) {
  try {
    const todayIst = getTodayIst();
    const globalStartDate = await getGlobalAttendanceStartDate();
    const isGlobalLive = todayIst >= globalStartDate;

    const activeEmployees = await Employee.findAll({
      where: { status: 'ACTIVE' },
      attributes: ['id', 'name', 'attendance_start_date'],
      order: [['name', 'ASC']],
    });

    const employeeSchedules = activeEmployees.map((emp) => {
      const effectiveDate = emp.attendance_start_date || globalStartDate;
      return {
        id: emp.id,
        name: emp.name,
        attendance_start_date: emp.attendance_start_date || null,
        effective_start_date: effectiveDate,
        is_live: todayIst >= effectiveDate,
      };
    });

    const anyEmployeeLive =
      employeeSchedules.length > 0
        ? employeeSchedules.some((s) => s.is_live)
        : isGlobalLive;

    return res.json({
      success: true,
      attendance_start_date: globalStartDate,
      today_ist: todayIst,
      is_live: isGlobalLive,
      any_employee_live: anyEmployeeLive,
      employee_schedules: employeeSchedules,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function setAttendanceStartDate(req, res) {
  try {
    const { attendance_start_date, employee_id, clear_override = false } = req.body;
    const todayIst = getTodayIst();

    // Case 1: Individual Employee Start Date set by HR / Admin
    if (employee_id) {
      const employee = await Employee.findOne({ where: { id: parseInt(employee_id, 10), status: 'ACTIVE' } });
      if (!employee) {
        return res.status(404).json({ success: false, message: 'Active employee not found.' });
      }

      if (clear_override) {
        const oldVal = employee.attendance_start_date || null;
        employee.attendance_start_date = null;
        await employee.save();

        await logAudit({
          admin_id: req.user?.id,
          action: 'CLEAR_EMPLOYEE_START_DATE',
          module: 'SYSTEM',
          record_id: employee.id,
          old_value: { attendance_start_date: oldVal },
          new_value: { attendance_start_date: null, setByRole: req.user?.role },
          req,
        });

        const globalStartDate = await getGlobalAttendanceStartDate();
        return res.json({
          success: true,
          message: `${employee.name} now follows the global start date (${globalStartDate}).`,
          scope: 'employee',
          employee_id: employee.id,
          attendance_start_date: globalStartDate,
          today_ist: todayIst,
          is_live: todayIst >= globalStartDate,
        });
      }

      if (!attendance_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(String(attendance_start_date).trim())) {
        return res.status(400).json({ success: false, message: 'Valid date (YYYY-MM-DD) is required.' });
      }

      const cleanDate = String(attendance_start_date).trim();
      const oldVal = employee.attendance_start_date || null;
      employee.attendance_start_date = cleanDate;
      await employee.save();

      await logAudit({
        admin_id: req.user?.id,
        action: 'SET_EMPLOYEE_START_DATE',
        module: 'SYSTEM',
        record_id: employee.id,
        old_value: { attendance_start_date: oldVal },
        new_value: { employee_name: employee.name, attendance_start_date: cleanDate, setByRole: req.user?.role },
        req,
      });

      const isEmpLive = todayIst >= cleanDate;
      return res.json({
        success: true,
        message: isEmpLive
          ? `Attendance, punch-in & payroll enabled for ${employee.name} (starts ${cleanDate}).`
          : `Attendance, punch-in & payroll for ${employee.name} scheduled to start on ${cleanDate}.`,
        scope: 'employee',
        employee_id: employee.id,
        employee_name: employee.name,
        attendance_start_date: cleanDate,
        today_ist: todayIst,
        is_live: isEmpLive,
      });
    }

    // Case 2: Global Start Date for All Employees
    if (!attendance_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(String(attendance_start_date).trim())) {
      return res.status(400).json({ success: false, message: 'Valid date (YYYY-MM-DD) is required.' });
    }

    const cleanDate = String(attendance_start_date).trim();
    const [setting, created] = await SystemSetting.findOrCreate({
      where: { key: 'attendance_start_date' },
      defaults: { value: cleanDate, updated_by: req.user?.id || null },
    });

    const oldVal = created ? null : setting.value;
    if (!created) {
      setting.value = cleanDate;
      setting.updated_by = req.user?.id || null;
      await setting.save();
    }

    // Reset per-employee overrides when HR applies a new date to All Employees
    if (req.body.apply_to_all !== false) {
      await Employee.update({ attendance_start_date: null }, { where: {} });
    }

    await logAudit({
      admin_id: req.user?.id,
      action: 'SET_ATTENDANCE_START_DATE',
      module: 'SYSTEM',
      record_id: setting.id,
      old_value: { attendance_start_date: oldVal },
      new_value: { attendance_start_date: cleanDate, scope: 'all', setByRole: req.user?.role },
      req,
    });

    const isLive = todayIst >= cleanDate;
    return res.json({
      success: true,
      scope: 'all',
      message: isLive
        ? `Live attendance, punch-in & payroll enabled for all employees (starts ${cleanDate}).`
        : `Attendance, punch-in & payroll for all employees scheduled to start on ${cleanDate}.`,
      attendance_start_date: cleanDate,
      today_ist: todayIst,
      is_live: isLive,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
