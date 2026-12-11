import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  UserCog,
  CalendarClock,
  CalendarPlus,
  ScanFace,
  Search,
  RefreshCw,
} from 'lucide-react';
import { CameraView } from '../camera/CameraView';
import { EmployeeAvatar } from './EmployeeAvatar';
import { FaceDetectionResult } from '../face-ai/faceEngine';

const getTodayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const getTomorrowIst = () => {
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(tomorrow);
};

interface HrEmployeeForm {
  name: string;
  surname: string;
  date_of_joining: string;
  employment_type: 'FULL_TIME' | 'PART_TIME';
  dob: string;
  phone: string;
  email: string;
  govt_id_no: string;
  blood_group: string;
  address: string;
  bank_name: string;
  bank_acc_no: string;
  bank_acc_holder: string;
  bank_ifsc: string;
  emergency_name: string;
  emergency_relationship: string;
  emergency_phone: string;
  emergency_address: string;
  education_details: string;
  previous_experience: string;
  face_image: string;
}

const createInitialForm = (): HrEmployeeForm => ({
  name: '',
  surname: '',
  date_of_joining: getTodayIst(),
  employment_type: 'FULL_TIME',
  dob: '',
  phone: '',
  email: '',
  govt_id_no: '',
  blood_group: '',
  address: '',
  bank_name: '',
  bank_acc_no: '',
  bank_acc_holder: '',
  bank_ifsc: '',
  emergency_name: '',
  emergency_relationship: '',
  emergency_phone: '',
  emergency_address: '',
  education_details: '',
  previous_experience: '',
  face_image: '',
});

interface HrEmployeeRecord {
  id: number;
  name: string;
  surname?: string | null;
  date_of_joining?: string | null;
  employment_type?: 'FULL_TIME' | 'PART_TIME';
  dob?: string | null;
  phone?: string | null;
  email?: string | null;
  govt_id_no?: string | null;
  blood_group?: string | null;
  address?: string | null;
  bank_name?: string | null;
  bank_acc_no?: string | null;
  bank_acc_holder?: string | null;
  bank_ifsc?: string | null;
  emergency_name?: string | null;
  emergency_relationship?: string | null;
  emergency_phone?: string | null;
  emergency_address?: string | null;
  education_details?: string | null;
  previous_experience?: string | null;
  has_face_enrolled?: boolean;
}

interface HrWorkspaceProps {
  token: string;
  onStartDateUpdated?: (info: { attendance_start_date: string; is_live: boolean; any_employee_live?: boolean }) => void;
}

type HrAction = 'add' | 'edit' | 'schedule' | 'leave' | 'test';

