import { Router } from 'express';
import { authenticate, requireAdmin, requireHrOrAdmin, requireEmployeeOrAdmin } from '../middleware/auth.js';
import * as authCtrl from '../controllers/authController.js';
import * as empCtrl from '../controllers/employeeController.js';
import * as faceCtrl from '../controllers/faceController.js';
import * as attCtrl from '../controllers/attendanceController.js';
import * as kioskCtrl from '../controllers/kioskController.js';
import * as shiftCtrl from '../controllers/shiftController.js';
import * as leaveCtrl from '../controllers/leaveController.js';
import * as advCtrl from '../controllers/advanceController.js';
import * as salCtrl from '../controllers/salaryHistoryController.js';
import * as payCtrl from '../controllers/payrollController.js';
import * as bonusCtrl from '../controllers/bonusController.js';
import * as repCtrl from '../controllers/reportsController.js';
import * as audCtrl from '../controllers/auditController.js';
import * as settingsCtrl from '../controllers/settingsController.js';

const router = Router();

// 1. Authentication
router.post('/auth/admin/login', authCtrl.adminLogin);
router.post('/auth/hr/login', authCtrl.hrLogin);
router.post('/auth/employee/login', authCtrl.employeeLogin);
router.get('/auth/me', authenticate, authCtrl.getMe);

// 2. Kiosk Face Verification & HR Onboarding Endpoints
router.get('/employees/code/:code', empCtrl.getEmployeeByCode);
router.post('/face/verify', faceCtrl.verifyFace);
router.post('/face/identify-punch', faceCtrl.identifyAndPunch);
router.post('/attendance/punch', attCtrl.punchAttendance);
router.post('/attendance/sync-offline', attCtrl.syncOfflineBatch);

// 3. Employees & HR Actions (Add, Edit HR details, Set Start Date, Test Face, Create Leave)
router.get('/hr/employees', authenticate, requireHrOrAdmin, empCtrl.getHrEmployees);
router.post('/hr/employees', authenticate, requireHrOrAdmin, empCtrl.createEmployee);
router.put('/hr/employees/:id', authenticate, requireHrOrAdmin, empCtrl.updateHrEmployee);
router.post('/hr/test-face', authenticate, requireHrOrAdmin, faceCtrl.testFaceRecognition);
router.get('/hr/leaves', authenticate, requireHrOrAdmin, leaveCtrl.getHrLeaveRequests);
router.post('/hr/leaves', authenticate, requireHrOrAdmin, leaveCtrl.applyLeave);
router.get('/settings/attendance-start-date', settingsCtrl.getAttendanceStartDate);
router.put('/settings/attendance-start-date', authenticate, requireHrOrAdmin, settingsCtrl.setAttendanceStartDate);

router.get('/employees', authenticate, requireAdmin, empCtrl.getAllEmployees);
router.get('/employees/:id', authenticate, requireAdmin, empCtrl.getEmployeeById);
router.post('/employees', authenticate, requireAdmin, empCtrl.createEmployee);
router.put('/employees/:id', authenticate, requireAdmin, empCtrl.updateEmployee);
router.patch('/employees/:id/soft-delete', authenticate, requireAdmin, empCtrl.softDeleteEmployee);
router.patch('/employees/:id/restore', authenticate, requireAdmin, empCtrl.restoreEmployee);
router.delete('/employees/:id', authenticate, requireAdmin, empCtrl.hardDeleteEmployee);
router.post('/employees/:id/face', authenticate, requireAdmin, empCtrl.enrollFace);
router.post('/employees/:id/enroll-face', authenticate, requireAdmin, empCtrl.enrollFace);

// 4. Kiosks
router.get('/kiosks', kioskCtrl.getAllKiosks);
router.post('/kiosks', authenticate, requireAdmin, kioskCtrl.createKiosk);
router.put('/kiosks/:id', authenticate, requireAdmin, kioskCtrl.updateKiosk);
router.patch('/kiosks/:id/toggle', authenticate, requireAdmin, kioskCtrl.toggleKioskStatus);

