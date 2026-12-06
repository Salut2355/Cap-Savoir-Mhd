import React, { type ReactNode } from 'react';

type StatTone = 'navy' | 'teal' | 'orange' | 'danger' | 'neutral';

interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: StatTone;
  onClick?: () => void;
}

const ICON_BG: Record<StatTone, string> = {
  navy: 'bg-[#EEF4F8] text-[#172B46]',
  teal: 'bg-[#27856F]/12 text-[#27856F]',
  orange: 'bg-[#F28A45]/15 text-[#c85e1b]',
  danger: 'bg-rose-50 text-rose-700',
  neutral: 'bg-slate-100 text-[#29445F]',
};

const VALUE_COLOR: Record<StatTone, string> = {
  navy: 'text-[#172B46]',
  teal: 'text-[#27856F]',
  orange: 'text-[#c85e1b]',
  danger: 'text-rose-700',
  neutral: 'text-[#172B46]',
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  hint,
  icon,
  tone = 'navy',
  onClick,
}) => {
  const content = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-[#29445F]">{label}</p>
        <p className={`text-xl sm:text-2xl font-extrabold tabular-nums mt-1.5 tracking-tight ${VALUE_COLOR[tone]}`}>
          {value}
        </p>
        {hint && (
          <p className="text-xs text-[#29445F]/85 mt-1 tabular-nums">{hint}</p>
        )}
      </div>
      {icon && (
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${ICON_BG[tone]}`}>
          {icon}
        </div>
      )}
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="cs-panel p-4 sm:p-5 text-left w-full hover:border-[#172B46]/30 hover:shadow-md transition-all cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return <div className="cs-panel p-4 sm:p-5">{content}</div>;
};
