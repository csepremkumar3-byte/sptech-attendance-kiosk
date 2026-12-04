import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, User, ArrowRight, Camera, ShieldCheck, ArrowLeft } from 'lucide-react';
import { apiRequest, setStoredToken, setStoredUser } from '../services/api';

interface PortalPageProps {
  defaultView?: 'choice' | 'admin';
}

export const PortalPage: React.FC<PortalPageProps> = ({ defaultView = 'choice' }) => {
  const navigate = useNavigate();
  const [view, setView] = useState<'choice' | 'admin'>(defaultView);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password.');
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const res = await apiRequest('/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });

      if (res.success && res.token) {
        setStoredToken(res.token);
        setStoredUser(res.user || { role: 'admin', username: username.trim() });
        navigate('/admin');
      } else {
        setError('Invalid username or password.');
      }
    } catch (err: any) {
      setError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#F7F8FA] text-[#1A1D23] flex flex-col justify-center items-center p-4 selection:bg-[#1A73C7] selection:text-white">
      <div className="w-full max-w-md bg-white border border-[#E4E7EB] rounded-3xl p-7 sm:p-8 shadow-sm space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <img
            src="/icon-192.png"
            alt="SPTech"
            className="w-14 h-14 mx-auto rounded-2xl shadow-xs object-cover"
          />
          <h1 className="text-xl font-bold text-[#1A1D23] tracking-tight">
            SPTech Attendance
          </h1>
          <p className="text-xs text-slate-500">
            {view === 'choice'
              ? 'Select a portal to continue'
              : 'Administrator Sign In'}
          </p>
        </div>

        {view === 'choice' ? (
          <div className="space-y-3">
            {/* Direct Kiosk Terminal Entry */}
            <button
              type="button"
              onClick={() => navigate('/kiosk')}
              className="w-full p-4 rounded-2xl bg-[#1A73C7] hover:bg-[#0F4C81] text-white transition shadow-xs flex items-center justify-between cursor-pointer active:scale-[0.99] group"
            >
              <div className="flex items-center space-x-3.5 text-left">
                <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <Camera className="w-5 h-5 text-white" />
                </div>
                <div>
                  <span className="block text-sm font-bold">Kiosk Terminal</span>
                  <span className="block text-[11px] text-sky-100">
                    Open employee attendance screen
                  </span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-white/80 group-hover:translate-x-0.5 transition-transform" />
            </button>

            {/* Admin Portal Entry */}
            <button
              type="button"
              onClick={() => {
                setError(null);
                setView('admin');
              }}
              className="w-full p-4 rounded-2xl bg-[#F7F8FA] hover:bg-slate-100 border border-[#E4E7EB] text-[#1A1D23] transition flex items-center justify-between cursor-pointer active:scale-[0.99] group"
            >
              <div className="flex items-center space-x-3.5 text-left">
                <div className="w-11 h-11 rounded-xl bg-white border border-[#E4E7EB] flex items-center justify-center shrink-0 text-[#0F4C81]">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <span className="block text-sm font-bold">Admin Login</span>
                  <span className="block text-[11px] text-slate-500">
                    Manage staff, attendance & payroll
                  </span>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleAdminSubmit} className="space-y-3.5 text-xs">
              <div>
                <label
                  htmlFor="admin-username"
                  className="block text-slate-600 mb-1.5 font-semibold"
                >
                  Username
                </label>
                <div className="relative">
                  <input
                    id="admin-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    required
                    autoFocus
                    placeholder="Enter username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] focus:border-[#1A73C7] focus:bg-white rounded-xl pl-3.5 pr-10 py-2.5 text-[#1A1D23] font-medium outline-none transition"
                  />
                  <User className="w-4 h-4 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-slate-600 mb-1.5 font-semibold"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    placeholder="Enter password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-[#F7F8FA] border border-[#E4E7EB] focus:border-[#1A73C7] focus:bg-white rounded-xl pl-3.5 pr-10 py-2.5 text-[#1A1D23] font-medium outline-none transition"
                  />
                  <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-[#1A73C7] hover:bg-[#0F4C81] disabled:opacity-50 text-white font-semibold text-xs transition flex items-center justify-center space-x-1.5 shadow-xs cursor-pointer active:scale-[0.99]"
              >
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="pt-2 border-t border-[#E4E7EB] flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setView('choice');
                }}
                className="inline-flex items-center space-x-1 text-slate-500 hover:text-[#1A1D23] font-semibold cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/kiosk')}
                className="text-[#1A73C7] hover:underline font-semibold cursor-pointer"
              >
                Go to Kiosk Terminal
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
