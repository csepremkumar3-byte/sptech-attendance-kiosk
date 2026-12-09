import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { HrWorkspace } from '../components/HrWorkspace';
import { getStoredToken, getStoredUser, removeStoredToken } from '../services/api';

/**
 * Isolated Secondary User (HR) Portal:
 * Strictly limited to 4 HR actions:
 * 1. Add New Employee
 * 2. Edit Existing Employee (Personal/Bank/Emergency/Education/Employment Type/Face ONLY)
 * 3. Set Attendance Start Date (Today / Tomorrow / Custom)
 * 4. Test Face Recognition (Dry-Run)
 * Zero salary, payroll, shift, manual attendance, or admin controls exist here.
 */
export const HrPage: React.FC = () => {
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<any | null>(null);

  useEffect(() => {
    const storedToken = getStoredToken();
    const storedUser = getStoredUser();
    if (!storedToken || storedUser?.role !== 'hr') {
      navigate('/login');
      return;
    }
    setToken(storedToken);
    setUser(storedUser);
  }, [navigate]);

  const handleSignOut = () => {
    removeStoredToken();
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-slate-800 flex flex-col">
      <header className="bg-white border-b border-[#E5E9F0] px-4 sm:px-6 py-3 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <img src="/icon-192.png" alt="SPTech" className="w-8 h-8 rounded-xl object-cover" />
            <div>
              <span className="font-bold text-sm text-slate-800 block leading-tight">HR Onboarding Portal</span>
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

      <main className="flex-1 w-full max-w-5xl mx-auto p-4 sm:p-6">
        {token && <HrWorkspace token={token} />}
      </main>
    </div>
  );
};
