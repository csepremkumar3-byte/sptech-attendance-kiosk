import bcrypt from 'bcryptjs';
import { Admin, Employee, Shift } from '../models/index.js';
import { generateToken } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';

export async function adminLogin(req, res) {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Username and password are required' });
    }

    const admin = await Admin.findOne({ where: { username } });
    if (!admin || String(admin.role || 'ADMIN').toUpperCase() !== 'ADMIN') {
      return res.status(401).json({ success: false, message: 'Invalid administrator credentials' });
    }

    const isMatch = await bcrypt.compare(password, admin.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid administrator credentials' });
    }

    const token = generateToken({ id: admin.id, username: admin.username, role: 'admin' });

    await logAudit({
      admin_id: admin.id,
      action: 'ADMIN_LOGIN',
      module: 'AUTH',
      record_id: admin.id,
      new_value: { username: admin.username },
      req,
    });

    return res.json({
      success: true,
      message: 'Admin login successful',
      token,
      user: {
        id: admin.id,
        username: admin.username,
        name: admin.name,
        role: 'admin',
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error during login', error: err.message });
  }
}

export async function hrLogin(req, res) {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Username and password are required' });
    }

    const hrUser = await Admin.findOne({ where: { username: username.trim() } });
    if (!hrUser || String(hrUser.role || '').toUpperCase() !== 'HR') {
      return res.status(401).json({ success: false, message: 'Invalid HR credentials' });
    }

    const isMatch = await bcrypt.compare(password, hrUser.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid HR credentials' });
    }

    const token = generateToken({ id: hrUser.id, username: hrUser.username, role: 'hr' });

    await logAudit({
      admin_id: hrUser.id,
      action: 'HR_LOGIN',
      module: 'AUTH',
      record_id: hrUser.id,
      new_value: { username: hrUser.username },
      req,
    });

    return res.json({
      success: true,
      message: 'HR sign-in successful',
      token,
      user: {
        id: hrUser.id,
        username: hrUser.username,
        name: hrUser.name,
        role: 'hr',
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error during HR login', error: err.message });
  }
}

export async function employeeLogin(req, res) {
  try {
    const { employee_code, password } = req.body;
    if (!employee_code || !password) {
      return res.status(400).json({ success: false, message: 'Employee code and password are required' });
    }

    const employee = await Employee.findOne({
      where: { employee_code },
      include: [{ model: Shift, as: 'shift' }]
    });

    if (!employee) {
      return res.status(401).json({ success: false, message: 'Employee not found' });
    }

    if (employee.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, message: 'Employee account is deactivated' });
    }

    const isMatch = await bcrypt.compare(password, employee.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid password' });
    }

    const token = generateToken({ id: employee.id, employee_code: employee.employee_code, role: 'employee' });

    return res.json({
      success: true,
      message: 'Employee login successful',
      token,
      user: {
        id: employee.id,
        name: employee.name,
        employee_code: employee.employee_code,
        department: employee.department,
        designation: employee.designation,
        salary_per_hour: employee.salary_per_hour,
        shift: employee.shift,
        role: 'employee',
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error during employee login', error: err.message });
  }
}

export async function getMe(req, res) {
  try {
    return res.json({
      success: true,
      user: req.user
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