export const HrWorkspace: React.FC<HrWorkspaceProps> = ({ token, onStartDateUpdated }) => {
  const [activeAction, setActiveAction] = useState<HrAction>('add');

  // Shared Add / Edit form state (Strictly HR-allowed fields ONLY)
  const [form, setForm] = useState<HrEmployeeForm>(createInitialForm);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Edit Existing Employee state
  const [employees, setEmployees] = useState<HrEmployeeRecord[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEmp, setSelectedEmp] = useState<HrEmployeeRecord | null>(null);

  // Attendance Start Date state (All Employees + Individual Employee)
  const [startDate, setStartDate] = useState<string>(getTodayIst());
  const [todayIst, setTodayIst] = useState<string>(getTodayIst());
  const [isLive, setIsLive] = useState<boolean>(true);
  const [scheduleScope, setScheduleScope] = useState<'all' | 'employee'>('all');
  const [scheduleEmployeeId, setScheduleEmployeeId] = useState<string>('');
  const [employeeSchedules, setEmployeeSchedules] = useState<
    Array<{ id: number; name: string; attendance_start_date: string | null; effective_start_date: string; is_live: boolean }>
  >([]);
  const [loadingDate, setLoadingDate] = useState(false);
  const [savingDate, setSavingDate] = useState(false);

  // HR Create Leave state (Select Employee, Existing or Custom Leave Type, 0.5/1 Day, Reason)
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: number; name: string; annual_limit: number }>>([]);
  const [hrLeaves, setHrLeaves] = useState<any[]>([]);
  const [loadingLeaves, setLoadingLeaves] = useState(false);
  const [submittingLeave, setSubmittingLeave] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employee_id: '',
    leave_type_mode: 'existing' as 'existing' | 'custom',
    leave_type_id: '',
    custom_leave_type: '',
    from_date: getTodayIst(),
    to_date: getTodayIst(),
    number_of_days: '1',
    reason: '',
  });

  // Test Face Recognition state
  const [testingFace, setTestingFace] = useState(false);
  const [testScanStatus, setTestScanStatus] = useState<'idle' | 'scanning' | 'success' | 'failure'>('idle');
  const [testResult, setTestResult] = useState<{
    matched: boolean;
    message: string;
    similarity?: number;
    employee?: { id: number; name: string; employment_type?: string; date_of_joining?: string };
  } | null>(null);
  const lastTestRef = useRef<number>(0);

  const authHeaders = useCallback(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  const fetchHrEmployees = useCallback(async () => {
    setLoadingEmployees(true);
    try {
      const res = await fetch('/api/hr/employees', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok && data.success) {
        setEmployees(data.employees || []);
      }
    } catch {
      // ignore
    } finally {
      setLoadingEmployees(false);
    }
  }, [authHeaders]);

  const fetchStartDate = useCallback(async () => {
    setLoadingDate(true);
    try {
      const res = await fetch('/api/settings/attendance-start-date');
      const data = await res.json();
      if (res.ok && data.success) {
        setStartDate(data.attendance_start_date || getTodayIst());
        setTodayIst(data.today_ist || getTodayIst());
        setIsLive(Boolean(data.is_live));
        setEmployeeSchedules(data.employee_schedules || []);
        onStartDateUpdated?.({
          attendance_start_date: data.attendance_start_date || getTodayIst(),
          is_live: Boolean(data.is_live),
          any_employee_live: Boolean(data.any_employee_live ?? data.is_live),
        });
      }
    } catch {
      // ignore
    } finally {
      setLoadingDate(false);
    }
  }, [onStartDateUpdated]);

  const fetchHrLeavesData = useCallback(async () => {
    setLoadingLeaves(true);
    try {
      const [typesRes, leavesRes] = await Promise.all([
        fetch('/api/leave-types').then((r) => r.json()),
        fetch('/api/hr/leaves', { headers: authHeaders() }).then((r) => r.json()),
      ]);
      if (typesRes?.success) setLeaveTypes(typesRes.leaveTypes || []);
      if (leavesRes?.success) setHrLeaves(leavesRes.leaveRequests || []);
    } catch {
      // ignore
    } finally {
      setLoadingLeaves(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    fetchStartDate();
  }, [fetchStartDate]);

  useEffect(() => {
    if (activeAction === 'edit') {
      fetchHrEmployees();
    } else if (activeAction === 'schedule') {
      fetchStartDate();
      fetchHrEmployees();
    } else if (activeAction === 'leave') {
      fetchHrEmployees();
      fetchHrLeavesData();
    }
  }, [activeAction, fetchHrEmployees, fetchStartDate, fetchHrLeavesData]);

  const switchAction = (action: HrAction) => {
    setActiveAction(action);
    setError(null);
    setSuccessMsg(null);
    setCameraOpen(false);
    setTestResult(null);
    setTestScanStatus('idle');
    if (action === 'add') {
      setSelectedEmp(null);
      setForm(createInitialForm());
    }
  };

  const selectEmployeeForEdit = (emp: HrEmployeeRecord) => {
    setSelectedEmp(emp);
    setError(null);
    setSuccessMsg(null);
    setCameraOpen(false);
    setForm({
      name: emp.name || '',
      surname: emp.surname || '',
      date_of_joining: emp.date_of_joining || getTodayIst(),
      employment_type: emp.employment_type === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME',
      dob: emp.dob || '',
      phone: emp.phone || '',
      email: emp.email || '',
      govt_id_no: emp.govt_id_no || '',
      blood_group: emp.blood_group || '',
      address: emp.address || '',
      bank_name: emp.bank_name || '',
      bank_acc_no: emp.bank_acc_no || '',
      bank_acc_holder: emp.bank_acc_holder || '',
      bank_ifsc: emp.bank_ifsc || '',
      emergency_name: emp.emergency_name || '',
      emergency_relationship: emp.emergency_relationship || '',
      emergency_phone: emp.emergency_phone || '',
      emergency_address: emp.emergency_address || '',
      education_details: emp.education_details || '',
      previous_experience: emp.previous_experience || '',
      face_image: '',
    });
  };

  const buildPayload = () => ({
    name: form.name.trim(),
    surname: form.surname.trim() || '',
    date_of_joining: form.date_of_joining,
    employment_type: form.employment_type,
    dob: form.dob || '',
    phone: form.phone.trim() || '',
    email: form.email.trim() || '',
    govt_id_no: form.govt_id_no.trim() || '',
    blood_group: form.blood_group || '',
    address: form.address.trim() || '',
    bank_name: form.bank_name.trim() || '',
    bank_acc_no: form.bank_acc_no.trim() || '',
    bank_acc_holder: form.bank_acc_holder.trim() || '',
    bank_ifsc: form.bank_ifsc.trim() || '',
    emergency_name: form.emergency_name.trim() || '',
    emergency_relationship: form.emergency_relationship.trim() || '',
    emergency_phone: form.emergency_phone.trim() || '',
    emergency_address: form.emergency_address.trim() || '',
    education_details: form.education_details.trim() || '',
    previous_experience: form.previous_experience.trim() || '',
    image: form.face_image || undefined,
  });

  const handleSubmitEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Full Name is required.');
      return;
    }
    if (!form.date_of_joining.trim()) {
      setError('Date of Joining is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const isEdit = activeAction === 'edit' && selectedEmp;
      const url = isEdit ? `/api/hr/employees/${selectedEmp.id}` : '/api/hr/employees';
      const method = isEdit ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Unable to save employee details.');
      }

      if (isEdit) {
        setSuccessMsg(data.message || `${form.name} updated successfully.`);
        setForm((prev) => ({ ...prev, face_image: '' }));
        setCameraOpen(false);
        await fetchHrEmployees();
      } else {
        setSuccessMsg(
          data.faceWarning
            ? `${data.employee?.name || form.name} saved. Note: ${data.faceWarning}`
            : `${data.employee?.name || form.name} registered successfully.`
        );
        setForm(createInitialForm());
        setCameraOpen(false);
      }
    } catch (err: any) {
      setError(err.message || 'Operation failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveStartDate = async (dateToSave: string, clearOverride = false) => {
    if (scheduleScope === 'employee' && !scheduleEmployeeId) {
      setError('Please select an employee first.');
      return;
    }
    setSavingDate(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const payload: any = {
        attendance_start_date: dateToSave,
      };
      if (scheduleScope === 'employee') {
        payload.employee_id = Number(scheduleEmployeeId);
        if (clearOverride) payload.clear_override = true;
      }

      const res = await fetch('/api/settings/attendance-start-date', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Unable to save attendance start date.');
      }
      setSuccessMsg(data.message || `Start date saved (${data.attendance_start_date}).`);
      await fetchStartDate();
    } catch (err: any) {
      setError(err.message || 'Unable to update start date.');
    } finally {
      setSavingDate(false);
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.employee_id) {
      setError('Please select an employee.');
      return;
    }
    if (leaveForm.leave_type_mode === 'existing' && !leaveForm.leave_type_id) {
      setError('Please select a leave type or switch to Custom Leave Type.');
      return;
    }
    if (leaveForm.leave_type_mode === 'custom' && !leaveForm.custom_leave_type.trim()) {
      setError('Please enter a custom leave type name.');
      return;
    }
    const parsedDays = parseFloat(String(leaveForm.number_of_days));
    if (Number.isNaN(parsedDays) || parsedDays < 0.5) {
      setError('Number of days must be at least 0.5 (Half Day).');
      return;
    }
    if (!leaveForm.reason.trim()) {
      setError('Please enter a reason for the leave.');
      return;
    }

    setSubmittingLeave(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const payload: any = {
        employee_id: Number(leaveForm.employee_id),
        from_date: leaveForm.from_date,
        to_date: leaveForm.to_date,
        number_of_days: parsedDays,
        reason: leaveForm.reason.trim(),
      };
      if (leaveForm.leave_type_mode === 'custom') {
        payload.custom_leave_type = leaveForm.custom_leave_type.trim();
      } else {
        payload.leave_type_id = Number(leaveForm.leave_type_id);
      }

      const res = await fetch('/api/hr/leaves', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Unable to create leave request.');
      }

      setSuccessMsg(data.message || 'Leave request submitted for Admin approval.');
      setLeaveForm({
        employee_id: '',
        leave_type_mode: 'existing',
        leave_type_id: '',
        custom_leave_type: '',
        from_date: getTodayIst(),
        to_date: getTodayIst(),
        number_of_days: '1',
        reason: '',
      });
      await fetchHrLeavesData();
    } catch (err: any) {
      setError(err.message || 'Failed to submit leave request.');
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleTestFaceCaptured = useCallback(
    async (faceResult: FaceDetectionResult) => {
      const now = Date.now();
      if (now - lastTestRef.current < 2200 || testingFace || testResult) return;
      if (!faceResult.image) return;
      lastTestRef.current = now;

      setTestingFace(true);
      setTestScanStatus('scanning');
      setError(null);

      try {
        const res = await fetch('/api/hr/test-face', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ image: faceResult.image }),
        });
        const data = await res.json();
        if (!res.ok && !data.message) {
          throw new Error('Unable to run face verification test.');
        }

        if (data.matched) {
          setTestScanStatus('success');
          setTestResult({
            matched: true,
            message: data.message,
            similarity: data.similarity,
            employee: data.employee,
          });
        } else {
          setTestScanStatus('failure');
          setTestResult({
            matched: false,
            message: data.message || 'Face not recognized. Please register or re-capture face profile.',
          });
        }
      } catch (err: any) {
        setTestScanStatus('failure');
        setTestResult({
          matched: false,
          message: err.message || 'Face verification test failed. Please try again.',
        });
      } finally {
        setTestingFace(false);
      }
    },
    [authHeaders, testingFace, testResult]
  );

  const filteredEmployees = employees.filter((e) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (e.name || '').toLowerCase().includes(q) ||
      (e.phone || '').toLowerCase().includes(q) ||
      (e.employment_type || '').toLowerCase().includes(q)
    );
  });

  const renderEmployeeForm = (isEdit: boolean) => (
    <form onSubmit={handleSubmitEmployee} className="space-y-5 text-xs">
      {/* 1. Personal Details */}
      <div className="space-y-3">
        <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
          1. Personal Details
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Full Name *</label>
            <input
              type="text"
              required
              placeholder="Enter employee name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Date of Joining *</label>
            <input
              type="date"
              required
              value={form.date_of_joining}
              onChange={(e) => setForm({ ...form, date_of_joining: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Employment Type</label>
            <select
              value={form.employment_type}
              onChange={(e) =>
                setForm({
                  ...form,
                  employment_type: e.target.value === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME',
                })
              }
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] font-semibold outline-none focus:border-[#1A73C7] focus:bg-white"
            >
              <option value="FULL_TIME">Full-Time</option>
              <option value="PART_TIME">Part-Time (Hourly Only)</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Surname</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.surname}
              onChange={(e) => setForm({ ...form, surname: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Date of Birth</label>
            <input
              type="date"
              value={form.dob}
              onChange={(e) => setForm({ ...form, dob: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Phone</label>
            <input
              type="tel"
              placeholder="Optional"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Email</label>
            <input
              type="email"
              placeholder="Optional"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Blood Group</label>
            <select
              value={form.blood_group}
              onChange={(e) => setForm({ ...form, blood_group: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            >
              <option value="">Select</option>
              {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Govt ID No (Aadhaar / PAN)</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.govt_id_no}
              onChange={(e) => setForm({ ...form, govt_id_no: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Residential Address</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* 2. Bank Account Details */}
      <div className="space-y-3 pt-3 border-t border-[#E4E7EB]">
        <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
          2. Bank Account Details
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Bank Name</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.bank_name}
              onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Account No</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.bank_acc_no}
              onChange={(e) => setForm({ ...form, bank_acc_no: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 font-mono text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Account Holder</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.bank_acc_holder}
              onChange={(e) => setForm({ ...form, bank_acc_holder: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">IFSC Code</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.bank_ifsc}
              onChange={(e) => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 font-mono uppercase text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* 3. Emergency Contact */}
      <div className="space-y-3 pt-3 border-t border-[#E4E7EB]">
        <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
          3. Emergency Contact
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Contact Name</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.emergency_name}
              onChange={(e) => setForm({ ...form, emergency_name: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Relationship</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.emergency_relationship}
              onChange={(e) => setForm({ ...form, emergency_relationship: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Contact Phone</label>
            <input
              type="tel"
              placeholder="Optional"
              value={form.emergency_phone}
              onChange={(e) => setForm({ ...form, emergency_phone: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Contact Address</label>
            <input
              type="text"
              placeholder="Optional"
              value={form.emergency_address}
              onChange={(e) => setForm({ ...form, emergency_address: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* 4. Education & Background */}
      <div className="space-y-3 pt-3 border-t border-[#E4E7EB]">
        <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
          4. Education & Background
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Education Details</label>
            <textarea
              rows={2}
              placeholder="Optional"
              value={form.education_details}
              onChange={(e) => setForm({ ...form, education_details: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1 font-semibold">Previous Experience</label>
            <textarea
              rows={2}
              placeholder="Optional"
              value={form.previous_experience}
              onChange={(e) => setForm({ ...form, previous_experience: e.target.value })}
              className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* 5. Face Registration */}
      <div className="space-y-3 pt-3 border-t border-[#E4E7EB]">
        <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
          5. Face Registration (For Kiosk Attendance)
        </span>

        {!cameraOpen && !form.face_image ? (
          <div className="p-4 rounded-2xl border border-dashed border-sky-300 bg-sky-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-slate-600">
              {isEdit && selectedEmp?.has_face_enrolled
                ? 'Face profile is already enrolled. Capture again only if you want to update it.'
                : 'Open camera and use the 3-second guided capture for a clear face photo.'}
            </span>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              className="px-4 py-2 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white font-semibold inline-flex items-center space-x-1.5 cursor-pointer shadow-2xs shrink-0"
            >
              <Camera className="w-4 h-4" />
              <span>{isEdit && selectedEmp?.has_face_enrolled ? 'Re-Capture Face' : 'Open Camera'}</span>
            </button>
          </div>
        ) : cameraOpen ? (
          <div className="p-4 rounded-2xl bg-slate-50 border border-[#E4E7EB] space-y-3">
            <div className="flex justify-between items-center">
              <span className="font-semibold text-slate-700">
                Position face steadily inside the oval, then click Capture Face
              </span>
              <button
                type="button"
                onClick={() => setCameraOpen(false)}
                className="text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <CameraView
              onFaceCaptured={(res: FaceDetectionResult) => {
                setForm((prev) => ({ ...prev, face_image: res.image || '' }));
                setCameraOpen(false);
              }}
              isScanning={true}
              autoCaptureOnReady={false}
            />
          </div>
        ) : (
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <img
                src={form.face_image}
                alt="Captured face"
                className="w-12 h-12 rounded-xl object-cover border border-emerald-300"
              />
              <span className="font-semibold text-emerald-800">Face photo ready to save</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setForm((prev) => ({ ...prev, face_image: '' }));
                setCameraOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-semibold hover:bg-emerald-100 cursor-pointer"
            >
              Retake
            </button>
          </div>
        )}
      </div>

      <div className="pt-2 flex justify-end space-x-2">
        {isEdit && (
          <button
            type="button"
            onClick={() => {
              setSelectedEmp(null);
              setCameraOpen(false);
              setError(null);
              setSuccessMsg(null);
            }}
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
          >
            Back to List
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white font-semibold shadow-2xs cursor-pointer active:scale-95"
        >
          {submitting
            ? isEdit
              ? 'Saving...'
              : 'Registering...'
            : isEdit
            ? 'Save Employee Changes'
            : 'Register Employee'}
        </button>
      </div>
    </form>
  );

  return (
    <div className="space-y-5">
      {/* 5 Clean HR Action Buttons */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => switchAction('add')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex items-center space-x-3 ${
            activeAction === 'add'
              ? 'bg-[#1A73C7] border-[#1A73C7] text-white shadow-sm'
              : 'bg-white border-[#E5E9F0] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              activeAction === 'add' ? 'bg-white/15 text-white' : 'bg-sky-50 text-[#1A73C7]'
            }`}
          >
            <UserPlus className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-bold block leading-tight">Add Employee</span>
            <span className={`text-[10px] block truncate mt-0.5 ${activeAction === 'add' ? 'text-sky-100' : 'text-slate-500'}`}>
              Register & face
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchAction('edit')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex items-center space-x-3 ${
            activeAction === 'edit'
              ? 'bg-[#1A73C7] border-[#1A73C7] text-white shadow-sm'
              : 'bg-white border-[#E5E9F0] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              activeAction === 'edit' ? 'bg-white/15 text-white' : 'bg-indigo-50 text-indigo-600'
            }`}
          >
            <UserCog className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-bold block leading-tight">Edit Employee</span>
            <span className={`text-[10px] block truncate mt-0.5 ${activeAction === 'edit' ? 'text-sky-100' : 'text-slate-500'}`}>
              Update details
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchAction('schedule')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex items-center space-x-3 ${
            activeAction === 'schedule'
              ? 'bg-[#1A73C7] border-[#1A73C7] text-white shadow-sm'
              : 'bg-white border-[#E5E9F0] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              activeAction === 'schedule' ? 'bg-white/15 text-white' : 'bg-amber-50 text-amber-600'
            }`}
          >
            <CalendarClock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-bold block leading-tight">Start Date</span>
            <span className={`text-[10px] block truncate mt-0.5 ${activeAction === 'schedule' ? 'text-sky-100' : 'text-slate-500'}`}>
              {isLive ? 'Live Now' : `Starts ${startDate}`}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchAction('leave')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex items-center space-x-3 ${
            activeAction === 'leave'
              ? 'bg-[#1A73C7] border-[#1A73C7] text-white shadow-sm'
              : 'bg-white border-[#E5E9F0] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              activeAction === 'leave' ? 'bg-white/15 text-white' : 'bg-violet-50 text-violet-600'
            }`}
          >
            <CalendarPlus className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-bold block leading-tight">Create Leave</span>
            <span className={`text-[10px] block truncate mt-0.5 ${activeAction === 'leave' ? 'text-sky-100' : 'text-slate-500'}`}>
              Submit for approval
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => switchAction('test')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer flex items-center space-x-3 ${
            activeAction === 'test'
              ? 'bg-[#1A73C7] border-[#1A73C7] text-white shadow-sm'
              : 'bg-white border-[#E5E9F0] text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              activeAction === 'test' ? 'bg-white/15 text-white' : 'bg-emerald-50 text-emerald-600'
            }`}
          >
            <ScanFace className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-bold block leading-tight">Test Face Scan</span>
            <span className={`text-[10px] block truncate mt-0.5 ${activeAction === 'test' ? 'text-sky-100' : 'text-slate-500'}`}>
              Verify face
            </span>
          </div>
        </button>
      </div>

      {/* Feedback Alerts */}
      {successMsg && (
        <div
          role="status"
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center space-x-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center space-x-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Panel 1: Add New Employee */}
      {activeAction === 'add' && (
        <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="border-b border-[#E5E9F0] pb-3">
            <h2 className="text-sm font-bold text-slate-800">Add New Employee</h2>
            <p className="text-xs text-slate-500">
              Only Full Name and Date of Joining are required. Select Part-Time for hourly-only workers.
            </p>
          </div>
          {renderEmployeeForm(false)}
        </div>
      )}

      {/* Panel 2: Edit Existing Employee */}
      {activeAction === 'edit' && (
        <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="border-b border-[#E5E9F0] pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">
                {selectedEmp ? `Edit Employee: ${selectedEmp.name}` : 'Edit Existing Employee'}
              </h2>
              <p className="text-xs text-slate-500">
                {selectedEmp
                  ? 'Update personal, bank, emergency, education details, or re-capture face.'
                  : 'Select an employee below to update their details or face profile.'}
              </p>
            </div>
            {!selectedEmp && (
              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search by name or phone..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                />
              </div>
            )}
          </div>

          {selectedEmp ? (
            renderEmployeeForm(true)
          ) : loadingEmployees ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading registered employees...</div>
          ) : filteredEmployees.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No active employees found.
            </div>
          ) : (
            <div className="divide-y divide-[#E5E9F0] border border-[#E5E9F0] rounded-2xl overflow-hidden">
              {filteredEmployees.map((emp) => (
                <div
                  key={emp.id}
                  className="p-3.5 flex items-center justify-between gap-3 bg-white hover:bg-slate-50 transition"
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <EmployeeAvatar name={emp.name} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold text-slate-800 truncate">{emp.name}</span>
                        {emp.employment_type === 'PART_TIME' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                            Part-Time
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500 block">
                        Joined: {emp.date_of_joining || '—'} •{' '}
                        {emp.has_face_enrolled ? (
                          <span className="text-emerald-700 font-semibold">Face Enrolled</span>
                        ) : (
                          <span className="text-amber-700 font-semibold">Face Pending</span>
                        )}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectEmployeeForEdit(emp)}
                    className="px-3.5 py-1.5 rounded-xl bg-sky-50 hover:bg-[#1A73C7] text-[#1A73C7] hover:text-white border border-sky-200 text-xs font-semibold transition cursor-pointer shrink-0"
                  >
                    Edit
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Panel 3: Attendance, Punch-In & Payroll Start Date (All Employees or Individual Employee) */}
      {activeAction === 'schedule' && (
        <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-6 shadow-2xs space-y-5">
          <div className="border-b border-[#E5E9F0] pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Attendance, Punch-In & Payroll Start Date</h2>
              <p className="text-xs text-slate-500">
                Allow punch-in, attendance, and payroll to start Today, Tomorrow, or on a Custom Date — for all employees or an individual employee.
              </p>
            </div>
            <div className="flex bg-[#F7F8FA] p-1 rounded-xl border border-[#E5E9F0] text-xs shrink-0">
              <button
                type="button"
                onClick={() => {
                  setScheduleScope('all');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                  scheduleScope === 'all' ? 'bg-[#1A73C7] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                All Employees
              </button>
              <button
                type="button"
                onClick={() => {
                  setScheduleScope('employee');
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                  scheduleScope === 'employee' ? 'bg-[#1A73C7] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                Individual Employee
              </button>
            </div>
          </div>

          {loadingDate ? (
            <div className="py-6 text-center text-xs text-slate-500">Loading schedule...</div>
          ) : (
            <div className="space-y-4">
              {scheduleScope === 'employee' ? (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-600">Select Employee</label>
                  <select
                    value={scheduleEmployeeId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScheduleEmployeeId(val);
                      const found = employeeSchedules.find((s) => String(s.id) === val);
                      if (found) setStartDate(found.effective_start_date);
                    }}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-xs text-slate-800 font-semibold outline-none focus:border-[#1A73C7] focus:bg-white"
                  >
                    <option value="">Choose an employee...</option>
                    {employeeSchedules.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} — {s.is_live ? `Live (${s.effective_start_date})` : `Starts ${s.effective_start_date}`}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div
                  className={`p-4 rounded-2xl border flex items-center justify-between ${
                    isLive
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50/80 border-amber-200 text-amber-900'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block">
                      {isLive ? 'Live Attendance & Payroll Active (All Employees)' : `Scheduled to Start on ${startDate} (All Employees)`}
                    </span>
                    <span className="text-[11px] opacity-80">
                      Current Date: {todayIst} • Global Start Date: {startDate}
                    </span>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                      isLive ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-white'
                    }`}
                  >
                    {isLive ? 'ACTIVE' : 'SCHEDULED'}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={savingDate || (scheduleScope === 'employee' && !scheduleEmployeeId)}
                  onClick={() => handleSaveStartDate(getTodayIst())}
                  className="p-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-emerald-50 hover:border-emerald-300 text-left transition cursor-pointer disabled:opacity-50"
                >
                  <span className="text-xs font-bold text-slate-800 block">Allow Today ({getTodayIst()})</span>
                  <span className="text-[11px] text-slate-500">
                    Start punch-in, attendance & payroll immediately
                  </span>
                </button>

                <button
                  type="button"
                  disabled={savingDate || (scheduleScope === 'employee' && !scheduleEmployeeId)}
                  onClick={() => handleSaveStartDate(getTomorrowIst())}
                  className="p-3.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] hover:bg-amber-50 hover:border-amber-300 text-left transition cursor-pointer disabled:opacity-50"
                >
                  <span className="text-xs font-bold text-slate-800 block">Allow Tomorrow ({getTomorrowIst()})</span>
                  <span className="text-[11px] text-slate-500">
                    Hold punch-in, attendance & payroll until tomorrow
                  </span>
                </button>
              </div>

              <div className="pt-2 border-t border-[#E5E9F0] flex flex-col sm:flex-row sm:items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Or Choose Custom Start Date ({scheduleScope === 'employee' ? 'Selected Employee' : 'All Employees'})
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingDate || !startDate || (scheduleScope === 'employee' && !scheduleEmployeeId)}
                  onClick={() => handleSaveStartDate(startDate)}
                  className="px-5 py-2 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shadow-2xs"
                >
                  {savingDate ? 'Saving...' : 'Save Start Date'}
                </button>
              </div>

              {/* Employee Start Date Schedule Summary */}
              {employeeSchedules.length > 0 && (
                <div className="pt-3 border-t border-[#E5E9F0] space-y-2">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                    Employee Schedule Overview ({employeeSchedules.length})
                  </span>
                  <div className="max-h-52 overflow-y-auto divide-y divide-[#E5E9F0] border border-[#E5E9F0] rounded-xl">
                    {employeeSchedules.map((s) => (
                      <div key={s.id} className="px-3.5 py-2 flex items-center justify-between text-xs bg-white">
                        <div className="flex items-center space-x-2 min-w-0">
                          <span className="font-semibold text-slate-800 truncate">{s.name}</span>
                          {s.attendance_start_date && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-[#0F4C81] text-[10px] font-semibold">
                              Custom
                            </span>
                          )}
                        </div>
                        <div className="flex items-center space-x-2 shrink-0">
                          <span className="font-mono text-[11px] text-slate-600">{s.effective_start_date}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              s.is_live ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {s.is_live ? 'Live' : 'Scheduled'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Panel 4: Create Leave (HR Creates; Admin Approves / Rejects) */}
      {activeAction === 'leave' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
            <div className="border-b border-[#E5E9F0] pb-3">
              <h2 className="text-sm font-bold text-slate-800">Create Leave Request</h2>
              <p className="text-xs text-slate-500">
                Submit employee leave details (including custom leave types and 0.5-day half leaves). Admin will review and approve or reject.
              </p>
            </div>

            <form onSubmit={handleSubmitLeave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Select Employee *</label>
                  <select
                    required
                    value={leaveForm.employee_id}
                    onChange={(e) => setLeaveForm({ ...leaveForm, employee_id: e.target.value })}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  >
                    <option value="">Choose Employee</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-slate-600 font-semibold">Leave Type *</label>
                    <button
                      type="button"
                      onClick={() =>
                        setLeaveForm({
                          ...leaveForm,
                          leave_type_mode: leaveForm.leave_type_mode === 'existing' ? 'custom' : 'existing',
                          leave_type_id: '',
                          custom_leave_type: '',
                        })
                      }
                      className="text-[11px] font-semibold text-[#1A73C7] hover:underline cursor-pointer"
                    >
                      {leaveForm.leave_type_mode === 'existing' ? '+ Enter Custom Type' : 'Select Existing Type'}
                    </button>
                  </div>
                  {leaveForm.leave_type_mode === 'existing' ? (
                    <select
                      required
                      value={leaveForm.leave_type_id}
                      onChange={(e) => setLeaveForm({ ...leaveForm, leave_type_id: e.target.value })}
                      className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                    >
                      <option value="">Choose Leave Type</option>
                      {leaveTypes.map((lt) => (
                        <option key={lt.id} value={lt.id}>
                          {lt.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      placeholder="e.g. Festival Leave / Personal Leave"
                      value={leaveForm.custom_leave_type}
                      onChange={(e) => setLeaveForm({ ...leaveForm, custom_leave_type: e.target.value })}
                      className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">From Date *</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.from_date}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        from_date: e.target.value,
                        to_date: e.target.value > leaveForm.to_date ? e.target.value : leaveForm.to_date,
                      })
                    }
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">To Date *</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.to_date}
                    onChange={(e) => setLeaveForm({ ...leaveForm, to_date: e.target.value })}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-slate-600 font-semibold">Number of Days *</label>
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        onClick={() =>
                          setLeaveForm({
                            ...leaveForm,
                            number_of_days: '0.5',
                            to_date: leaveForm.from_date,
                          })
                        }
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                          String(leaveForm.number_of_days) === '0.5'
                            ? 'bg-[#1A73C7] text-white border-[#1A73C7]'
                            : 'bg-sky-50 text-[#1A73C7] border-sky-200 hover:bg-sky-100'
                        }`}
                      >
                        0.5 Day (Half Day)
                      </button>
                      <button
                        type="button"
                        onClick={() => setLeaveForm({ ...leaveForm, number_of_days: '1' })}
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                          String(leaveForm.number_of_days) === '1'
                            ? 'bg-[#1A73C7] text-white border-[#1A73C7]'
                            : 'bg-slate-50 text-slate-600 border-[#E4E7EB] hover:bg-slate-100'
                        }`}
                      >
                        1 Day
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={leaveForm.number_of_days}
                    onChange={(e) => setLeaveForm({ ...leaveForm, number_of_days: e.target.value })}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 mb-1 font-semibold">Reason *</label>
                <input
                  type="text"
                  required
                  placeholder="Enter leave reason"
                  value={leaveForm.reason}
                  onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                  className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                />
              </div>

              <div className="pt-1 flex justify-end">
                <button
                  type="submit"
                  disabled={submittingLeave}
                  className="px-6 py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white font-semibold shadow-2xs cursor-pointer active:scale-95"
                >
                  {submittingLeave ? 'Submitting...' : 'Submit Leave for Admin Approval'}
                </button>
              </div>
            </form>
          </div>

          {/* Submitted Leave Requests Status */}
          <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Submitted Leave Requests</h3>
            {loadingLeaves ? (
              <p className="text-xs text-slate-400 py-4 text-center">Loading leave requests...</p>
            ) : hrLeaves.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">No leave requests submitted yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F7F8FA] text-slate-500 text-[10px] uppercase border-b border-[#E5E9F0]">
                    <tr>
                      <th className="p-2.5">Employee</th>
                      <th className="p-2.5">Leave Type</th>
                      <th className="p-2.5">Dates</th>
                      <th className="p-2.5">Days</th>
                      <th className="p-2.5">Reason</th>
                      <th className="p-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E9F0]">
                    {hrLeaves.map((l) => (
                      <tr key={l.id}>
                        <td className="p-2.5 font-semibold text-slate-800">{l.employee?.name || '-'}</td>
                        <td className="p-2.5 text-[#1A73C7] font-semibold">{l.leaveType?.name || '-'}</td>
                        <td className="p-2.5 font-mono text-slate-600">{l.from_date} to {l.to_date}</td>
                        <td className="p-2.5 font-semibold">{l.number_of_days}</td>
                        <td className="p-2.5 text-slate-600 max-w-xs truncate">{l.reason}</td>
                        <td className="p-2.5 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              l.status === 'APPROVED'
                                ? 'bg-emerald-100 text-emerald-700'
                                : l.status === 'REJECTED'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {l.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Panel 4: Test Face Recognition (Dry Run) */}
      {activeAction === 'test' && (
        <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-6 shadow-2xs space-y-4">
          <div className="border-b border-[#E5E9F0] pb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Test Face Recognition</h2>
              <p className="text-xs text-slate-500">
                Verify that registered employees are recognized properly before real attendance starts. No attendance is recorded.
              </p>
            </div>
            {testResult && (
              <button
                type="button"
                onClick={() => {
                  setTestResult(null);
                  setTestScanStatus('idle');
                  lastTestRef.current = 0;
                }}
                className="px-3.5 py-1.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white text-xs font-semibold inline-flex items-center space-x-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Test Another</span>
              </button>
            )}
          </div>

          {testResult ? (
            <div
              className={`max-w-md mx-auto p-6 rounded-2xl border text-center space-y-4 ${
                testResult.matched
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-rose-50/70 border-rose-200'
              }`}
            >
              {testResult.matched && testResult.employee ? (
                <>
                  <div className="flex justify-center">
                    <EmployeeAvatar name={testResult.employee.name} size="lg" />
                  </div>
                  <div>
                    <span className="inline-block px-3 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold uppercase tracking-wider mb-1.5">
                      Recognition Verified
                    </span>
                    <h3 className="text-lg font-bold text-slate-900">{testResult.employee.name}</h3>
                    <p className="text-xs text-slate-600 mt-1">
                      Match Confidence: <strong>{Math.round(testResult.similarity || 0)}%</strong>
                      {testResult.employee.employment_type === 'PART_TIME' ? ' • Part-Time' : ' • Full-Time'}
                    </p>
                    <p className="text-[11px] text-emerald-800 mt-2">
                      Test mode only — no attendance punch was saved.
                    </p>
                  </div>
                </>
              ) : (
                <div className="space-y-2">
                  <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
                  <h3 className="text-sm font-bold text-rose-900">Face Not Recognized</h3>
                  <p className="text-xs text-rose-700">{testResult.message}</p>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setTestResult(null);
                  setTestScanStatus('idle');
                  lastTestRef.current = 0;
                }}
                className="w-full py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white text-xs font-semibold cursor-pointer"
              >
                Test Next Employee
              </button>
            </div>
          ) : (
            <div className="max-w-md mx-auto">
              <CameraView
                onFaceCaptured={handleTestFaceCaptured}
                isScanning={!testingFace && testScanStatus === 'idle'}
                autoCaptureOnReady={true}
                scanStatus={testScanStatus}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
