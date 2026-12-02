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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-[#0B254E]">
              File de synchronisation hors ligne ({offlineQueue.length})
            </h2>
            <p className="text-xs text-slate-500">
              Chaque opération possède un identifiant unique garantissant l’absence de double comptabilisation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 flex-1">
          {offlineQueue.length === 0 ? (
            <div className="text-center py-8 text-sm text-slate-500">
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
                      ? 'border-red-200 bg-red-50'
                      : op.status === 'failed'
                        ? 'border-amber-200 bg-amber-50'
                        : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {KIND_LABELS[op.kind] || op.kind}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono">
                        {op.createdAtAbidjan} · ID {op.operationId.slice(0, 14)}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-700 shrink-0 flex items-center gap-1">
                      {isConflict ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                          Conflit
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          En attente serveur
                        </>
                      )}
                    </span>
                  </div>

                  {op.errorMessage && (
                    <p className="mt-2 text-xs text-red-800 bg-white/80 rounded-lg p-2.5 border border-red-200">
                      {op.errorMessage}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {isConflict && op.kind === 'attendance_mark' && isOnline && (
                      <button
                        type="button"
                        onClick={() => resolveConflictWithOverwrite(op.operationId)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-[#0B254E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B254E]/90 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Appliquer mon pointage sur la version actuelle
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => discardOfflineOperation(op.operationId)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Abandonner cette opération locale
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-600">
            État réseau : <strong>{isOnline ? 'Connecté' : 'Hors ligne'}</strong>
          </span>
          <div className="flex items-center gap-2">
            {isOnline && offlineQueue.length > 0 && (
              <button
                type="button"
                disabled={isSyncingQueue}
                onClick={() => syncOfflineQueue()}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#F26B0A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F26B0A]/90 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {isSyncingQueue ? 'Synchronisation...' : 'Synchroniser maintenant'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
