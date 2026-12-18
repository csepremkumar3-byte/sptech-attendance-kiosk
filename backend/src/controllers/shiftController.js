import { Shift, Employee, Attendance } from '../models/index.js';
import { logAudit } from '../services/auditService.js';
import { resyncShiftEmployeesCurrentPayroll } from '../services/payrollService.js';

function parseOtMultiplier(val, fallback = 1.0) {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (Number.isNaN(num) || num < 0) return fallback;
  return num; // Properly preserves 0 (0x OT) without falling back!
}

export async function getAllShifts(req, res) {
  try {
    const shifts = await Shift.findAll({
      include: [{ model: Employee, as: 'employees', attributes: ['id', 'name', 'employee_code'] }],
      order: [['id', 'ASC']]
    });
    return res.json({ success: true, shifts });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function createShift(req, res) {
  try {
    const {
      shift_name,
      morning_in,
      lunch_out,
      lunch_in,
      evening_out,
      ot_rate_multiplier,
    } = req.body;

    if (!shift_name || !morning_in || !lunch_out || !lunch_in || !evening_out) {
      return res.status(400).json({ success: false, message: 'All shift times and shift name are required' });
    }

    const shift = await Shift.create({
      shift_name: String(shift_name).trim(),
      morning_in,
      lunch_out,
      lunch_in,
      evening_out,
      ot_rate_multiplier: parseOtMultiplier(ot_rate_multiplier, 1.0),
    });

    await logAudit({
      admin_id: req.user?.id,
      action: 'CREATE_SHIFT',
      module: 'SHIFT',
      record_id: shift.id,
      new_value: shift.toJSON(),
      req,
    });

    return res.status(201).json({ success: true, message: 'Shift created successfully', shift });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function updateShift(req, res) {
  try {
    const shift = await Shift.findByPk(req.params.id);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    const oldData = shift.toJSON();
    const { shift_name, morning_in, lunch_out, lunch_in, evening_out, ot_rate_multiplier } = req.body;

    if (shift_name !== undefined && String(shift_name).trim()) shift.shift_name = String(shift_name).trim();
    if (morning_in) shift.morning_in = morning_in;
    if (lunch_out) shift.lunch_out = lunch_out;
    if (lunch_in) shift.lunch_in = lunch_in;
    if (evening_out) shift.evening_out = evening_out;
    if (ot_rate_multiplier !== undefined && ot_rate_multiplier !== null && ot_rate_multiplier !== '') {
      shift.ot_rate_multiplier = parseOtMultiplier(ot_rate_multiplier, shift.ot_rate_multiplier);
    }

    await shift.save();

    if (Number(oldData.ot_rate_multiplier) !== Number(shift.ot_rate_multiplier)) {
      await resyncShiftEmployeesCurrentPayroll(shift.id);
    }

    await logAudit({
      admin_id: req.user?.id,
      action: 'UPDATE_SHIFT',
      module: 'SHIFT',
      record_id: shift.id,
      old_value: oldData,
      new_value: shift.toJSON(),
      req,
    });

    return res.json({ success: true, message: 'Shift updated successfully', shift });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteShift(req, res) {
  try {
    const shift = await Shift.findByPk(req.params.id);
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    const oldData = shift.toJSON();

    // Cleanly detach shift references before deleting so no foreign key error occurs
    await Employee.update({ shift_id: null }, { where: { shift_id: shift.id } });
    await Attendance.update({ shift_id: null }, { where: { shift_id: shift.id } });
    await shift.destroy();

    await logAudit({
      admin_id: req.user?.id,
      action: 'DELETE_SHIFT',
      module: 'SHIFT',
      record_id: oldData.id,
      old_value: oldData,
      new_value: { deleted: true },
      req,
    });

    return res.json({ success: true, message: `Shift "${oldData.shift_name}" deleted successfully.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
