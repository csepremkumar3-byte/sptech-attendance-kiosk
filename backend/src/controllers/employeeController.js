import bcrypt from 'bcryptjs';
import {
  Employee,
  Shift,
  SalaryHistory,
  Attendance,
  Advance,
  Payroll,
  SalarySlip,
  LeaveRequest,
  LeaveBalance,
  FaceVerificationLog,
} from '../models/index.js';
import { logAudit } from '../services/auditService.js';
import { resyncEmployeePayrolls } from '../services/payrollService.js';

export async function getAllEmployees(req, res) {
  try {
    const employees = await Employee.findAll({
      include: [{ model: Shift, as: 'shift' }],
      attributes: { exclude: ['password_hash', 'face_id_ref'] },
      order: [['id', 'DESC']]
    });

    // Append biometric status flag
    const results = await Promise.all(employees.map(async (emp) => {
      const full = await Employee.findByPk(emp.id, { attributes: ['face_id_ref'] });
      return {
        ...emp.toJSON(),
        has_face_enrolled: Boolean(full?.face_id_ref)
      };
    }));

    return res.json({ success: true, employees: results });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getEmployeeById(req, res) {
  try {
    const emp = await Employee.findByPk(req.params.id, {
      include: [{ model: Shift, as: 'shift' }],
      attributes: { exclude: ['password_hash', 'face_id_ref'] }
    });
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }
    const full = await Employee.findByPk(emp.id, { attributes: ['face_id_ref'] });
    return res.json({
      success: true,
      employee: {
        ...emp.toJSON(),
        has_face_enrolled: Boolean(full?.face_id_ref)
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function getEmployeeByCode(req, res) {
  try {
    const { code } = req.params;
    const emp = await Employee.findOne({
      where: { employee_code: code },
      include: [{ model: Shift, as: 'shift' }],
      attributes: { exclude: ['password_hash', 'face_id_ref'] }
    });

    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee code not found' });
    }

    const full = await Employee.findByPk(emp.id, { attributes: ['face_id_ref'] });

    return res.json({
      success: true,
      employee: {
        ...emp.toJSON(),
        has_face_enrolled: Boolean(full?.face_id_ref)
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

async function generateNextEmployeeCode() {
  const all = await Employee.findAll({ attributes: ['employee_code'] });
  let maxNum = 0;
  for (const row of all) {
    const m = String(row.employee_code || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  let candidateNum = maxNum + 1;
  while (true) {
    const code = `SP${String(candidateNum).padStart(3, '0')}`;
    const exists = await Employee.findOne({ where: { employee_code: code } });
    if (!exists) return code;
    candidateNum++;
  }
}

export async function createEmployee(req, res) {
  try {
    const isHrUser = req.user?.role === 'hr';
    const {
      name,
      employee_code,
      password,
      shift_id,
      salary_per_hour,
      date_of_joining,
      status = 'ACTIVE',
      employment_type = 'FULL_TIME',
      no_lunch_punch = false,
      pf_enabled = false,
      department,
      designation,
      email,
      phone,
      epf_number,
      surname,
      dob,
      address,
      govt_id_no,
      bank_name,
      bank_acc_no,
      bank_acc_holder,
      bank_ifsc,
      blood_group,
      emergency_name,
      emergency_phone,
      emergency_address,
      emergency_relationship,
      education_details,
      previous_experience,
    } = req.body;

    // Validate ONLY Name and Date of Joining; all other fields are optional
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Employee Name is required.' });
    }
    if (!date_of_joining || !String(date_of_joining).trim()) {
      return res.status(400).json({ success: false, message: 'Date of Joining is required.' });
    }

    // Strictly restrict Job & Payroll Assignment to Admin ONLY (never accepted from HR)
    let resolvedCode = null;
    if (!isHrUser && employee_code && String(employee_code).trim()) {
      resolvedCode = String(employee_code).trim().toUpperCase();
      const existing = await Employee.findOne({ where: { employee_code: resolvedCode } });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Employee Code is already taken.' });
      }
    } else {
      resolvedCode = await generateNextEmployeeCode();
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash((!isHrUser && password) ? password : 'password123', salt);

    const resolvedSalary = (!isHrUser && salary_per_hour !== undefined && salary_per_hour !== '' && salary_per_hour !== null)
      ? Math.max(0, parseFloat(salary_per_hour) || 0)
      : 0;
    const resolvedShiftId = (!isHrUser && shift_id) ? parseInt(shift_id, 10) : null;
    const resolvedDepartment = (!isHrUser && department && String(department).trim()) ? String(department).trim() : 'Pending Assignment';
    const resolvedDesignation = (!isHrUser && designation && String(designation).trim()) ? String(designation).trim() : 'Pending Assignment';
    const resolvedEpf = (!isHrUser && epf_number && String(epf_number).trim()) ? String(epf_number).trim() : null;

    const resolvedEmploymentType = String(employment_type || 'FULL_TIME').toUpperCase() === 'PART_TIME'
      ? 'PART_TIME'
      : 'FULL_TIME';
    const resolvedNoLunch = !isHrUser ? Boolean(no_lunch_punch) : false;
    const resolvedPfEnabled = (!isHrUser && resolvedEmploymentType !== 'PART_TIME') ? Boolean(pf_enabled) : false;

    const employee = await Employee.create({
      name: String(name).trim(),
      employee_code: resolvedCode,
      password_hash,
      face_id_ref: null,
      shift_id: resolvedShiftId,
      salary_per_hour: resolvedSalary,
      date_of_joining: String(date_of_joining).trim(),
      status: isHrUser ? 'ACTIVE' : (status || 'ACTIVE'),
      employment_type: resolvedEmploymentType,
      no_lunch_punch: resolvedNoLunch,
      pf_enabled: resolvedPfEnabled,
      department: resolvedDepartment,
      designation: resolvedDesignation,
      email: email || null,
      phone: phone || null,
      epf_number: resolvedEpf,
      surname: surname || null,
      dob: dob || null,
      address: address || null,
      govt_id_no: govt_id_no || null,
      bank_name: bank_name || null,
      bank_acc_no: bank_acc_no || null,
      bank_acc_holder: bank_acc_holder || null,
      bank_ifsc: bank_ifsc || null,
      blood_group: blood_group || null,
      emergency_name: emergency_name || null,
      emergency_phone: emergency_phone || null,
      emergency_address: emergency_address || null,
      emergency_relationship: emergency_relationship || null,
      education_details: education_details || null,
      previous_experience: previous_experience || null,
    });

    // If initial face photo provided, validate & index BEFORE keeping record on duplicate collision
    let faceWarning = null;
    if (req.body.image) {
      try {
        const { indexEmployeeFace } = await import('../services/awsRekognitionService.js');
        const rek = await indexEmployeeFace(employee.id, req.body.image);
        if (rek && rek.faceId) {
          employee.rekognition_face_id = rek.faceId;
          employee.face_id_ref = rek.faceId;
        }
      } catch (e) {
        console.warn('Face index error during create:', e.message);
        // If this face already belongs to another active employee, roll back the duplicate creation and inform the user clearly!
        if (e.message && e.message.includes('already registered under')) {
          await employee.destroy();
          return res.status(400).json({
            success: false,
            message: e.message,
          });
        }
        faceWarning = e.message;
      }

      try {
        const { saveProfilePhoto } = await import('../services/photoStorageService.js');
        const photoUrl = await saveProfilePhoto(employee.id, req.body.image);
        if (photoUrl) employee.profile_photo = photoUrl;
      } catch (e) {
        console.warn('Photo save error:', e.message);
      }

      await employee.save();
    }

    // Record initial salary history entry only when Admin assigns a positive rate
    if (!isHrUser && resolvedSalary > 0) {
      const joinDate = employee.date_of_joining;
      const initialToDate = new Date(joinDate);
      initialToDate.setFullYear(initialToDate.getFullYear() + 1);

      await SalaryHistory.create({
        employee_id: employee.id,
        revised_by: req.user?.id || 1,
        old_rate: 0,
        new_rate: employee.salary_per_hour,
        effective_from: joinDate,
        effective_to: initialToDate.toISOString().split('T')[0],
        reason: 'Initial onboarding salary configuration'
      });
    }

    await logAudit({
      admin_id: req.user?.id,
      action: isHrUser ? 'HR_REGISTER_EMPLOYEE' : 'CREATE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: employee.id,
      new_value: isHrUser
        ? { name: employee.name, date_of_joining: employee.date_of_joining, registeredBy: 'HR' }
        : { name: employee.name, employee_code: employee.employee_code, department: employee.department, designation: employee.designation, salary_per_hour: employee.salary_per_hour },
      req,
    });

    // HR receives ONLY onboarding confirmation (strictly no job/payroll details)
    if (isHrUser) {
      return res.status(201).json({
        success: true,
        message: faceWarning
          ? `Employee saved, but face needs re-capture: ${faceWarning}`
          : 'Employee registered successfully. Pending Job & Payroll assignment by Admin.',
        faceWarning,
        employee: {
          id: employee.id,
          name: employee.name,
          date_of_joining: employee.date_of_joining,
          has_face_enrolled: Boolean(employee.rekognition_face_id),
        }
      });
    }

    return res.status(201).json({
      success: true,
      message: faceWarning
        ? `Employee created, but face needs re-capture: ${faceWarning}`
        : 'Employee created successfully',
      faceWarning,
      employee: {
        id: employee.id,
        name: employee.name,
        employee_code: employee.employee_code,
        date_of_joining: employee.date_of_joining,
        status: employee.status,
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

export async function updateEmployee(req, res) {
  try {
    const employee = await Employee.findByPk(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const oldData = employee.toJSON();
    const {
      name,
      employee_code,
      date_of_joining,
      shift_id,
      salary_per_hour,
      status,
      department,
      designation,
      email,
      phone,
      password,
      salary_revision_reason,
    } = req.body;

    // Allow Admin to update Employee Code (checking uniqueness)
    if (employee_code !== undefined && String(employee_code).trim()) {
      const cleanCode = String(employee_code).trim().toUpperCase();
      if (cleanCode !== employee.employee_code) {
        const conflict = await Employee.findOne({ where: { employee_code: cleanCode } });
        if (conflict) {
          return res.status(400).json({ success: false, message: `Employee Code "${cleanCode}" is already assigned.` });
        }
        employee.employee_code = cleanCode;
      }
    }

    if (date_of_joining !== undefined && String(date_of_joining).trim()) {
      employee.date_of_joining = String(date_of_joining).trim();
    }

    let payrollInputsChanged = false;

    // Check if salary changed
    if (salary_per_hour !== undefined && salary_per_hour !== '' && salary_per_hour !== null) {
      const oldRate = Number(employee.salary_per_hour) || 0;
      const newRate = parseFloat(salary_per_hour);
      if (!Number.isNaN(newRate) && newRate >= 0 && Math.abs(newRate - oldRate) > 1e-6) {
        const fromDate = new Date().toISOString().split('T')[0];
        const toDateObj = new Date(fromDate);
        toDateObj.setFullYear(toDateObj.getFullYear() + 1);

        await SalaryHistory.create({
          employee_id: employee.id,
          revised_by: req.user?.id || 1,
          old_rate: oldRate,
          new_rate: newRate,
          effective_from: fromDate,
          effective_to: toDateObj.toISOString().split('T')[0],
          reason: salary_revision_reason || 'Administrative salary rate assignment',
        });

        employee.salary_per_hour = newRate;
        payrollInputsChanged = true;
      }
    }

    if (name !== undefined && String(name).trim()) employee.name = String(name).trim();
    if (shift_id !== undefined) {
      const nextShiftId = shift_id ? parseInt(shift_id, 10) : null;
      if (nextShiftId !== employee.shift_id) payrollInputsChanged = true;
      employee.shift_id = nextShiftId;
    }
    if (status) employee.status = status;
    if (req.body.employment_type !== undefined) {
      const nextType = String(req.body.employment_type).toUpperCase() === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
      if (nextType !== employee.employment_type) payrollInputsChanged = true;
      employee.employment_type = nextType;
      if (nextType === 'PART_TIME' && employee.pf_enabled) {
        employee.pf_enabled = false;
        payrollInputsChanged = true;
      }
    }
    if (req.body.no_lunch_punch !== undefined) {
      employee.no_lunch_punch = Boolean(req.body.no_lunch_punch);
    }
    if (req.body.pf_enabled !== undefined) {
      const nextPf = employee.employment_type === 'PART_TIME' ? false : Boolean(req.body.pf_enabled);
      if (nextPf !== Boolean(employee.pf_enabled)) payrollInputsChanged = true;
      employee.pf_enabled = nextPf;
    }
    if (department !== undefined) employee.department = department;
    if (designation !== undefined) employee.designation = designation;

    // Optional face photo update during Admin edit
    if (req.body.image) {
      try {
        const { saveProfilePhoto } = await import('../services/photoStorageService.js');
        const photoUrl = await saveProfilePhoto(employee.id, req.body.image);
        if (photoUrl) employee.profile_photo = photoUrl;
      } catch (e) {
        console.warn('Photo update warning:', e.message);
      }
      try {
        const { indexEmployeeFace } = await import('../services/awsRekognitionService.js');
        const rek = await indexEmployeeFace(employee.id, req.body.image, employee.rekognition_face_id);
        if (rek && rek.faceId) {
          employee.rekognition_face_id = rek.faceId;
          employee.face_id_ref = rek.faceId;
        }
      } catch (e) {
        console.warn('Face index update warning:', e.message);
      }
    }
    if (email !== undefined) employee.email = email;
    if (phone !== undefined) employee.phone = phone;
    if (req.body.epf_number !== undefined) employee.epf_number = req.body.epf_number;
    if (req.body.surname !== undefined) employee.surname = req.body.surname;
    if (req.body.dob !== undefined) employee.dob = req.body.dob;
    if (req.body.address !== undefined) employee.address = req.body.address;
    if (req.body.govt_id_no !== undefined) employee.govt_id_no = req.body.govt_id_no;
    if (req.body.bank_name !== undefined) employee.bank_name = req.body.bank_name;
    if (req.body.bank_acc_no !== undefined) employee.bank_acc_no = req.body.bank_acc_no;
    if (req.body.bank_acc_holder !== undefined) employee.bank_acc_holder = req.body.bank_acc_holder;
    if (req.body.bank_ifsc !== undefined) employee.bank_ifsc = req.body.bank_ifsc;
    if (req.body.blood_group !== undefined) employee.blood_group = req.body.blood_group;
    if (req.body.emergency_name !== undefined) employee.emergency_name = req.body.emergency_name;
    if (req.body.emergency_phone !== undefined) employee.emergency_phone = req.body.emergency_phone;
    if (req.body.emergency_address !== undefined) employee.emergency_address = req.body.emergency_address;
    if (req.body.emergency_relationship !== undefined) employee.emergency_relationship = req.body.emergency_relationship;
    if (req.body.education_details !== undefined) employee.education_details = req.body.education_details;
    if (req.body.previous_experience !== undefined) employee.previous_experience = req.body.previous_experience;

    if (password) {
      const salt = await bcrypt.genSalt(10);
      employee.password_hash = await bcrypt.hash(password, salt);
    }

    await employee.save();

    if (payrollInputsChanged) {
      await resyncEmployeePayrolls(employee.id);
    }

    await logAudit({
      admin_id: req.user?.id,
      action: 'UPDATE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: employee.id,
      old_value: oldData,
      new_value: employee.toJSON(),
      req,
    });

    return res.json({
      success: true,
      message: 'Employee updated successfully',
      employee: {
        id: employee.id,
        name: employee.name,
        employee_code: employee.employee_code,
        salary_per_hour: employee.salary_per_hour,
        pf_enabled: Boolean(employee.pf_enabled),
        status: employee.status,
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Register/Enroll Face Biometric Template
 * Section 4 & 6: Camera-based enrollment, multiple frames, stores biometric template into face_id_ref
 */
export async function enrollFace(req, res) {
  try {
    const employee = await Employee.findByPk(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const { image } = req.body;
    if (!image) {
      return res.status(400).json({ success: false, message: 'Employee face photo is required for face registration.' });
    }

    // 1. Save Profile Photo to persistent storage (S3 or database URL)
    try {
      const { saveProfilePhoto } = await import('../services/photoStorageService.js');
      const photoUrl = await saveProfilePhoto(employee.id, image);
      if (photoUrl) {
        employee.profile_photo = photoUrl;
      }
    } catch (photoErr) {
      console.warn('Profile photo storage warning:', photoErr.message);
    }

    // 2. Index face in recognition collection
    const { isRekognitionConfigured, indexEmployeeFace } = await import('../services/awsRekognitionService.js');
    if (!isRekognitionConfigured()) {
      return res.status(500).json({ success: false, message: 'Face registration service is currently unavailable.' });
    }

    const rekResult = await indexEmployeeFace(employee.id, image, employee.rekognition_face_id);
    if (!rekResult || !rekResult.faceId) {
      return res.status(400).json({
        success: false,
        message: 'No clear face detected. Please ensure a front-facing position and good lighting.'
      });
    }

    employee.rekognition_face_id = rekResult.faceId;
    employee.face_id_ref = rekResult.faceId;
    await employee.save();

    await logAudit({
      admin_id: req.user?.id,
      action: 'FACE_ENROLLMENT',
      module: 'BIOMETRIC',
      record_id: employee.id,
      new_value: {
        enrolled: true,
        awsRekognitionFaceId: employee.rekognition_face_id,
        hasProfilePhoto: Boolean(employee.profile_photo),
      },
      req,
    });

    return res.json({
      success: true,
      message: `Face profile registered successfully for ${employee.name}`,
      profile_photo: employee.profile_photo,
      rekognition_face_id: employee.rekognition_face_id,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Soft Delete (Archive) Employee for Audit Retention:
 * - Marks employee INACTIVE while preserving ALL attendance, payroll, salary, and bonus records in DB.
 * - Removes active face from live kiosk recognition so ex-employee cannot punch in.
 */
export async function softDeleteEmployee(req, res) {
  try {
    const employee = await Employee.findByPk(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const oldData = { status: employee.status, hasFace: Boolean(employee.rekognition_face_id) };

    if (employee.rekognition_face_id) {
      try {
        const { deleteEmployeeFace } = await import('../services/awsRekognitionService.js');
        await deleteEmployeeFace(employee.rekognition_face_id);
      } catch (e) {
        console.warn('Face removal during soft delete warning:', e.message);
      }
      employee.rekognition_face_id = null;
      employee.face_id_ref = null;
    }

    employee.status = 'INACTIVE';
    await employee.save();

    await logAudit({
      admin_id: req.user?.id,
      action: 'SOFT_DELETE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: employee.id,
      old_value: oldData,
      new_value: {
        status: 'INACTIVE',
        archivedForAudit: true,
        reason: req.body?.reason || 'Employee exited company (archived for audit)',
      },
      req,
    });

    return res.json({
      success: true,
      message: `${employee.name} (${employee.employee_code}) archived (soft-deleted). Historical records retained for audit.`,
      employee: {
        id: employee.id,
        name: employee.name,
        employee_code: employee.employee_code,
        status: employee.status,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Restore a Soft-Deleted Employee back to ACTIVE status
 */
export async function restoreEmployee(req, res) {
  try {
    const employee = await Employee.findByPk(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    employee.status = 'ACTIVE';
    await employee.save();

    await logAudit({
      admin_id: req.user?.id,
      action: 'RESTORE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: employee.id,
      new_value: { status: 'ACTIVE' },
      req,
    });

    return res.json({
      success: true,
      message: `${employee.name} (${employee.employee_code}) restored to Active status.`,
      employee: {
        id: employee.id,
        name: employee.name,
        employee_code: employee.employee_code,
        status: employee.status,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * Hard Delete (Permanent Removal) of an Individual Employee:
 * Permanently removes face from recognition collection, S3 photo, related records, and employee row.
 */
export async function hardDeleteEmployee(req, res) {
  try {
    const employee = await Employee.findByPk(req.params.id);
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Employee not found' });
    }

    const snapshot = {
      id: employee.id,
      name: employee.name,
      employee_code: employee.employee_code,
      department: employee.department,
      status: employee.status,
    };

    // 1. Delete face from recognition collection
    if (employee.rekognition_face_id) {
      try {
        const { deleteEmployeeFace } = await import('../services/awsRekognitionService.js');
        await deleteEmployeeFace(employee.rekognition_face_id);
      } catch (e) {
        console.warn('Face cleanup warning during hard delete:', e.message);
      }
    }

    // 2. Delete S3 profile photo if present
    if (employee.profile_photo && employee.profile_photo.includes('.amazonaws.com/')) {
      try {
        const { S3Client, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
        const bucket = process.env.AWS_S3_BUCKET || 'sptech-attendance-photos-0416';
        const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1';
        const config = { region };
        if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
          config.credentials = {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
            ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
          };
        }
        const key = employee.profile_photo.split('.amazonaws.com/')[1];
        if (key) {
          const s3 = new S3Client(config);
          await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        }
      } catch (e) {
        console.warn('S3 cleanup warning during hard delete:', e.message);
      }
    }

    // 3. Delete dependent child records cleanly (order respects FK constraints)
    const empPayrolls = await Payroll.findAll({ where: { employee_id: employee.id }, attributes: ['id'] });
    const payrollIds = empPayrolls.map((p) => p.id);
    if (payrollIds.length > 0) {
      await SalarySlip.destroy({ where: { payroll_id: payrollIds } });
    }
    await Advance.destroy({ where: { employee_id: employee.id } });
    await Payroll.destroy({ where: { employee_id: employee.id } });
    await SalaryHistory.destroy({ where: { employee_id: employee.id } });
    await LeaveRequest.destroy({ where: { employee_id: employee.id } });
    await LeaveBalance.destroy({ where: { employee_id: employee.id } });
    await FaceVerificationLog.destroy({ where: { employee_id: employee.id } });
    await Attendance.destroy({ where: { employee_id: employee.id } });

    // 4. Delete Employee record permanently
    await employee.destroy();

    await logAudit({
      admin_id: req.user?.id,
      action: 'HARD_DELETE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: snapshot.id,
      old_value: snapshot,
      new_value: { permanentlyDeleted: true },
      req,
    });

    return res.json({
      success: true,
      message: `${snapshot.name} (${snapshot.employee_code}) permanently deleted.`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * HR Secondary User: List Active Employees (HR-allowed fields ONLY — strictly NO Job/Payroll/Salary fields)
 */
export async function getHrEmployees(req, res) {
  try {
    const employees = await Employee.findAll({
      where: { status: 'ACTIVE' },
      attributes: [
        'id',
        'name',
        'surname',
        'date_of_joining',
        'dob',
        'phone',
        'email',
        'govt_id_no',
        'blood_group',
        'address',
        'bank_name',
        'bank_acc_no',
        'bank_acc_holder',
        'bank_ifsc',
        'emergency_name',
        'emergency_relationship',
        'emergency_phone',
        'emergency_address',
        'education_details',
        'previous_experience',
        'employment_type',
        'attendance_start_date',
        'rekognition_face_id',
      ],
      order: [['id', 'DESC']],
    });

    const sanitized = employees.map((emp) => {
      const d = emp.toJSON();
      const hasFace = Boolean(d.rekognition_face_id);
      delete d.rekognition_face_id;
      return { ...d, has_face_enrolled: hasFace };
    });

    return res.json({ success: true, employees: sanitized });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * HR Secondary User: Edit Existing Employee (Strictly HR-allowed personal/bank/emergency/education/face fields ONLY)
 */
export async function updateHrEmployee(req, res) {
  try {
    const employee = await Employee.findOne({ where: { id: req.params.id, status: 'ACTIVE' } });
    if (!employee) {
      return res.status(404).json({ success: false, message: 'Active employee not found' });
    }

    const oldSnapshot = { name: employee.name, date_of_joining: employee.date_of_joining, employment_type: employee.employment_type };

    // Explicitly allow ONLY HR onboarding fields (Job & Payroll fields are strictly ignored!)
    const allowedFields = [
      'surname', 'dob', 'phone', 'email', 'govt_id_no', 'blood_group', 'address',
      'bank_name', 'bank_acc_no', 'bank_acc_holder', 'bank_ifsc',
      'emergency_name', 'emergency_relationship', 'emergency_phone', 'emergency_address',
      'education_details', 'previous_experience',
    ];

    if (req.body.name !== undefined && String(req.body.name).trim()) {
      employee.name = String(req.body.name).trim();
    }
    if (req.body.date_of_joining !== undefined && String(req.body.date_of_joining).trim()) {
      employee.date_of_joining = String(req.body.date_of_joining).trim();
    }
    if (req.body.employment_type !== undefined) {
      employee.employment_type = String(req.body.employment_type).toUpperCase() === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
    }
    for (const f of allowedFields) {
      if (req.body[f] !== undefined) {
        employee[f] = req.body[f] === '' ? null : req.body[f];
      }
    }

    // Optional Face Re-Capture with cross-employee duplicate check
    if (req.body.image) {
      try {
        const { indexEmployeeFace } = await import('../services/awsRekognitionService.js');
        const rek = await indexEmployeeFace(employee.id, req.body.image, employee.rekognition_face_id);
        if (rek && rek.faceId) {
          employee.rekognition_face_id = rek.faceId;
          employee.face_id_ref = rek.faceId;
        }
      } catch (e) {
        return res.status(400).json({ success: false, message: e.message });
      }
      try {
        const { saveProfilePhoto } = await import('../services/photoStorageService.js');
        const photoUrl = await saveProfilePhoto(employee.id, req.body.image);
        if (photoUrl) employee.profile_photo = photoUrl;
      } catch (e) {
        console.warn('HR photo update warning:', e.message);
      }
    }

    await employee.save();

    await logAudit({
      admin_id: req.user?.id,
      action: 'HR_UPDATE_EMPLOYEE',
      module: 'EMPLOYEE',
      record_id: employee.id,
      old_value: oldSnapshot,
      new_value: { name: employee.name, date_of_joining: employee.date_of_joining, employment_type: employee.employment_type },
      req,
    });

    return res.json({
      success: true,
      message: `${employee.name} updated successfully.`,
      employee: {
        id: employee.id,
        name: employee.name,
        date_of_joining: employee.date_of_joining,
        employment_type: employee.employment_type,
        has_face_enrolled: Boolean(employee.rekognition_face_id),
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
