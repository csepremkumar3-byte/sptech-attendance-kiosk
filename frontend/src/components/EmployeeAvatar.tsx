import React from 'react';

interface EmployeeAvatarProps {
  name?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SOFT_PALETTES = [
  'bg-sky-100/90 text-sky-800 border-sky-200/80',
  'bg-emerald-100/85 text-emerald-800 border-emerald-200/80',
  'bg-indigo-100/85 text-indigo-800 border-indigo-200/80',
  'bg-teal-100/85 text-teal-800 border-teal-200/80',
  'bg-amber-100/85 text-amber-800 border-amber-200/80',
  'bg-slate-100 text-slate-700 border-slate-200',
];

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return 'EM';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getPalette(name?: string | null): string {
  const str = (name || 'Employee').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return SOFT_PALETTES[hash % SOFT_PALETTES.length];
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'w-7 h-7 text-[10px] rounded-full',
  sm: 'w-8 h-8 text-xs rounded-full',
  md: 'w-11 h-11 text-sm rounded-2xl',
  lg: 'w-16 h-16 text-xl rounded-2xl',
};

export const EmployeeAvatar: React.FC<EmployeeAvatarProps> = ({
  name,
  size = 'sm',
  className = '',
}) => {
  const initials = getInitials(name);
  const palette = getPalette(name);

  return (
    <div
      aria-label={name || 'Employee'}
      className={`inline-flex items-center justify-center font-semibold tracking-tight border shrink-0 select-none ${SIZE_CLASSES[size]} ${palette} ${className}`}
    >
      {initials}
    </div>
  );
};
