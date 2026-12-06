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
  info: 'bg-[#EEF4F8] border-slate-200/90 text-[#172B46]',
  warning: 'bg-[#F28A45]/10 border-[#F28A45]/40 text-[#172B46]',
  success: 'bg-[#27856F]/10 border-[#27856F]/25 text-[#172B46]',
  danger: 'bg-rose-50 border-rose-200 text-rose-900',
};

const TONE_ICON: Record<AlertTone, ReactNode> = {
  info: <Info className="w-4 h-4 text-[#172B46] shrink-0 mt-0.5" />,
  warning: <AlertTriangle className="w-4 h-4 text-[#c85e1b] shrink-0 mt-0.5" />,
  success: <CheckCircle2 className="w-4 h-4 text-[#27856F] shrink-0 mt-0.5" />,
  danger: <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />,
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
      className={`rounded-xl border px-4 py-3 text-[13px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 leading-relaxed ${TONE_CLASSES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {TONE_ICON[tone]}
        <div className="min-w-0">{children}</div>
      </div>
      {(action || onClose) && (
        <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
          {action}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] px-1.5 text-xs font-bold text-[#172B46] hover:underline cursor-pointer"
            >
              Fermer
            </button>
          )}
        </div>
      )}
    </div>
  );
};