// 5. Shifts
router.get('/shifts', shiftCtrl.getAllShifts);
router.post('/shifts', authenticate, requireAdmin, shiftCtrl.createShift);
router.put('/shifts/:id', authenticate, requireAdmin, shiftCtrl.updateShift);
router.delete('/shifts/:id', authenticate, requireAdmin, shiftCtrl.deleteShift);

// 6. Attendance
router.get('/attendance/today', authenticate, requireAdmin, attCtrl.getTodayAttendance);
router.get('/attendance/history', authenticate, requireAdmin, attCtrl.getAttendanceHistory);
router.get('/attendance/my', authenticate, requireEmployeeOrAdmin, attCtrl.getMyAttendance);
router.post('/attendance/override', authenticate, requireAdmin, attCtrl.overrideAttendance);
router.post('/attendance/admin-manual-punch', authenticate, requireAdmin, attCtrl.adminManualPunch);

// 7. Leaves (Admin manages Leave Types & approves/rejects; HR creates Leave Requests from Admin Leave Types)
router.get('/leave-types', leaveCtrl.getLeaveTypes);
router.post('/leave-types', authenticate, requireAdmin, leaveCtrl.createLeaveType);
router.delete('/leave-types/:id', authenticate, requireAdmin, leaveCtrl.deleteLeaveType);
router.get('/leaves/balances', authenticate, leaveCtrl.getLeaveBalances);
router.get('/leaves', authenticate, leaveCtrl.getLeaveRequests);
router.post('/leaves/apply', authenticate, leaveCtrl.applyLeave);
router.patch('/leaves/:id/status', authenticate, requireAdmin, leaveCtrl.updateLeaveStatus);

// 8. Advances
router.get('/advances', authenticate, advCtrl.getAllAdvances);
router.post('/advances', authenticate, requireAdmin, advCtrl.createAdvance);
router.put('/advances/:id', authenticate, requireAdmin, advCtrl.updateAdvance);

// 9. Salary History
router.get('/salary-history', authenticate, salCtrl.getSalaryHistory);
router.post('/salary-history/revise', authenticate, requireAdmin, salCtrl.reviseSalaryRate);

// 10. Payroll & Salary Slips
router.get('/payroll/preview', authenticate, requireAdmin, payCtrl.getPayrollPreview);
router.post('/payroll/process', authenticate, requireAdmin, payCtrl.processPayroll);
router.post('/payroll/process-all', authenticate, requireAdmin, payCtrl.processAllPayroll);
router.get('/payroll', authenticate, payCtrl.getAllPayrolls);
router.get('/salary-slips/:payrollId/download', payCtrl.downloadSalarySlip);

// 10b. Bonus Calculation & Statements (Excluding OT)
router.get('/bonus', authenticate, requireAdmin, bonusCtrl.calculateBonus);
router.get('/bonus/calculate', authenticate, requireAdmin, bonusCtrl.calculateBonus);
router.get('/bonus/export', authenticate, requireAdmin, bonusCtrl.exportBonusCsv);
router.get('/bonus/export/excel', authenticate, requireAdmin, bonusCtrl.exportBonusExcel);
router.get('/bonus/export/pdf', authenticate, requireAdmin, bonusCtrl.exportBonusPdf);

// 11. Reports & Dashboard (CSV, Excel .xlsx, & PDF .pdf)
router.get('/reports/dashboard', authenticate, repCtrl.getDashboardStats);
router.get('/reports/attendance', authenticate, repCtrl.getAttendanceReport);
router.get('/reports/attendance/excel', authenticate, requireAdmin, repCtrl.exportAttendanceExcel);
router.get('/reports/attendance/pdf', authenticate, requireAdmin, repCtrl.exportAttendancePdf);
router.get('/reports/salary/excel', authenticate, requireAdmin, repCtrl.exportSalaryExcel);
router.get('/reports/salary/pdf', authenticate, requireAdmin, repCtrl.exportSalaryPdf);

// 12. Audit Logs
router.get('/audit', authenticate, requireAdmin, audCtrl.getAuditLogs);

// 13. System Wipe & Reset
router.post('/admin/wipe-data', authenticate, requireAdmin, async (req, res) => {
  try {
    const { wipeAllApplicationData } = await import('../utils/wipeAllData.js');
    const result = await wipeAllApplicationData();
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

export default router;
