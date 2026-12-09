import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmployeeAvatar } from './EmployeeAvatar';

export interface DailyAttendanceRecord {
  id?: number;
  date: string; // YYYY-MM-DD
  morning_in?: string | null;
  lunch_out?: string | null;
  lunch_in?: string | null;
  evening_out?: string | null;
  morning_in_punch?: string | null;
  lunch_out_punch?: string | null;
  lunch_in_punch?: string | null;
  evening_out_punch?: string | null;
  hours_worked?: number | null;
  ot_hours?: number | null;
  permission_hours?: number | null;
  office_slip_hours?: number | null;
  office_slip_no?: string | null;
  shortfall_hours?: number | null;
  outside_hours?: number | null;
  outside_intervals?: Array<{ outTime: string; inTime: string; durationHours: number }>;
  monthly_permissions_used?: number;
  is_sunday_comp?: boolean;
  daily_status?: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'HALF_DAY_LEAVE' | 'OVERTIME' | 'ABSENT' | 'ON_LEAVE' | 'LEAVE' | 'HOLIDAY' | 'REST_DAY' | string;
  is_overridden?: boolean;
  is_manual_override?: boolean;
  override_reason?: string;
  kiosk_name?: string;
  notes?: string;
  employee?: any;
}

interface AttendanceHeatmapProps {
  employee: {
    id: number;
    name: string;
    employee_code: string;
    department?: string;
    designation?: string;
  };
  month: string; // 'YYYY-MM'
  attendances: DailyAttendanceRecord[];
  onMonthChange?: (newMonth: string) => void;
  onSelectDay?: (date: string, record?: DailyAttendanceRecord) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const LEGENDS = [
  { key: 'present', label: 'Present (8h)', swatch: 'bg-emerald-100 border-emerald-300' },
  { key: 'ot', label: 'Overtime (>8h)', swatch: 'bg-sky-100 border-sky-300' },
  { key: 'permission', label: 'Permission (1h)', swatch: 'bg-teal-100 border-teal-300' },
  { key: 'slip', label: 'Office Slip', swatch: 'bg-indigo-100 border-indigo-300' },
  { key: 'late', label: 'Late', swatch: 'bg-amber-100 border-amber-300' },
  { key: 'shortfall', label: 'Shortfall (<8h)', swatch: 'bg-orange-100 border-orange-300' },
  { key: 'halfday', label: 'Half Day / 0.5 Leave', swatch: 'bg-cyan-100 border-cyan-300' },
  { key: 'leave', label: 'Leave', swatch: 'bg-violet-100 border-violet-300' },
  { key: 'holiday', label: 'Holiday / Sun Comp', swatch: 'bg-fuchsia-100 border-fuchsia-300' },
  { key: 'absent', label: 'Absent', swatch: 'bg-rose-100 border-rose-300' },
  { key: 'weeklyoff', label: 'Weekly Off (Sun)', swatch: 'bg-slate-100 border-slate-200' },
  { key: 'upcoming', label: 'Upcoming', swatch: 'bg-slate-50 border-slate-200/70' },
];

export const AttendanceHeatmap: React.FC<AttendanceHeatmapProps> = ({
  employee,
  month,
  attendances,
  onMonthChange,
  onSelectDay,
}) => {
  const [selectedHover, setSelectedHover] = useState<DailyAttendanceRecord | null>(null);

  const [yearStr, monthStr] = month.split('-');
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthStr, 10) - 1;

  const firstDayOfMonth = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const monthName = firstDayOfMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const attendanceMap = new Map<string, DailyAttendanceRecord>();
  attendances.forEach((att) => {
    attendanceMap.set(att.date, att);
  });

  // Monthly Summary Totals across all fields
  let totalHours = 0;
  let totalOt = 0;
  let totalShortfall = 0;
  let totalSlipHours = 0;
  let slipDaysCount = 0;
  let permUsedCount = 0;
  let presentDays = 0;
  let lateDays = 0;
  let halfDays = 0;
  let leaveDays = 0;
  let absentDays = 0;

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const rec = attendanceMap.get(dateStr);
    const cellDate = new Date(year, monthIndex, d);
    const isSunday = cellDate.getDay() === 0;

