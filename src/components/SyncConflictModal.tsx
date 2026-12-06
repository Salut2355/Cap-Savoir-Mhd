import React from 'react';
import { RefreshCw, AlertTriangle, Trash2, Check, Clock, CheckCircle2 } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { ModalShell } from './ui/ModalShell';
import { EmptyState } from './ui/EmptyState';

interface SyncConflictModalProps {
  open: boolean;
  onClose: () => void;
}

const KIND_LABELS: Record<string, string> = {
  payment_create: 'Encaissement hors ligne',
  attendance_mark: 'Pointage présence hors ligne',
  expense_create: 'Dépense hors ligne',
  revenue_create: 'Autre recette hors ligne',
  refund_create: 'Remboursement hors ligne',
  reminder_create: 'Relance parent hors ligne',
};

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({ open, onClose }) => {
  const {
    offlineQueue,
    isOnline,
    isSyncingQueue,
    syncOfflineQueue,
    discardOfflineOperation,
    resolveConflictWithOverwrite,
  } = useCapSavoir();

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={`File de synchronisation (${offlineQueue.length})`}
      subtitle="Opérations enregistrées hors ligne sur cet appareil en attente d’envoi."
      size="xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#29445F]">
            État réseau : <strong className="text-[#172B46]">{isOnline ? 'Connecté' : 'Hors ligne'}</strong>
          </span>
          <div className="flex items-center gap-2">
            {isOnline && offlineQueue.length > 0 && (
              <button
                type="button"
                disabled={isSyncingQueue}
                onClick={() => syncOfflineQueue()}
                className="cs-btn-cta min-h-[44px] px-4 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {isSyncingQueue ? 'Synchronisation...' : 'Synchroniser'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Fermer
            </button>
          </div>
        </div>
      }
    >
      {offlineQueue.length === 0 ? (
        <EmptyState
          tone="success"
          icon={<CheckCircle2 className="w-5 h-5" />}
          title="Toutes les opérations sont à jour"
          description="Aucune opération hors ligne en attente de synchronisation."
        />
      ) : (
        <div className="space-y-3">
          {offlineQueue.map((op) => {
            const isConflict = op.status === 'conflict';
            return (
              <div
                key={op.operationId}
                className={`rounded-xl border p-4 ${
                  isConflict
                    ? 'border-rose-200 bg-rose-50'
                    : op.status === 'failed'
                      ? 'border-[#F28A45]/45 bg-[#F28A45]/10'
                      : 'border-slate-200/90 bg-slate-50/90'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#172B46]">
                      {KIND_LABELS[op.kind] || op.kind}
                    </p>
                    <p className="text-xs text-[#29445F] mt-0.5 font-mono tabular-nums">
                      {op.createdAtAbidjan}
                    </p>
                  </div>
                  <span className="text-xs font-bold text-[#172B46] shrink-0 flex items-center gap-1">
                    {isConflict ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
                        Conflit
                      </>
                    ) : (
                      <>
                        <Clock className="w-3.5 h-3.5 text-[#172B46]" />
                        En attente
                      </>
                    )}
                  </span>
                </div>

                {op.errorMessage && (
                  <p className="mt-2 text-xs text-rose-900 bg-white rounded-lg p-2.5 border border-rose-200">
                    {op.errorMessage}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {isConflict && op.kind === 'attendance_mark' && isOnline && (
                    <button
                      type="button"
                      onClick={() => resolveConflictWithOverwrite(op.operationId)}
                      className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Appliquer mon pointage
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => discardOfflineOperation(op.operationId)}
                    className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Abandonner
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </ModalShell>
  );
};
