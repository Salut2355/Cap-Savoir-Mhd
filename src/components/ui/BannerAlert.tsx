import React, { type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

type AlertTone = 'info' | 'warning' | 'success' | 'danger';

interface BannerAlertProps {
  tone?: AlertTone;
  children: ReactNode;
  onClose?: () => void;
  action?: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<AlertTone, string> = {
  info: 'bg-[#F0F4FD] border-[#5288EE]/30 text-[#202A55]',
  warning: 'bg-[#FFF8EB] border-[#F79A25]/50 text-[#202A55]',
  success: 'bg-[#E6F6E8] border-[#129D20]/30 text-[#0C5E14]',
  danger: 'bg-[#FEF2F2] border-[#E74C3C]/35 text-[#B42318]',
};

const TONE_ICON: Record<AlertTone, ReactNode> = {
  info: <Info className="w-4 h-4 text-[#063199] shrink-0 mt-0.5" />,
  warning: <AlertTriangle className="w-4 h-4 text-[#B86E00] shrink-0 mt-0.5" />,
  success: <CheckCircle2 className="w-4 h-4 text-[#0C7516] shrink-0 mt-0.5" />,
  danger: <AlertTriangle className="w-4 h-4 text-[#E74C3C] shrink-0 mt-0.5" />,
};

export const BannerAlert: React.FC<BannerAlertProps> = ({
  tone = 'info',
  children,
  onClose,
  action,
  className = '',
}) => {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`rounded-xl border px-3.5 sm:px-4 py-3 text-[13px] sm:text-[14px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-2.5 leading-relaxed ${TONE_CLASSES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {TONE_ICON[tone]}
        <div className="min-w-0">{children}</div>
      </div>
      {(action || onClose) && (
        <div className="flex flex-wrap items-center gap-3 self-start sm:self-center shrink-0">
          {action}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[36px] px-1.5 text-xs font-semibold text-[#202A55] hover:underline cursor-pointer"
            >
              Fermer
            </button>
          )}
        </div>
      )}
    </div>
  );
};
