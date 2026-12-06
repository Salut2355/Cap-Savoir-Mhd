import React from 'react';
import { X, RefreshCw, AlertTriangle, Trash2, Check, Clock } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';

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

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-xl bg-white border border-[#172B46]/15 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-[#172B46]/10 bg-[#F5F4F0]">
          <div className="min-w-0 pr-2">
            <h2 className="text-base font-bold text-[#172B46] tabular-nums">
              File de synchronisation ({offlineQueue.length})
            </h2>
            <p className="text-xs text-[#29445F] mt-0.5">
              Identifiant unique par opération garantissant l’absence de double comptabilisation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:text-[#172B46] rounded-xl cursor-pointer shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
          {offlineQueue.length === 0 ? (
            <div className="text-center py-8 text-sm text-[#29445F]">
              Toutes les opérations ont été confirmées par le serveur Firestore.
            </div>
          ) : (
            offlineQueue.map((op) => {
              const isConflict = op.status === 'conflict';
              return (
                <div
                  key={op.operationId}
                  className={`rounded-xl border p-4 ${
                    isConflict
                      ? 'border-rose-200 bg-rose-50'
                      : op.status === 'failed'
                        ? 'border-[#F28A45]/50 bg-[#F28A45]/10'
                        : 'border-[#172B46]/12 bg-[#F5F4F0]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#172B46]">
                        {KIND_LABELS[op.kind] || op.kind}
                      </p>
                      <p className="text-xs text-[#29445F] mt-0.5 font-mono tabular-nums">
                        {op.createdAtAbidjan} · ID {op.operationId.slice(0, 14)}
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
                        className="cs-btn-primary min-h-[44px] px-3.5 py-2 text-xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Appliquer mon pointage
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => discardOfflineOperation(op.operationId)}
                      className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 py-2 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Abandonner localement
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-t border-[#172B46]/10 bg-[#F5F4F0] flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#29445F]">
            État réseau : <strong className="text-[#172B46]">{isOnline ? 'Connecté' : 'Hors ligne'}</strong>
          </span>
          <div className="flex items-center gap-2">
            {isOnline && offlineQueue.length > 0 && (
              <button
                type="button"
                disabled={isSyncingQueue}
                onClick={() => syncOfflineQueue()}
                className="cs-btn-cta min-h-[44px] px-4 py-2 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {isSyncingQueue ? 'Synchronisation...' : 'Synchroniser'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 py-2 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
