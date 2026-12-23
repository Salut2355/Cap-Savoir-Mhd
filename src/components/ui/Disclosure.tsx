import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface DisclosureProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  badge?: string;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  tone?: 'default' | 'danger';
  className?: string;
  children: React.ReactNode;
}

export const Disclosure: React.FC<DisclosureProps> = ({
  title,
  subtitle,
  icon,
  badge,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  tone = 'default',
  className = '',
  children,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  return (
    <div
      className={`cs-panel overflow-hidden ${
        tone === 'danger' ? 'border-rose-200' : ''
      } ${className}`}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        className={`w-full min-h-[56px] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
          tone === 'danger' ? 'hover:bg-rose-50/70' : 'hover:bg-[#F5F6F9]/80'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {icon && (
            <span
              className={`w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 ${
                tone === 'danger'
                  ? 'bg-rose-50 text-rose-700'
                  : 'bg-[#F0F4FD] text-[#202A55]'
              }`}
            >
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-sm font-bold leading-snug ${
                  tone === 'danger' ? 'text-rose-800' : 'text-[#202A55]'
                }`}
              >
                {title}
              </span>
              {badge && (
                <span className="text-[11px] font-semibold text-[#525B76] tabular-nums">
                  · {badge}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-xs text-[#525B76] mt-0.5 leading-snug line-clamp-2">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 shrink-0 text-[#525B76] transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>
      {isOpen && (
        <div className="border-t border-[#DFE0E1]/80 p-4 sm:p-5 space-y-4">
          {children}
        </div>
      )}
    </div>
  );
};
