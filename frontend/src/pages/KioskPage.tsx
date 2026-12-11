import React, { useState, useEffect, useRef, useCallback } from 'react';
import confetti from 'canvas-confetti';
import { CheckCircle2, Clock, AlertCircle, LogOut, Lock, User, CalendarClock } from 'lucide-react';
import { CameraView } from '../camera/CameraView';
import { EmployeeAvatar } from '../components/EmployeeAvatar';
import { HrWorkspace } from '../components/HrWorkspace';
import { FaceDetectionResult } from '../face-ai/faceEngine';
import { apiRequest } from '../services/api';
import { syncOfflinePunchesWithServer, getPendingOfflinePunches } from '../pwa/offlineDb';

const CONFIRMATION_DISPLAY_SECONDS = 5;
const NEXT_PERSON_SETTLE_MS = 1400;

export const KioskPage: React.FC = () => {
  const [currentTime, setCurrentTime] = useState(new Date());
  const [kiosks, setKiosks] = useState<any[]>([]);
  const [selectedKioskId, setSelectedKioskId] = useState<number | null>(null);

  // Attendance Go-Live Schedule status
  const [attendanceSchedule, setAttendanceSchedule] = useState<{
    attendance_start_date: string;
    is_live: boolean;
    any_employee_live?: boolean;
  } | null>(null);

  // Kiosk Operating Mode: Face Scan OR HR Portal (No worker manual attendance on Kiosk)
  const [activeMode, setActiveMode] = useState<'face' | 'hr'>('face');

  // HR Login State (Strictly isolated in memory, zero Job/Payroll access)
  const [hrToken, setHrToken] = useState<string | null>(null);
  const [hrUser, setHrUser] = useState<{ name: string; username: string } | null>(null);
  const [hrUsername, setHrUsername] = useState('');
  const [hrPassword, setHrPassword] = useState('');
  const [hrLoginLoading, setHrLoginLoading] = useState(false);
  const [hrLoginError, setHrLoginError] = useState<string | null>(null);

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

  // Load Kiosks & Attendance Go-Live Date
  useEffect(() => {
    async function loadInitialConfig() {
      try {
        const [kioskRes, scheduleRes] = await Promise.allSettled([
          apiRequest('/kiosks'),
          fetch('/api/settings/attendance-start-date').then((r) => r.json()),
        ]);

        if (kioskRes.status === 'fulfilled' && kioskRes.value.success && kioskRes.value.kiosks.length > 0) {
          setKiosks(kioskRes.value.kiosks);
          const activeKiosk = kioskRes.value.kiosks.find((k: any) => k.is_active) || kioskRes.value.kiosks[0];
          setSelectedKioskId(activeKiosk.id);
        }

        if (scheduleRes.status === 'fulfilled' && scheduleRes.value?.success) {
          setAttendanceSchedule({
            attendance_start_date: scheduleRes.value.attendance_start_date,
            is_live: Boolean(scheduleRes.value.is_live),
            any_employee_live:
              scheduleRes.value.any_employee_live !== undefined
                ? Boolean(scheduleRes.value.any_employee_live)
                : Boolean(scheduleRes.value.is_live),
          });
        }
      } catch (err) {
        console.warn(err);
      }
    }
    loadInitialConfig();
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

  const resetForNextPerson = useCallback(
    (immediate = false) => {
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
    },
    [clearTimers]
  );

  const startConfirmationTimer = useCallback(
    (seconds = CONFIRMATION_DISPLAY_SECONDS) => {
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
    },
    [clearTimers, resetForNextPerson]
  );

  // Face Attendance Scan
  const handleFaceCaptured = useCallback(
    async (faceResult: FaceDetectionResult) => {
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
                colors: ['#2FA84F', '#1A73C7', '#0F4C81'],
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
    },
    [isAnalyzingFace, punchResult, isSettlingForNext, isOnline, selectedKioskId, startConfirmationTimer]
  );

  // HR Officer Sign In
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
    setActiveMode('face');
  };

  const isBeforeGoLive =
    attendanceSchedule && !attendanceSchedule.is_live && !attendanceSchedule.any_employee_live;

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#1A1D23] flex flex-col justify-between selection:bg-[#1A73C7] selection:text-white">
      {/* Clean Minimal Header */}
      <header className="bg-white border-b border-[#E4E7EB] px-4 sm:px-6 py-3 shadow-2xs sticky top-0 z-30">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <img src="/icon-192.png" alt="SPTech" className="w-9 h-9 rounded-xl shadow-xs object-cover" />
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
      <main className="flex-1 w-full max-w-4xl mx-auto p-4 sm:p-6 flex flex-col justify-center">
        {/* Post-Punch Confirmation Card */}
        {punchResult ? (
          <div
            role="status"
            aria-live="polite"
            className="w-full max-w-md mx-auto bg-white border border-[#E4E7EB] rounded-3xl p-6 sm:p-7 shadow-md text-center space-y-5 animate-in fade-in zoom-in-95 duration-200"
          >
            <div className="flex flex-col items-center space-y-3">
              <div className="relative">
                <EmployeeAvatar name={punchResult.employee?.name} size="lg" />
                <span
                  className={`absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full text-white flex items-center justify-center shadow-xs ${
                    punchResult.alreadyPunched ? 'bg-amber-500' : 'bg-[#2FA84F]'
                  }`}
                >
                  {punchResult.alreadyPunched ? <Clock className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                </span>
              </div>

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
              <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 text-amber-900 text-xs">
                <p className="font-semibold text-sm">{punchResult.message || 'Attendance already recorded.'}</p>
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
            {/* Clean Mode Tabs: Face Scan | HR Portal */}
            <div className="max-w-md mx-auto w-full flex bg-[#F1F3F5] p-1 rounded-2xl border border-[#E4E7EB]">
              <button
                type="button"
                onClick={() => {
                  setActiveMode('face');
                  setHrLoginError(null);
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
                {isBeforeGoLive && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center space-x-2.5">
                    <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
                    <div>
                      <span className="font-bold block">Live Attendance Starts on {attendanceSchedule.attendance_start_date}</span>
                      <span className="text-[11px] text-amber-800">
                        Use HR Register → Test Face Scan to verify registered faces beforehand.
                      </span>
                    </div>
                  </div>
                )}

                {kiosks.length > 1 && (
                  <div className="flex justify-end">
                    <select
                      aria-label="Select Kiosk Terminal"
                      value={selectedKioskId || ''}
                      onChange={(e) => setSelectedKioskId(Number(e.target.value))}
                      className="text-[11px] bg-[#F7F8FA] border border-[#E4E7EB] rounded-lg px-2.5 py-1 text-slate-700 font-semibold focus:outline-none cursor-pointer"
                    >
                      {kiosks.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.device_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <CameraView
                  onFaceCaptured={handleFaceCaptured}
                  isScanning={!isAnalyzingFace && !isSettlingForNext && scanStatus === 'idle' && !isBeforeGoLive}
                  autoCaptureOnReady={!isBeforeGoLive}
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

            {/* Mode 2: HR Officer Login & 4-Button HR Workspace */}
            {activeMode === 'hr' &&
              (!hrToken ? (
                <div className="max-w-md mx-auto w-full bg-white border border-[#E4E7EB] rounded-3xl p-6 shadow-sm space-y-4">
                  <div className="border-b border-[#E4E7EB] pb-3 text-left">
                    <h2 className="text-sm font-bold text-[#1A1D23]">HR Registration Access</h2>
                    <p className="text-xs text-slate-500">
                      Sign in with HR credentials to add/edit employees, set start date, or test face recognition.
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
                <div className="space-y-4">
                  <div className="bg-white border border-[#E4E7EB] rounded-2xl px-4 py-3 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-[#1A1D23]">HR Portal</h2>
                      <p className="text-[11px] text-slate-500">Signed in as {hrUser?.name || 'HR Officer'}</p>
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

                  <HrWorkspace
                    token={hrToken}
                    onStartDateUpdated={(info) => setAttendanceSchedule(info)}
                  />
                </div>
              ))}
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
                <img src="/icon-192.png" alt="SPTech Kiosk" className="w-10 h-10 rounded-xl shadow-xs object-cover" />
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
