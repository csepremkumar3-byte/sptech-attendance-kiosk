import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, CheckCircle2, AlertCircle, LogOut } from 'lucide-react';
import { CameraView } from '../camera/CameraView';
import { FaceDetectionResult } from '../face-ai/faceEngine';
import { getStoredToken, getStoredUser, removeStoredToken } from '../services/api';

const getTodayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const createInitialForm = () => ({
  name: '',
  surname: '',
  date_of_joining: getTodayIst(),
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

/**
 * Isolated Secondary User (HR) Page:
 * Strictly limited to adding employee personal/bank/emergency/education details
 * and capturing face pictures. Zero other pages, tables, salary, or admin tools exist here.
 */
export const HrPage: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<any | null>(null);
  const [form, setForm] = useState(createInitialForm);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    const storedUser = getStoredUser();
    if (!token || storedUser?.role !== 'hr') {
      navigate('/login');
      return;
    }
    setUser(storedUser);
  }, [navigate]);

  const handleSignOut = () => {
    removeStoredToken();
    navigate('/');
  };

  const handleSubmit = async (e: React.FormEvent) => {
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
      const token = getStoredToken();
      const res = await fetch('/api/hr/employees', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: form.name.trim(),
          surname: form.surname.trim() || undefined,
          date_of_joining: form.date_of_joining,
          dob: form.dob || undefined,
          phone: form.phone.trim() || undefined,
          email: form.email.trim() || undefined,
          govt_id_no: form.govt_id_no.trim() || undefined,
          blood_group: form.blood_group || undefined,
          address: form.address.trim() || undefined,
          bank_name: form.bank_name.trim() || undefined,
          bank_acc_no: form.bank_acc_no.trim() || undefined,
          bank_acc_holder: form.bank_acc_holder.trim() || undefined,
          bank_ifsc: form.bank_ifsc.trim() || undefined,
          emergency_name: form.emergency_name.trim() || undefined,
          emergency_relationship: form.emergency_relationship.trim() || undefined,
          emergency_phone: form.emergency_phone.trim() || undefined,
          emergency_address: form.emergency_address.trim() || undefined,
          education_details: form.education_details.trim() || undefined,
          previous_experience: form.previous_experience.trim() || undefined,
          image: form.face_image || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Unable to register employee.');
      }

      setSuccessMsg(`${data.employee?.name || form.name} registered successfully.`);
      setForm(createInitialForm());
      setCameraOpen(false);
    } catch (err: any) {
      setError(err.message || 'Registration failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-slate-800 flex flex-col">
      <header className="bg-white border-b border-[#E5E9F0] px-4 sm:px-6 py-3 sticky top-0 z-20">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <img src="/icon-192.png" alt="SPTech" className="w-8 h-8 rounded-xl object-cover" />
            <div>
              <span className="font-bold text-sm text-slate-800 block leading-tight">HR Employee Registration</span>
              <span className="text-[11px] text-slate-500">{user?.name || 'HR Officer'}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-[#E5E9F0] text-slate-600 text-xs font-semibold inline-flex items-center space-x-1.5 cursor-pointer transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto p-4 sm:p-6">
        <div className="bg-white border border-[#E5E9F0] rounded-2xl p-5 sm:p-7 shadow-2xs space-y-5">
          <div className="border-b border-[#E5E9F0] pb-3">
            <h1 className="text-base font-bold text-slate-800">Add New Employee</h1>
            <p className="text-xs text-slate-500">
              Only Full Name and Date of Joining are required. Capture the employee face photo steadily below.
            </p>
          </div>

          {successMsg && (
            <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5 text-xs">
            {/* 1. Personal Details */}
            <div className="space-y-3">
              <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
                1. Personal Details
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Full Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="Enter employee name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Date of Joining *</label>
                  <input
                    type="date"
                    required
                    value={form.date_of_joining}
                    onChange={(e) => setForm({ ...form, date_of_joining: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Surname</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.surname}
                    onChange={(e) => setForm({ ...form, surname: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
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
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Phone</label>
                  <input
                    type="tel"
                    placeholder="Optional"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Email</label>
                  <input
                    type="email"
                    placeholder="Optional"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Blood Group</label>
                  <select
                    value={form.blood_group}
                    onChange={(e) => setForm({ ...form, blood_group: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  >
                    <option value="">Select</option>
                    {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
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
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Residential Address</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* 2. Bank Account Details */}
            <div className="space-y-3 pt-3 border-t border-[#E5E9F0]">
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
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Account No</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.bank_acc_no}
                    onChange={(e) => setForm({ ...form, bank_acc_no: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 font-mono text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Account Holder</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.bank_acc_holder}
                    onChange={(e) => setForm({ ...form, bank_acc_holder: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">IFSC Code</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.bank_ifsc}
                    onChange={(e) => setForm({ ...form, bank_ifsc: e.target.value.toUpperCase() })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 font-mono uppercase text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* 3. Emergency Contact */}
            <div className="space-y-3 pt-3 border-t border-[#E5E9F0]">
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
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Relationship</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.emergency_relationship}
                    onChange={(e) => setForm({ ...form, emergency_relationship: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Contact Phone</label>
                  <input
                    type="tel"
                    placeholder="Optional"
                    value={form.emergency_phone}
                    onChange={(e) => setForm({ ...form, emergency_phone: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Contact Address</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    value={form.emergency_address}
                    onChange={(e) => setForm({ ...form, emergency_address: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* 4. Education & Background */}
            <div className="space-y-3 pt-3 border-t border-[#E5E9F0]">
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
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1 font-semibold">Previous Experience</label>
                  <textarea
                    rows={2}
                    placeholder="Optional"
                    value={form.previous_experience}
                    onChange={(e) => setForm({ ...form, previous_experience: e.target.value })}
                    className="w-full bg-slate-50 border border-[#E5E9F0] rounded-xl px-3 py-2 text-slate-800 outline-none focus:border-[#1A73C7] focus:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* 5. Face Registration (Slow 3-second guided capture) */}
            <div className="space-y-3 pt-3 border-t border-[#E5E9F0]">
              <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
                5. Face Registration (For Kiosk Attendance)
              </span>

              {!cameraOpen && !form.face_image ? (
                <div className="p-4 rounded-2xl border border-dashed border-sky-300 bg-sky-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="text-slate-600">Open camera and use the 3-second guided capture for a clear face photo.</span>
                  <button
                    type="button"
                    onClick={() => setCameraOpen(true)}
                    className="px-4 py-2 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white font-semibold inline-flex items-center space-x-1.5 cursor-pointer shadow-2xs"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Open Camera</span>
                  </button>
                </div>
              ) : cameraOpen ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-[#E5E9F0] space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-slate-700">Position face steadily inside the oval, then click Capture Face</span>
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
                    <span className="font-semibold text-emerald-800">Face photo captured cleanly</span>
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

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white font-semibold shadow-2xs cursor-pointer active:scale-95"
              >
                {submitting ? 'Registering...' : 'Register Employee'}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
};
