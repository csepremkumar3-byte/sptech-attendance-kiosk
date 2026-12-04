import React, { useState, useEffect, useRef, useCallback } from 'react';
import confetti from 'canvas-confetti';
import { CheckCircle2, Clock, AlertCircle, UserCheck, Camera, LogOut, Lock, User } from 'lucide-react';
import { CameraView } from '../camera/CameraView';
import { FaceDetectionResult } from '../face-ai/faceEngine';
import { apiRequest } from '../services/api';
import { syncOfflinePunchesWithServer, getPendingOfflinePunches } from '../pwa/offlineDb';

const CONFIRMATION_DISPLAY_SECONDS = 5;
const NEXT_PERSON_SETTLE_MS = 1400;

const getTodayIst = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const createInitialHrForm = () => ({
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

export const KioskPage: React.FC = () => {
  const [currentTime, setCurrentTime] = useState(new Date());
  const [kiosks, setKiosks] = useState<any[]>([]);
  const [selectedKioskId, setSelectedKioskId] = useState<number | null>(null);

  // Kiosk Operating Mode: Face Scan OR HR Registration (No worker manual attendance on Kiosk)
  const [activeMode, setActiveMode] = useState<'face' | 'hr'>('face');

  // HR Login & Registration State (Strictly isolated in memory, zero Job/Payroll access)
  const [hrToken, setHrToken] = useState<string | null>(null);
  const [hrUser, setHrUser] = useState<{ name: string; username: string } | null>(null);
  const [hrUsername, setHrUsername] = useState('');
  const [hrPassword, setHrPassword] = useState('');
  const [hrLoginLoading, setHrLoginLoading] = useState(false);
  const [hrLoginError, setHrLoginError] = useState<string | null>(null);

  const [hrForm, setHrForm] = useState(createInitialHrForm);
  const [hrCameraOpen, setHrCameraOpen] = useState(false);
  const [hrSubmitLoading, setHrSubmitLoading] = useState(false);
  const [hrSubmitError, setHrSubmitError] = useState<string | null>(null);
  const [hrSubmitSuccess, setHrSubmitSuccess] = useState<string | null>(null);

  // Face scanning & post-punch spacing state
  const [isAnalyzingFace, setIsAnalyzingFace] = useState(false);
  const [isSettlingForNext, setIsSettlingForNext] = useState(false);
  const [faceError, setFaceError] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<'idle' | 'scanning' | 'success' | 'cooldown' | 'failure'>('idle');
  const [matchedWorkerName, setMatchedWorkerName] = useState<string | null>(null);
  const [resetCountdown, setResetCountdown] = useState(CONFIRMATION_DISPLAY_SECONDS);

  const lastScanTimeRef = useRef<number>(0);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // PWA Install State
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  // Attendance Result Card
  const [punchResult, setPunchResult] = useState<any | null>(null);

  // Offline Sync State
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  const clearTimers = useCallback(() => {
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (resetTimeoutRef.current) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
    if (settleTimeoutRef.current) {
      clearTimeout(settleTimeoutRef.current);
      settleTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  // Live Clock
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Online / Offline listeners
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      const res = await syncOfflinePunchesWithServer();
      if (res.syncedCount > 0) {
        updatePendingCount();
      }
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    updatePendingCount();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const updatePendingCount = async () => {
    try {
      const pending = await getPendingOfflinePunches();
      setPendingSyncCount(pending.length);
    } catch (e) {
      console.error(e);
    }
  };

  // Load Kiosks
  useEffect(() => {
    async function loadKiosks() {
      try {
        const res = await apiRequest('/kiosks');
        if (res.success && res.kiosks.length > 0) {
          setKiosks(res.kiosks);
          const activeKiosk = res.kiosks.find((k: any) => k.is_active) || res.kiosks[0];
          setSelectedKioskId(activeKiosk.id);
        }
      } catch (err) {
        console.warn(err);
      }
    }
    loadKiosks();
  }, []);

  // Listen for PWA Install Prompt
  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPWA = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredInstallPrompt(null);
      }
    } else {
      setShowInstallHelp(true);
    }
  };

  const resetForNextPerson = useCallback((immediate = false) => {
    clearTimers();
    setPunchResult(null);
    setMatchedWorkerName(null);
    setFaceError(null);
    setScanStatus('idle');

    if (immediate) {
      setIsSettlingForNext(false);
      lastScanTimeRef.current = Date.now() - 1000;
      return;
    }

    setIsSettlingForNext(true);
    settleTimeoutRef.current = setTimeout(() => {
      setIsSettlingForNext(false);
    }, NEXT_PERSON_SETTLE_MS);
  }, [clearTimers]);

  const startConfirmationTimer = useCallback((seconds = CONFIRMATION_DISPLAY_SECONDS) => {
    clearTimers();
    let remaining = seconds;
    setResetCountdown(remaining);

    countdownIntervalRef.current = setInterval(() => {
      remaining -= 1;
      setResetCountdown(Math.max(0, remaining));
      if (remaining <= 0 && countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
      }
    }, 1000);

    resetTimeoutRef.current = setTimeout(() => {
      resetForNextPerson(false);
    }, seconds * 1000);
  }, [clearTimers, resetForNextPerson]);

  // Face Attendance Scan
  const handleFaceCaptured = useCallback(async (faceResult: FaceDetectionResult) => {
    const now = Date.now();
    if (now - lastScanTimeRef.current < 2000 || isAnalyzingFace || punchResult || isSettlingForNext) return;
    lastScanTimeRef.current = now;

    if (!faceResult.image) return;

    setIsAnalyzingFace(true);
    setFaceError(null);
    setScanStatus('scanning');

    try {
      if (isOnline) {
        const res = await apiRequest('/face/identify-punch', {
          method: 'POST',
          body: JSON.stringify({
            image: faceResult.image,
            livenessScore: faceResult.livenessScore,
            kiosk_id: selectedKioskId,
          }),
        });

        if (res.success && res.matched) {
          const empName = res.employee?.name || res.employee?.employee_code || 'Employee';
          setMatchedWorkerName(empName);

          if (res.alreadyPunched) {
            setScanStatus('cooldown');
          } else {
            setScanStatus('success');
            confetti({
              particleCount: 40,
              spread: 50,
              origin: { y: 0.6 },
              colors: ['#2FA84F', '#1A73C7', '#0F4C81']
            });
          }

          setPunchResult({
            employee: res.employee,
            punchName: res.punchName || 'Attendance Recorded',
            direction: res.direction || null,
            punchCount: res.punchCount || null,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            daily_status: res.attendance?.daily_status || 'PRESENT',
            hours_worked: res.attendance?.hours_worked ?? res.summary?.hours_worked,
            ot_hours: res.attendance?.ot_hours ?? res.summary?.ot_hours,
            required_hours: res.summary?.required_hours ?? 8,
            alreadyPunched: Boolean(res.alreadyPunched),
            message: res.message,
            lastPunchTime: res.lastPunchTime,
            remainingSeconds: res.remainingSeconds,
          });

          startConfirmationTimer(CONFIRMATION_DISPLAY_SECONDS);
        } else {
          setScanStatus('failure');
          setFaceError(res.message || 'Face not recognized. Please try again.');
          resetTimeoutRef.current = setTimeout(() => {
            setScanStatus('idle');
            setFaceError(null);
          }, 3000);
        }
      } else {
        setFaceError('No internet connection. Please check network connectivity.');
        setScanStatus('idle');
      }
    } catch (err: any) {
      setScanStatus('failure');
      setFaceError(err.message || 'Unable to verify face. Please try again.');
      resetTimeoutRef.current = setTimeout(() => {
        setScanStatus('idle');
        setFaceError(null);
      }, 3000);
    } finally {
      setIsAnalyzingFace(false);
    }
  }, [isAnalyzingFace, punchResult, isSettlingForNext, isOnline, selectedKioskId, startConfirmationTimer]);

  // HR Officer Sign In (Single HR Account for Employee Registration Only)
  const handleHrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hrUsername.trim() || !hrPassword.trim()) {
      setHrLoginError('Please enter HR username and password.');
      return;
    }
    setHrLoginLoading(true);
    setHrLoginError(null);
    try {
      const res = await apiRequest('/auth/hr/login', {
        method: 'POST',
        body: JSON.stringify({ username: hrUsername.trim(), password: hrPassword }),
      });
      if (res.success && res.token) {
        setHrToken(res.token);
        setHrUser(res.user);
        setHrUsername('');
        setHrPassword('');
        setHrSubmitSuccess(null);
        setHrSubmitError(null);
      } else {
        setHrLoginError('Invalid HR credentials.');
      }
    } catch (err: any) {
      setHrLoginError(err.message || 'Sign in failed. Please check credentials.');
    } finally {
      setHrLoginLoading(false);
    }
  };

  const handleHrSignOut = () => {
    setHrToken(null);
    setHrUser(null);
    setHrCameraOpen(false);
    setHrForm(createInitialHrForm());
    setHrSubmitError(null);
    setHrSubmitSuccess(null);
    setActiveMode('face');
  };

  // HR Employee Onboarding Submit (Only Name & Date of Joining validated; ZERO Job/Payroll fields)
  const handleHrRegisterEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hrForm.name.trim()) {
      setHrSubmitError('Employee Name is required.');
      return;
    }
    if (!hrForm.date_of_joining.trim()) {
      setHrSubmitError('Date of Joining is required.');
      return;
    }

    setHrSubmitLoading(true);
    setHrSubmitError(null);
    setHrSubmitSuccess(null);

    try {
      const res = await fetch('/api/hr/employees', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hrToken}`,
        },
        body: JSON.stringify({
          name: hrForm.name.trim(),
          surname: hrForm.surname.trim() || undefined,
          date_of_joining: hrForm.date_of_joining,
          dob: hrForm.dob || undefined,
          phone: hrForm.phone.trim() || undefined,
          email: hrForm.email.trim() || undefined,
          govt_id_no: hrForm.govt_id_no.trim() || undefined,
          blood_group: hrForm.blood_group || undefined,
          address: hrForm.address.trim() || undefined,
          bank_name: hrForm.bank_name.trim() || undefined,
          bank_acc_no: hrForm.bank_acc_no.trim() || undefined,
          bank_acc_holder: hrForm.bank_acc_holder.trim() || undefined,
          bank_ifsc: hrForm.bank_ifsc.trim() || undefined,
          emergency_name: hrForm.emergency_name.trim() || undefined,
          emergency_relationship: hrForm.emergency_relationship.trim() || undefined,
          emergency_phone: hrForm.emergency_phone.trim() || undefined,
          emergency_address: hrForm.emergency_address.trim() || undefined,
          education_details: hrForm.education_details.trim() || undefined,
          previous_experience: hrForm.previous_experience.trim() || undefined,
          image: hrForm.face_image || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Registration failed');
      }

      setHrSubmitSuccess(`${data.employee?.name || hrForm.name} registered successfully.`);
      setHrForm(createInitialHrForm());
      setHrCameraOpen(false);
    } catch (err: any) {
      setHrSubmitError(err.message || 'Unable to save registration.');
    } finally {
      setHrSubmitLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#1A1D23] flex flex-col justify-between selection:bg-[#1A73C7] selection:text-white">
      {/* Clean Minimal Header */}
      <header className="bg-white border-b border-[#E4E7EB] px-4 sm:px-6 py-3 shadow-2xs sticky top-0 z-30">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <img
              src="/icon-192.png"
              alt="SPTech"
              className="w-9 h-9 rounded-xl shadow-xs object-cover"
            />
            <span className="font-bold text-sm text-[#1A1D23] tracking-tight">SPTech Kiosk</span>
          </div>

          <div className="flex items-center space-x-2 text-xs">
            <div className="hidden sm:flex items-center space-x-2 text-slate-600 bg-[#F7F8FA] px-3 py-1.5 rounded-xl border border-[#E4E7EB]">
              <span>{currentTime.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
              <span className="text-slate-300">•</span>
              <span className="font-semibold text-[#0F4C81] font-mono">
                {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>

            <div
              className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border ${
                isOnline ? 'bg-emerald-50 border-emerald-200 text-[#2FA84F]' : 'bg-amber-50 border-amber-200 text-amber-700'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-[#2FA84F]' : 'bg-amber-500'}`} />
              <span className="font-semibold text-[11px]">{isOnline ? 'Online' : 'Offline'}</span>
              {pendingSyncCount > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-200 text-amber-800 font-bold text-[10px]">
                  {pendingSyncCount}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleInstallPWA}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white text-xs font-semibold transition cursor-pointer shadow-xs active:scale-95"
              title="Install Kiosk App"
            >
              Install App
            </button>
          </div>
        </div>
      </header>

      {/* Main Viewport */}
      <main className="flex-1 w-full max-w-3xl mx-auto p-4 sm:p-6 flex flex-col justify-center">
        {/* Post-Punch Confirmation Card */}
        {punchResult ? (
          <div
            role="status"
            aria-live="polite"
            className="w-full max-w-md mx-auto bg-white border border-[#E4E7EB] rounded-3xl p-6 sm:p-7 shadow-md text-center space-y-5 animate-in fade-in zoom-in-95 duration-200"
          >
            <div className="flex flex-col items-center space-y-3">
              {punchResult.employee?.profile_photo ? (
                <div className="relative">
                  <img
                    src={punchResult.employee.profile_photo}
                    alt={punchResult.employee.name}
                    className={`w-20 h-20 rounded-2xl object-cover border-2 shadow-sm ${
                      punchResult.alreadyPunched ? 'border-amber-400' : 'border-[#2FA84F]'
                    }`}
                  />
                  <span
                    className={`absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full text-white flex items-center justify-center shadow-xs ${
                      punchResult.alreadyPunched ? 'bg-amber-500' : 'bg-[#2FA84F]'
                    }`}
                  >
                    {punchResult.alreadyPunched ? <Clock className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                  </span>
                </div>
              ) : (
                <div
                  className={`w-16 h-16 rounded-full text-white flex items-center justify-center shadow-md ${
                    punchResult.alreadyPunched ? 'bg-amber-500' : 'bg-[#2FA84F]'
                  }`}
                >
                  {punchResult.alreadyPunched ? <Clock className="w-8 h-8" /> : <UserCheck className="w-8 h-8" />}
                </div>
              )}

              <div className="space-y-1">
                <span
                  className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                    punchResult.alreadyPunched
                      ? 'bg-amber-100 text-amber-800'
                      : punchResult.direction === 'OUT'
                      ? 'bg-sky-100 text-[#0F4C81]'
                      : 'bg-emerald-100 text-[#2FA84F]'
                  }`}
                >
                  {punchResult.alreadyPunched ? 'Already Punched' : `${punchResult.punchName} Confirmed`}
                </span>
                <h2 className="text-xl font-bold text-[#1A1D23]">
                  {punchResult.employee?.name || punchResult.employee?.employee_code}
                </h2>
                <p className="text-xs text-slate-500 font-mono">
                  {punchResult.employee?.employee_code}
                  {punchResult.employee?.department ? ` • ${punchResult.employee.department}` : ''}
                </p>
              </div>
            </div>

            {punchResult.alreadyPunched ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
                <p className="font-bold text-sm">Your attendance is already recorded.</p>
                <p className="leading-relaxed text-amber-800">{punchResult.message}</p>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-[#E4E7EB] text-left space-y-2.5 text-xs">
                <div className="flex justify-between items-center pb-2 border-b border-[#E4E7EB]">
                  <span className="text-slate-500 font-medium">Entry Type</span>
                  <span className="font-bold text-[#0F4C81] text-sm">{punchResult.punchName}</span>
                </div>

                <div className="flex justify-between items-center">
                  <span className="text-slate-500 font-medium">Time</span>
                  <span className="font-semibold text-[#1A1D23] font-mono">{punchResult.time}</span>
                </div>

                <div className="flex justify-between items-center">
                  <span className="text-slate-500 font-medium">Status</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                      punchResult.daily_status === 'LATE'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-[#2FA84F]'
                    }`}
                  >
                    {punchResult.daily_status}
                  </span>
                </div>

                {typeof punchResult.hours_worked === 'number' && punchResult.hours_worked > 0 && (
                  <div className="flex justify-between items-center pt-2 border-t border-[#E4E7EB]">
                    <span className="text-slate-500 font-medium">Worked Today</span>
                    <span className="font-bold text-[#0F4C81] font-mono">
                      {punchResult.hours_worked} / {punchResult.required_hours || 8} hrs
                      {punchResult.ot_hours > 0 ? ` (+${punchResult.ot_hours}h OT)` : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 pt-1">
              <div className="flex justify-between text-[11px] text-slate-500 font-medium">
                <span>Next person ready in</span>
                <span className="font-mono font-bold text-[#1A73C7]">{resetCountdown}s</span>
              </div>
              <div className="w-full bg-[#E4E7EB] rounded-full h-1.5 overflow-hidden">
                <div
                  className={`h-full transition-all duration-1000 ease-linear rounded-full ${
                    punchResult.alreadyPunched ? 'bg-amber-500' : 'bg-[#2FA84F]'
                  }`}
                  style={{ width: `${(resetCountdown / CONFIRMATION_DISPLAY_SECONDS) * 100}%` }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => resetForNextPerson(true)}
              className="w-full py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white text-xs font-semibold transition cursor-pointer shadow-xs active:scale-95"
            >
              Ready for Next Person
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Clean Mode Tabs: Face Scan | HR Register */}
            <div className="max-w-md mx-auto w-full flex bg-[#F1F3F5] p-1 rounded-2xl border border-[#E4E7EB]">
              <button
                type="button"
                onClick={() => {
                  setActiveMode('face');
                  setHrLoginError(null);
                  setHrCameraOpen(false);
                }}
                className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  activeMode === 'face'
                    ? 'bg-white text-[#1A73C7] shadow-xs'
                    : 'text-slate-600 hover:text-[#1A1D23]'
                }`}
              >
                Face Scan
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveMode('hr');
                  setFaceError(null);
                }}
                className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  activeMode === 'hr'
                    ? 'bg-white text-[#1A73C7] shadow-xs'
                    : 'text-slate-600 hover:text-[#1A1D23]'
                }`}
              >
                HR Register
              </button>
            </div>

            {/* Mode 1: Clean Face Scanner */}
            {activeMode === 'face' && (
              <div className="max-w-md mx-auto w-full bg-white border border-[#E4E7EB] rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
                {kiosks.length > 1 && (
                  <div className="flex justify-end">
                    <select
                      aria-label="Select Kiosk Terminal"
                      value={selectedKioskId || ''}
                      onChange={(e) => setSelectedKioskId(Number(e.target.value))}
                      className="text-[11px] bg-[#F7F8FA] border border-[#E4E7EB] rounded-lg px-2.5 py-1 text-slate-700 font-semibold focus:outline-none cursor-pointer"
                    >
                      {kiosks.map((k) => (
                        <option key={k.id} value={k.id}>{k.device_name}</option>
                      ))}
                    </select>
                  </div>
                )}

                <CameraView
                  onFaceCaptured={handleFaceCaptured}
                  isScanning={!isAnalyzingFace && !isSettlingForNext && scanStatus === 'idle'}
                  autoCaptureOnReady={true}
                  scanStatus={scanStatus}
                  matchedEmployeeName={matchedWorkerName}
                  errorMessage={faceError}
                />

                {faceError && (
                  <div
                    role="alert"
                    className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center space-x-2"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{faceError}</span>
                  </div>
                )}
              </div>
            )}

            {/* Mode 2: HR Officer Login & Employee Registration (Strictly NO Job & Payroll Fields) */}
            {activeMode === 'hr' && (
              !hrToken ? (
                <div className="max-w-md mx-auto w-full bg-white border border-[#E4E7EB] rounded-3xl p-6 shadow-sm space-y-4">
                  <div className="border-b border-[#E4E7EB] pb-3 text-left">
                    <h2 className="text-sm font-bold text-[#1A1D23]">HR Registration Access</h2>
                    <p className="text-xs text-slate-500">
                      Sign in with HR credentials to register new employees.
                    </p>
                  </div>

                  {hrLoginError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center space-x-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{hrLoginError}</span>
                    </div>
                  )}

                  <form onSubmit={handleHrLogin} className="space-y-3.5 text-xs">
                    <div>
                      <label htmlFor="hr-username" className="block text-slate-600 mb-1 font-semibold">
                        Username
                      </label>
                      <div className="relative">
                        <input
                          id="hr-username"
                          type="text"
                          autoComplete="username"
                          required
                          placeholder="Enter HR username"
                          value={hrUsername}
                          onChange={(e) => setHrUsername(e.target.value)}
                          className="w-full bg-[#F7F8FA] border border-[#E4E7EB] focus:border-[#1A73C7] focus:bg-white rounded-xl pl-3.5 pr-9 py-2.5 text-[#1A1D23] font-medium outline-none transition"
                        />
                        <User className="w-4 h-4 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="hr-password" className="block text-slate-600 mb-1 font-semibold">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="hr-password"
                          type="password"
                          autoComplete="current-password"
                          required
                          placeholder="Enter HR password"
                          value={hrPassword}
                          onChange={(e) => setHrPassword(e.target.value)}
                          className="w-full bg-[#F7F8FA] border border-[#E4E7EB] focus:border-[#1A73C7] focus:bg-white rounded-xl pl-3.5 pr-9 py-2.5 text-[#1A1D23] font-medium outline-none transition"
                        />
                        <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={hrLoginLoading || !hrUsername.trim() || !hrPassword.trim()}
                      className="w-full py-3 bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-40 text-white font-semibold text-xs rounded-xl transition flex items-center justify-center cursor-pointer shadow-xs active:scale-95"
                    >
                      {hrLoginLoading ? (
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" />
                      ) : (
                        <span>Sign In</span>
                      )}
                    </button>
                  </form>
                </div>
              ) : (
                <div className="w-full bg-white border border-[#E4E7EB] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
                  <div className="flex items-center justify-between border-b border-[#E4E7EB] pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-[#1A1D23]">Employee Registration</h2>
                      <p className="text-[11px] text-slate-500">
                        Signed in as {hrUser?.name || 'HR Officer'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleHrSignOut}
                      className="px-3 py-1.5 rounded-xl bg-[#F7F8FA] hover:bg-slate-200 border border-[#E4E7EB] text-slate-700 text-xs font-semibold inline-flex items-center space-x-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>

                  {hrSubmitSuccess && (
                    <div
                      role="status"
                      className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center space-x-2"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#2FA84F] shrink-0" />
                      <span>{hrSubmitSuccess}</span>
                    </div>
                  )}

                  {hrSubmitError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center space-x-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{hrSubmitError}</span>
                    </div>
                  )}

                  <form onSubmit={handleHrRegisterEmployee} className="space-y-5 text-xs">
                    {/* 1. Personal Details (ONLY Name and Date of Joining validated) */}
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
                            value={hrForm.name}
                            onChange={(e) => setHrForm({ ...hrForm, name: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Date of Joining *</label>
                          <input
                            type="date"
                            required
                            value={hrForm.date_of_joining}
                            onChange={(e) => setHrForm({ ...hrForm, date_of_joining: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Surname</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.surname}
                            onChange={(e) => setHrForm({ ...hrForm, surname: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Date of Birth</label>
                          <input
                            type="date"
                            value={hrForm.dob}
                            onChange={(e) => setHrForm({ ...hrForm, dob: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Phone</label>
                          <input
                            type="tel"
                            placeholder="Optional"
                            value={hrForm.phone}
                            onChange={(e) => setHrForm({ ...hrForm, phone: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Email</label>
                          <input
                            type="email"
                            placeholder="Optional"
                            value={hrForm.email}
                            onChange={(e) => setHrForm({ ...hrForm, email: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Blood Group</label>
                          <select
                            value={hrForm.blood_group}
                            onChange={(e) => setHrForm({ ...hrForm, blood_group: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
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
                            value={hrForm.govt_id_no}
                            onChange={(e) => setHrForm({ ...hrForm, govt_id_no: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Residential Address</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.address}
                            onChange={(e) => setHrForm({ ...hrForm, address: e.target.value })}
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
                            value={hrForm.bank_name}
                            onChange={(e) => setHrForm({ ...hrForm, bank_name: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Account No</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.bank_acc_no}
                            onChange={(e) => setHrForm({ ...hrForm, bank_acc_no: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 font-mono text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Account Holder</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.bank_acc_holder}
                            onChange={(e) => setHrForm({ ...hrForm, bank_acc_holder: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">IFSC Code</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.bank_ifsc}
                            onChange={(e) => setHrForm({ ...hrForm, bank_ifsc: e.target.value.toUpperCase() })}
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
                            value={hrForm.emergency_name}
                            onChange={(e) => setHrForm({ ...hrForm, emergency_name: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Relationship</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.emergency_relationship}
                            onChange={(e) => setHrForm({ ...hrForm, emergency_relationship: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Contact Phone</label>
                          <input
                            type="tel"
                            placeholder="Optional"
                            value={hrForm.emergency_phone}
                            onChange={(e) => setHrForm({ ...hrForm, emergency_phone: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Contact Address</label>
                          <input
                            type="text"
                            placeholder="Optional"
                            value={hrForm.emergency_address}
                            onChange={(e) => setHrForm({ ...hrForm, emergency_address: e.target.value })}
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
                            value={hrForm.education_details}
                            onChange={(e) => setHrForm({ ...hrForm, education_details: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1 font-semibold">Previous Experience</label>
                          <textarea
                            rows={2}
                            placeholder="Optional"
                            value={hrForm.previous_experience}
                            onChange={(e) => setHrForm({ ...hrForm, previous_experience: e.target.value })}
                            className="w-full bg-[#F7F8FA] border border-[#E4E7EB] rounded-xl px-3 py-2 text-[#1A1D23] outline-none focus:border-[#1A73C7] focus:bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 5. Face Registration (Required for Kiosk Attendance) */}
                    <div className="space-y-3 pt-3 border-t border-[#E4E7EB]">
                      <span className="text-[11px] font-bold text-[#1A73C7] uppercase tracking-wider block">
                        5. Face Registration (For Kiosk Attendance)
                      </span>

                      {!hrCameraOpen && !hrForm.face_image ? (
                        <div className="p-4 rounded-2xl border border-dashed border-[#1A73C7]/40 bg-sky-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <span className="text-slate-600">Capture employee face photo for kiosk attendance.</span>
                          <button
                            type="button"
                            onClick={() => setHrCameraOpen(true)}
                            className="px-4 py-2 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white font-semibold inline-flex items-center space-x-1.5 cursor-pointer shadow-xs"
                          >
                            <Camera className="w-4 h-4" />
                            <span>Capture Face</span>
                          </button>
                        </div>
                      ) : hrCameraOpen ? (
                        <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-[#E4E7EB] space-y-3">
                          <div className="flex justify-between items-center">
                            <span className="font-semibold text-slate-700">Position face inside oval</span>
                            <button
                              type="button"
                              onClick={() => setHrCameraOpen(false)}
                              className="text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                          <CameraView
                            onFaceCaptured={(res: FaceDetectionResult) => {
                              setHrForm((prev) => ({ ...prev, face_image: res.image || '' }));
                              setHrCameraOpen(false);
                            }}
                            isScanning={true}
                            autoCaptureOnReady={false}
                          />
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                          <div className="flex items-center space-x-3">
                            <img
                              src={hrForm.face_image}
                              alt="Captured face"
                              className="w-12 h-12 rounded-xl object-cover border border-emerald-300"
                            />
                            <span className="font-semibold text-emerald-800">Face photo captured</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setHrForm((prev) => ({ ...prev, face_image: '' }));
                              setHrCameraOpen(true);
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
                        disabled={hrSubmitLoading}
                        className="px-6 py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white font-semibold shadow-xs cursor-pointer active:scale-95"
                      >
                        {hrSubmitLoading ? 'Registering...' : 'Register Employee'}
                      </button>
                    </div>
                  </form>
                </div>
              )
            )}
          </div>
        )}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="bg-white border-t border-[#E4E7EB] px-4 py-2.5 text-center text-[11px] text-slate-400">
        SPTech Attendance Terminal
      </footer>

      {/* PWA Install Instructions Modal */}
      {showInstallHelp && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-[#E4E7EB] shadow-2xl max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <img
                  src="/icon-192.png"
                  alt="SPTech Kiosk"
                  className="w-10 h-10 rounded-xl shadow-xs object-cover"
                />
                <div>
                  <h3 className="text-sm font-bold text-[#1A1D23]">Install App</h3>
                  <p className="text-[11px] text-slate-500">Add to your device home screen</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallHelp(false)}
                className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-[#F7F8FA] font-bold text-sm flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-600">
              <div className="p-3 rounded-2xl bg-[#F7F8FA] border border-[#E4E7EB] space-y-1">
                <span className="font-bold text-[#0F4C81] block">Android (Chrome / Edge)</span>
                <p className="text-[11px] leading-relaxed">
                  Open browser menu (⋮) and select <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                </p>
              </div>
              <div className="p-3 rounded-2xl bg-[#F7F8FA] border border-[#E4E7EB] space-y-1">
                <span className="font-bold text-[#0F4C81] block">iPhone & iPad (Safari)</span>
                <p className="text-[11px] leading-relaxed">
                  Tap <strong>Share</strong> and select <strong>Add to Home Screen</strong>.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowInstallHelp(false)}
              className="w-full py-2.5 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white font-semibold text-xs transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
