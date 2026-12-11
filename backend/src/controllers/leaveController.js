import { Op, fn, col, where as seqWhere } from 'sequelize';
import { LeaveType, LeaveBalance, LeaveRequest, Employee, Attendance } from '../models/index.js';
import { logAudit } from '../services/auditService.js';

export async function getLeaveTypes(req, res) {
  try {
    const types = await LeaveType.findAll({ order: [['id', 'ASC']] });
    return res.json({ success: true, leaveTypes: types });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function createLeaveType(req, res) {
  try {
    const { name, description, annual_limit = 12, is_paid = true } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) return res.status(400).json({ success: false, message: 'Leave type name is required.' });

    const existing = await LeaveType.findOne({
      where: seqWhere(fn('LOWER', col('name')), cleanName.toLowerCase()),
    });
    if (existing) {
      return res.status(400).json({ success: false, message: `Leave type "${cleanName}" already exists.` });
    }

    const parsedLimit = parseFloat(annual_limit);
    const leaveType = await LeaveType.create({
      name: cleanName,
      description: description ? String(description).trim() : null,
      annual_limit: Number.isNaN(parsedLimit) || parsedLimit < 0 ? 12 : parsedLimit,
      is_paid: Boolean(is_paid),
    });

    await logAudit({
      admin_id: req.user?.id,
      action: 'CREATE_LEAVE_TYPE',
      module: 'LEAVE',
      record_id: leaveType.id,
      new_value: leaveType.toJSON(),
      req,
    });

    return res.status(201).json({ success: true, message: `Leave type "${cleanName}" created.`, leaveType });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function deleteLeaveType(req, res) {
  try {
    const lt = await LeaveType.findByPk(req.params.id);
    if (!lt) return res.status(404).json({ success: false, message: 'Leave type not found.' });

    const inUseCount = await LeaveRequest.count({ where: { leave_type_id: lt.id } });
    if (inUseCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete "${lt.name}" because ${inUseCount} leave record(s) use it.`,
      });
    }

    await LeaveBalance.destroy({ where: { leave_type_id: lt.id } });
    const oldData = lt.toJSON();
    await lt.destroy();

    await logAudit({
      admin_id: req.user?.id,
      action: 'DELETE_LEAVE_TYPE',
      module: 'LEAVE',
      record_id: oldData.id,
      old_value: oldData,
      new_value: { deleted: true },
      req,
    });

    return res.json({ success: true, message: `Leave type "${oldData.name}" deleted.` });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getLeaveBalances(req, res) {
  try {
    const employee_id = req.query.employee_id || (req.user?.role === 'employee' ? req.user.id : null);
    const where = {};
    if (employee_id) where.employee_id = employee_id;

    const balances = await LeaveBalance.findAll({
      where,
      include: [
        { model: LeaveType, as: 'leaveType' },
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code'] }
      ]
    });

    return res.json({ success: true, balances });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getLeaveRequests(req, res) {
  try {
    const where = {};
    if (req.user?.role === 'employee') {
      where.employee_id = req.user.id;
    } else if (req.query.employee_id) {
      where.employee_id = req.query.employee_id;
    }

    const requests = await LeaveRequest.findAll({
      where,
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name', 'employee_code', 'department'] },
        { model: LeaveType, as: 'leaveType' }
      ],
      order: [['id', 'DESC']]
    });

    return res.json({ success: true, leaveRequests: requests });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getHrLeaveRequests(req, res) {
  try {
    const requests = await LeaveRequest.findAll({
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name'] },
        { model: LeaveType, as: 'leaveType', attributes: ['id', 'name'] },
      ],
      order: [['id', 'DESC']],
    });
    return res.json({ success: true, leaveRequests: requests });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function applyLeave(req, res) {
  try {
    const employee_id = req.user?.role === 'employee' ? req.user.id : req.body.employee_id;
    const {
      leave_type_id,
      from_date,
      to_date,
      number_of_days = 1,
      reason,
    } = req.body;

    if (!employee_id || !leave_type_id || !from_date || !to_date || !String(reason || '').trim()) {
      return res.status(400).json({ success: false, message: 'All leave application fields are required.' });
    }

    const parsedDays = parseFloat(number_of_days);
    if (Number.isNaN(parsedDays) || parsedDays < 0.5) {
      return res.status(400).json({ success: false, message: 'Number of leave days must be at least 0.5 (half day).' });
    }

    const leaveType = await LeaveType.findByPk(parseInt(leave_type_id, 10));
    if (!leaveType) {
      return res.status(400).json({ success: false, message: 'Selected leave type is invalid. Please select an Admin-configured leave type.' });
    }

    const request = await LeaveRequest.create({
      employee_id: parseInt(employee_id, 10),
      leave_type_id: leaveType.id,
      from_date,
      to_date,
      number_of_days: Math.round(parsedDays * 100) / 100,
      reason: String(reason).trim(),
      status: 'PENDING',
    });

    const populated = await LeaveRequest.findByPk(request.id, {
      include: [
        { model: Employee, as: 'employee', attributes: ['id', 'name'] },
        { model: LeaveType, as: 'leaveType', attributes: ['id', 'name'] },
      ],
    });

    await logAudit({
      admin_id: req.user?.id,
      action: req.user?.role === 'hr' ? 'HR_CREATE_LEAVE' : 'APPLY_LEAVE',
      module: 'LEAVE',
      record_id: request.id,
      new_value: {
        employee_id: request.employee_id,
        leave_type_id: leaveType.id,
        leave_type_name: leaveType.name,
        from_date,
        to_date,
        number_of_days: request.number_of_days,
        createdByRole: req.user?.role,
      },
      req,
    });

    return res.status(201).json({
      success: true,
      message: 'Leave request submitted for Admin approval.',
      request: populated || request,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function updateLeaveStatus(req, res) {
  try {
    const { id } = req.params;
    const { status } = req.body; // 'APPROVED' or 'REJECTED'

    if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid leave status' });
    }

    const request = await LeaveRequest.findByPk(id, {
      include: [{ model: Employee, as: 'employee' }]
    });

    if (!request) return res.status(404).json({ success: false, message: 'Leave request not found' });

    request.status = status;
    request.approved_by = req.user.id;
    request.approved_at = new Date();
    await request.save();

    // If approved, update leave balance and mark daily attendance
    if (status === 'APPROVED') {
      const year = new Date(request.from_date).getFullYear();
      let balance = await LeaveBalance.findOne({
        where: { employee_id: request.employee_id, leave_type_id: request.leave_type_id, year }
      });

      if (balance) {
        balance.used = Math.round((Number(balance.used || 0) + Number(request.number_of_days || 0)) * 100) / 100;
        balance.remaining = Math.max(0, Math.round((Number(balance.allocated || 0) - balance.used) * 100) / 100);
        await balance.save();
      }

      // Mark daily attendance record as LEAVE or HALF_DAY_LEAVE (for 0.5 day)
      const isHalfDayOnly = Number(request.number_of_days) === 0.5;
      const hasTrailingHalf = Number(request.number_of_days) % 1 === 0.5 && Number(request.number_of_days) > 0.5;
      const curr = new Date(request.from_date + 'T00:00:00');
      const end = new Date(request.to_date + 'T00:00:00');

      while (curr <= end) {
        const dStr = curr.toISOString().split('T')[0];
        const isLastDay = curr.getTime() === end.getTime();
        const targetStatus = isHalfDayOnly || (hasTrailingHalf && isLastDay) ? 'HALF_DAY_LEAVE' : 'LEAVE';

        let att = await Attendance.findOne({
          where: { employee_id: request.employee_id, date: dStr }
        });
        if (!att) {
          await Attendance.create({
            employee_id: request.employee_id,
            date: dStr,
            daily_status: targetStatus,
            shift_id: request.employee?.shift_id,
          });
        } else {
          att.daily_status = targetStatus;
          await att.save();
        }
        curr.setDate(curr.getDate() + 1);
      }
    }

    await logAudit({
      admin_id: req.user.id,
      action: `LEAVE_${status}`,
      module: 'LEAVE',
      record_id: request.id,
      new_value: { status, approved_by: req.user.id },
      req,
    });

    return res.json({ success: true, message: `Leave request has been ${status.toLowerCase()}`, request });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
