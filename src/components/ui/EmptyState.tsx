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
            ? 'bg-[#E6F6E8] text-[#0C7516]'
            : 'bg-[#F0F4FD] text-[#063199]'
        }`}
      >
        {icon}
      </div>
      <p className="text-[15px] font-bold text-[#202A55]">{title}</p>
      {description && (
        <p className="text-[13px] text-[#525B76] max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="pt-1.5 flex justify-center">{action}</div>}
    </div>
  );
};
