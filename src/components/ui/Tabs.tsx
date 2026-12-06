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
      className={`flex items-center gap-6 border-b border-slate-200 overflow-x-auto no-scrollbar ${className}`}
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
            className={`min-h-[44px] pb-2.5 pt-1 border-b-2 text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              active
                ? 'border-[#F28A45] text-[#172B46]'
                : 'border-transparent text-[#29445F] hover:text-[#172B46]'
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

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  fullWidth = false,
  className = '',
}: SegmentedTabsProps<T>) {
  return (
    <div
      className={`cs-segmented text-xs ${fullWidth ? 'grid w-full grid-cols-2' : ''} ${className}`}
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
            className={`min-h-[38px] px-3.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition ${
              active
                ? 'bg-[#172B46] text-white shadow-xs'
                : 'text-[#29445F] hover:text-[#172B46]'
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
