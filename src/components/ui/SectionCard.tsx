import React, { type ReactNode } from 'react';

interface SectionCardProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  noPadding?: boolean;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  subtitle,
  icon,
  action,
  children,
  className = '',
  bodyClassName = '',
  noPadding = false,
}) => {
  return (
    <section className={`cs-panel overflow-hidden ${className}`}>
      <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#DFE0E1]/80 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && (
            <div className="w-8 h-8 rounded-lg bg-[#F0F4FD] text-[#063199] flex items-center justify-center shrink-0">
              {icon}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-[16px] sm:text-[17px] font-bold text-[#202A55] break-words leading-snug">{title}</h2>
            {subtitle && (
              <p className="text-xs text-[#525B76] mt-0.5 tabular-nums leading-snug">{subtitle}</p>
            )}
          </div>
        </div>
        {action && <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">{action}</div>}
      </div>
      <div className={`${noPadding ? '' : 'p-4 sm:p-5'} ${bodyClassName}`}>{children}</div>
    </section>
  );
};
