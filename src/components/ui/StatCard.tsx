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
  navy: 'bg-[#F0F4FD] text-[#063199]',
  teal: 'bg-[#E6F6E8] text-[#0C7516]',
  orange: 'bg-[#FFF3E6] text-[#B84A00]',
  danger: 'bg-[#FEF2F2] text-[#B42318]',
  neutral: 'bg-[#F5F6F9] text-[#525B76]',
};

const VALUE_COLOR: Record<StatTone, string> = {
  navy: 'text-[#202A55]',
  teal: 'text-[#0C7516]',
  orange: 'text-[#B84A00]',
  danger: 'text-[#B42318]',
  neutral: 'text-[#202A55]',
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
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
      <div className="min-w-0 order-2 sm:order-1">
        <p className="text-xs sm:text-[13px] font-medium text-[#525B76] leading-snug break-words">{label}</p>
        <p className={`text-[17px] sm:text-2xl font-bold tabular-nums mt-0.5 sm:mt-1 tracking-tight leading-tight break-words ${VALUE_COLOR[tone]}`}>
          {value}
        </p>
        {hint && (
          <p className="text-[11px] sm:text-xs text-[#525B76] mt-1 tabular-nums leading-snug break-words">{hint}</p>
        )}
      </div>
      {icon && (
        <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 order-1 sm:order-2 ${ICON_BG[tone]}`}>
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
        className="cs-panel p-3.5 sm:p-5 text-left w-full hover:border-[#5288EE]/70 hover:bg-[#F5F6F9]/50 transition-colors cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return <div className="cs-panel p-3.5 sm:p-5">{content}</div>;
};
