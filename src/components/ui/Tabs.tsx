import React, { type ReactNode } from 'react';

export interface TabOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
}

interface UnderlineTabsProps<T extends string> {
  tabs: ReadonlyArray<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function UnderlineTabs<T extends string>({
  tabs,
  value,
  onChange,
  className = '',
}: UnderlineTabsProps<T>) {
  return (
    <div
      className={`flex items-center gap-4 sm:gap-5 border-b border-[#DFE0E1] overflow-x-auto no-scrollbar snap-x ${className}`}
      role="tablist"
    >
      {tabs.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={`min-h-[44px] pb-2.5 pt-1 border-b-2 text-[14px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 snap-start cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5288EE]/45 rounded-t-md ${
              active
                ? 'border-[#F47214] text-[#202A55] font-bold'
                : 'border-transparent text-[#525B76] font-medium hover:text-[#202A55]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface SegmentedTabsProps<T extends string> {
  tabs: ReadonlyArray<TabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  fullWidth?: boolean;
  className?: string;
}

const FULL_WIDTH_COLS: Record<number, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
};

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  fullWidth = false,
  className = '',
}: SegmentedTabsProps<T>) {
  const fullWidthClass = fullWidth
    ? `grid w-full ${FULL_WIDTH_COLS[tabs.length] || 'grid-flow-col auto-cols-fr'}`
    : '';
  return (
    <div
      className={`cs-segmented text-xs sm:text-[13px] ${fullWidthClass} ${className}`}
      role="tablist"
    >
      {tabs.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={`min-h-[44px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5288EE]/45 ${
              active
                ? 'bg-white text-[#202A55] shadow-[0_1px_2px_rgba(32,42,85,0.08)]'
                : 'text-[#525B76] hover:text-[#202A55]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}
