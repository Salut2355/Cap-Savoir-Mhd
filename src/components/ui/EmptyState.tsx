import React, { type ReactNode } from 'react';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  tone?: 'info' | 'success';
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  tone = 'info',
  className = '',
}) => {
  return (
    <div className={`py-10 px-5 text-center space-y-2.5 ${className}`}>
      <div
        className={`inline-flex items-center justify-center w-12 h-12 rounded-2xl ${
          tone === 'success'
            ? 'bg-[#27856F]/12 text-[#27856F]'
            : 'bg-[#EEF4F8] text-[#172B46]'
        }`}
      >
        {icon}
      </div>
      <p className="text-sm font-bold text-[#172B46]">{title}</p>
      {description && (
        <p className="text-[13px] text-[#29445F] max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="pt-1.5 flex justify-center">{action}</div>}
    </div>
  );
};