    if (rec) {
      if (rec.hours_worked) totalHours += Number(rec.hours_worked);
      if (rec.ot_hours) totalOt += Number(rec.ot_hours);
      if (rec.shortfall_hours) totalShortfall += Number(rec.shortfall_hours);
      if (Number(rec.office_slip_hours) > 0) {
        totalSlipHours += Number(rec.office_slip_hours);
        slipDaysCount++;
      }
      if (Number(rec.permission_hours) > 0) permUsedCount++;

      const status = rec.daily_status?.toUpperCase();
      if (status === 'PRESENT' || status === 'OVERTIME') presentDays++;
      else if (status === 'LATE') {
        presentDays++;
        lateDays++;
      } else if (status === 'HALF_DAY' || status === 'HALF_DAY_LEAVE') {
        halfDays++;
        if (status === 'HALF_DAY_LEAVE') leaveDays += 0.5;
      } else if (status === 'ON_LEAVE' || status === 'LEAVE') leaveDays++;
      else if (status === 'ABSENT') absentDays++;
    } else if (cellDate < todayMidnight && !isSunday) {
      absentDays++;
    }
  }

  // Standard landscape 7-column calendar layout (Mon -> Sun)
  const startDayOffset = (firstDayOfMonth.getDay() + 6) % 7; // 0 = Mon, ..., 6 = Sun
  const totalSlots = Math.ceil((startDayOffset + daysInMonth) / 7) * 7;

  const classifyDayStyle = (
    record?: DailyAttendanceRecord,
    isPastOrToday?: boolean,
    isSunday?: boolean
  ) => {
    if (!record) {
      if (!isPastOrToday) {
        return {
          tile: 'bg-slate-50/70 border-slate-200/70 text-slate-400',
          statusText: '',
        };
      }
      if (isSunday) {
        return {
          tile: 'bg-slate-100/80 border-slate-200 text-slate-500',
          statusText: 'Weekly Off',
        };
      }
      return {
        tile: 'bg-rose-50/80 border-rose-200/80 text-rose-700',
        statusText: 'Absent',
      };
    }

    const status = (record.daily_status || 'PRESENT').toUpperCase();
    const ot = Number(record.ot_hours || 0);
    const perm = Number(record.permission_hours || 0);
    const slip = Number(record.office_slip_hours || 0);
    const shortfall = Number(record.shortfall_hours || 0);

    if (status === 'ABSENT') {
      return { tile: 'bg-rose-50 border-rose-200 text-rose-800', statusText: 'Absent' };
    }
    if (status === 'HOLIDAY') {
      return { tile: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-800', statusText: 'Holiday' };
    }
    if (record.is_sunday_comp) {
      return { tile: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-900', statusText: 'Sunday Comp' };
    }
    if (status === 'LEAVE' || status === 'ON_LEAVE') {
      return { tile: 'bg-violet-50 border-violet-200 text-violet-800', statusText: 'Leave' };
    }
    if (status === 'HALF_DAY_LEAVE') {
      return { tile: 'bg-cyan-50 border-cyan-200 text-cyan-800', statusText: 'Half-Day Leave' };
    }
    if (status === 'HALF_DAY') {
      return { tile: 'bg-cyan-50 border-cyan-200 text-cyan-800', statusText: 'Half Day' };
    }
    if (ot > 0 || status === 'OVERTIME') {
      return { tile: 'bg-sky-50 border-sky-200 text-sky-900', statusText: 'Overtime' };
    }
    if (slip > 0) {
      return { tile: 'bg-indigo-50 border-indigo-200 text-indigo-900', statusText: 'Office Slip' };
    }
    if (perm > 0) {
      return { tile: 'bg-teal-50 border-teal-200 text-teal-900', statusText: 'Permission' };
    }
    if (status === 'LATE') {
      return { tile: 'bg-amber-50 border-amber-200 text-amber-900', statusText: 'Late' };
    }
    if (shortfall > 0) {
      return { tile: 'bg-orange-50 border-orange-200 text-orange-900', statusText: 'Shortfall' };
    }
    return { tile: 'bg-emerald-50/85 border-emerald-200 text-emerald-900', statusText: 'Present' };
  };

  const handlePrevMonth = () => {
    if (!onMonthChange) return;
    const prev = new Date(year, monthIndex - 1, 1);
    onMonthChange(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleNextMonth = () => {
    if (!onMonthChange) return;
    const next = new Date(year, monthIndex + 1, 1);
    onMonthChange(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  };

  return (
    <div className="w-full bg-white border border-[#E5E9F0] rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E5E9F0]">
        <div className="flex items-center space-x-3">
          <EmployeeAvatar name={employee.name} size="md" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-800">{employee.name}</h3>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-semibold border border-[#E5E9F0]">
                {employee.employee_code}
              </span>
              {employee.department && (
                <span className="text-xs text-slate-500">{employee.department}</span>
              )}
            </div>
            <p className="text-xs text-slate-500">Monthly Attendance Overview — Click any recorded day to manage slips, permissions, or overrides</p>
          </div>
        </div>

        {/* Month Navigation */}
        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={handlePrevMonth}
            className="p-2 rounded-xl border border-[#E5E9F0] hover:bg-slate-50 text-slate-600 transition cursor-pointer"
            title="Previous Month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-bold text-slate-700 px-3 min-w-[140px] text-center">
            {monthName}
          </span>
          <button
            type="button"
            onClick={handleNextMonth}
            className="p-2 rounded-xl border border-[#E5E9F0] hover:bg-slate-50 text-slate-600 transition cursor-pointer"
            title="Next Month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full-Width Summary Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Present Days</span>
          <span className="text-base font-bold text-emerald-700">
            {presentDays} <span className="text-[11px] font-normal text-slate-400">/ {daysInMonth}</span>
          </span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Worked Hours</span>
          <span className="text-base font-bold text-slate-800">{totalHours.toFixed(1)}h</span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Overtime (1×)</span>
          <span className="text-base font-bold text-sky-700">{totalOt.toFixed(1)}h</span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Permissions</span>
          <span className="text-base font-bold text-teal-700">{permUsedCount} / 2</span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Office Slips</span>
          <span className="text-base font-bold text-indigo-700">
            {slipDaysCount} <span className="text-[11px] font-normal text-slate-500">({totalSlipHours.toFixed(1)}h)</span>
          </span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Shortfall</span>
          <span className="text-base font-bold text-orange-700">{totalShortfall.toFixed(1)}h</span>
        </div>
        <div className="p-3 rounded-xl bg-slate-50/80 border border-[#E5E9F0]">
          <span className="text-[11px] text-slate-500 block">Late / Leave / Abs</span>
          <span className="text-sm font-bold text-slate-700">
            {lateDays}L · {leaveDays}Lv · {absentDays}Ab
          </span>
        </div>
      </div>

      {/* Complete Legends Bar Reflecting All Attendance Fields */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5 rounded-xl bg-slate-50/70 border border-[#E5E9F0] text-[11px] text-slate-600">
        <span className="font-semibold text-slate-500 uppercase tracking-wider text-[10px]">Legend:</span>
        {LEGENDS.map((item) => (
          <div key={item.key} className="inline-flex items-center space-x-1.5">
            <span className={`w-3 h-3 rounded border ${item.swatch}`} />
            <span>{item.label}</span>
          </div>
        ))}
      </div>

      {/* Full Landscape Left-to-Right 7-Column Calendar Heatmap */}
      <div className="w-full overflow-x-auto">
        <div className="min-w-[640px] w-full space-y-2">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-2">
            {WEEKDAYS.map((day, idx) => (
              <div
                key={day}
                className={`text-center text-[11px] font-semibold uppercase tracking-wider py-1.5 rounded-lg ${
                  idx === 6 ? 'text-slate-400 bg-slate-50' : 'text-slate-600 bg-slate-50/80'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Calendar Day Tiles (Full Width Left to Right) */}
          <div className="grid grid-cols-7 gap-2">
            {Array.from({ length: totalSlots }).map((_, slotIdx) => {
              const dayNum = slotIdx - startDayOffset + 1;
              if (dayNum < 1 || dayNum > daysInMonth) {
                return (
                  <div
                    key={`empty-${slotIdx}`}
                    className="min-h-[92px] rounded-xl bg-slate-50/30 border border-transparent"
                  />
                );
              }

              const dateStr = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
              const record = attendanceMap.get(dateStr);
              const cellDate = new Date(year, monthIndex, dayNum);
              const isPastOrToday = cellDate <= todayMidnight;
              const isToday = cellDate.getTime() === todayMidnight.getTime();
              const isSunday = slotIdx % 7 === 6;

              const style = classifyDayStyle(record, isPastOrToday, isSunday);

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => onSelectDay && onSelectDay(dateStr, record)}
                  onMouseEnter={() => setSelectedHover(record || null)}
                  onMouseLeave={() => setSelectedHover(null)}
                  className={`min-h-[94px] p-2.5 rounded-xl border text-left flex flex-col justify-between transition hover:shadow-xs cursor-pointer ${style.tile} ${
                    isToday ? 'ring-2 ring-[#1A73C7]/60 ring-offset-1' : ''
                  }`}
                >
                  {/* Top Row: Day Number + Hours */}
                  <div className="flex items-center justify-between w-full">
                    <span className={`text-xs font-bold ${isToday ? 'text-[#1A73C7]' : ''}`}>
                      {dayNum}
                    </span>
                    {record && Number(record.hours_worked || 0) > 0 && (
                      <span className="text-[11px] font-mono font-semibold">
                        {Number(record.hours_worked).toFixed(1)}h
                      </span>
                    )}
                  </div>

                  {/* Middle: Status Label & Punch Times */}
                  <div className="space-y-0.5 my-1">
                    {style.statusText && (
                      <span className="block text-[10px] font-semibold leading-tight">
                        {style.statusText}
                      </span>
                    )}
                    {record && (record.morning_in || record.evening_out) && (
                      <span className="block text-[9px] font-mono opacity-75 truncate">
                        {record.morning_in || '--'}–{record.evening_out || '--'}
                      </span>
                    )}
                  </div>

                  {/* Bottom: Field Indicator Tags (OT, Perm, Slip, Shortfall) */}
                  <div className="flex flex-wrap gap-1">
                    {record && Number(record.ot_hours || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-100/90 text-sky-800 border border-sky-200 text-[9px] font-semibold">
                        +{record.ot_hours}h OT
                      </span>
                    )}
                    {record && Number(record.permission_hours || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-teal-100/90 text-teal-800 border border-teal-200 text-[9px] font-semibold">
                        Perm {record.permission_hours}h
                      </span>
                    )}
                    {record && Number(record.office_slip_hours || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-100/90 text-indigo-800 border border-indigo-200 text-[9px] font-semibold">
                        Slip +{record.office_slip_hours}h
                      </span>
                    )}
                    {record && Number(record.shortfall_hours || 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-orange-100/90 text-orange-800 border border-orange-200 text-[9px] font-semibold">
                        -{record.shortfall_hours}h
                      </span>
                    )}
                    {record && (record.is_overridden || record.is_manual_override) && (
                      <span className="px-1.5 py-0.5 rounded bg-white/80 text-slate-600 border border-slate-200 text-[9px] font-medium">
                        Adj
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Subtle Detail Strip on Hover */}
      {selectedHover && (
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-[#E5E9F0] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-bold text-slate-800 font-mono">{selectedHover.date}</span>
            <span>Status: <strong>{selectedHover.daily_status}</strong></span>
            <span>Worked: <strong className="font-mono">{selectedHover.hours_worked || 0}h</strong></span>
            {Number(selectedHover.ot_hours || 0) > 0 && <span>OT: <strong className="font-mono">{selectedHover.ot_hours}h</strong></span>}
            {Number(selectedHover.permission_hours || 0) > 0 && <span>Permission: <strong>{selectedHover.permission_hours}h</strong></span>}
            {Number(selectedHover.office_slip_hours || 0) > 0 && (
              <span>Office Slip: <strong>{selectedHover.office_slip_no || 'Verified'} ({selectedHover.office_slip_hours}h)</strong></span>
            )}
            {Number(selectedHover.shortfall_hours || 0) > 0 && (
              <span className="text-orange-700">Shortfall: <strong>{selectedHover.shortfall_hours}h</strong></span>
            )}
          </div>
          {selectedHover.override_reason && (
            <span className="text-[11px] text-slate-500 italic">Note: {selectedHover.override_reason}</span>
          )}
        </div>
      )}
    </div>
  );
};
