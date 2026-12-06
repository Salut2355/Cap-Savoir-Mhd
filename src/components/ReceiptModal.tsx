import React from 'react';
import { Printer, Share2, X, Clock, MessageCircle } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA } from '../engine/abidjanDate';
import { PAYMENT_METHOD_LABELS } from '../engine/financeEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import type { Payment, Refund } from '../types/domain';

interface ReceiptModalProps {
  payment?: Payment | null;
  refund?: Refund | null;
  isReprint?: boolean;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  payment,
  refund,
  isReprint = false,
  onClose,
}) => {
  const {
    centerSettings,
    students,
    invoices,
    payments,
    paymentAllocations,
    incrementPaymentPrintCount,
  } = useCapSavoir();

  const livePayment =
    payment && !payment.pendingServer
      ? payments.find((p) => p.id === payment.id) || payment
      : payment;

  if (!livePayment && !refund) return null;

  const student = students.find((s) => s.id === (livePayment?.studentId || refund?.studentId));
  const linkedAllocs = livePayment
    ? paymentAllocations.filter((a) => a.paymentId === livePayment.id)
    : [];
  const primaryInv = livePayment
    ? invoices.find((i) => i.id === livePayment.primaryInvoiceId)
    : undefined;

  const showDuplicata = isReprint || (livePayment ? livePayment.printCount > 1 : false);
  const isProvisional = !!livePayment?.pendingServer;

  const receiptSummaryText = livePayment
    ? `${centerSettings?.centerName || 'CAP SAVOIR'} — Reçu ${livePayment.receiptNumber}\nÉlève : ${student ? `${student.firstName} ${student.lastName} (${student.matricule})` : ''}\nMontant versé : ${formatFCFA(livePayment.amountCashReceived)}\nMode : ${PAYMENT_METHOD_LABELS[livePayment.method]}\nDate : ${livePayment.paymentDateTimeAbidjan}${isProvisional ? '\n[PROVISOIRE — EN ATTENTE CONFIRMATION SERVEUR]' : ''}`
    : `${centerSettings?.centerName || 'CAP SAVOIR'} — Remboursement ${refund?.refundReceiptNumber}\nÉlève : ${student ? `${student.firstName} ${student.lastName}` : ''}\nMontant remboursé : ${formatFCFA(refund?.amount || 0)}\nMotif : ${refund?.reason || ''}`;

  const whatsappUrl = buildWhatsAppUrl(student?.guardianPhone, receiptSummaryText);

  const handlePrint = async () => {
    if (livePayment && !livePayment.pendingServer) {
      await incrementPaymentPrintCount(livePayment.id).catch(() => {});
    }
    window.print();
  };

  const handleShare = async () => {
    const title = livePayment
      ? `Reçu CAP SAVOIR ${livePayment.receiptNumber}`
      : `Reçu remboursement ${refund?.refundReceiptNumber}`;

    if (navigator.share) {
      await navigator.share({ title, text: receiptSummaryText }).catch(() => {});
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(receiptSummaryText).catch(() => {});
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/60 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-lg bg-white border border-[#172B46]/15 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="no-print flex items-center justify-between px-4 sm:px-5 py-3 border-b border-[#172B46]/10 bg-[#F5F4F0]">
          <h3 className="text-sm font-bold text-[#172B46] truncate">
            {livePayment
              ? `Reçu de paiement ${livePayment.receiptNumber}`
              : `Reçu de remboursement ${refund?.refundReceiptNumber}`}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:text-[#172B46] rounded-xl cursor-pointer shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto relative">
          {showDuplicata && (
            <div className="pointer-events-none select-none mb-4 border-2 border-dashed border-[#F28A45] bg-[#F28A45]/12 rounded-xl py-2 text-center">
              <span className="text-sm font-extrabold tracking-[0.22em] text-[#172B46] uppercase">
                DUPLICATA — RÉIMPRESSION
              </span>
            </div>
          )}

          {isProvisional && (
            <div className="mb-4 rounded-xl border border-[#F28A45]/60 bg-[#F28A45]/12 p-3 flex items-start gap-2.5 text-xs text-[#172B46]">
              <Clock className="w-4 h-4 text-[#172B46] shrink-0 mt-0.5" />
              <div>
                <strong>REÇU PROVISOIRE — EN ATTENTE DE CONFIRMATION SERVEUR</strong>
                <p className="mt-0.5 text-[#29445F]">
                  Enregistré hors ligne sur cet appareil. Le reçu définitif sera confirmé dès le retour de la connexion.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#172B46]/15">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/1001140628_858f34db.jpg"
                alt="CAP SAVOIR"
                className="h-14 w-auto object-contain rounded"
                referrerPolicy="no-referrer"
              />
              <div>
                <p className="text-base font-extrabold text-[#172B46]">
                  {centerSettings?.centerName || 'CAP SAVOIR'}
                </p>
                <p className="text-xs text-[#29445F]">
                  {centerSettings?.tagline || 'COURS À DOMICILE SUR MESURE'}
                </p>
                {centerSettings?.phone && (
                  <p className="text-xs text-[#29445F]/80 mt-0.5 tabular-nums">{centerSettings.phone}</p>
                )}
              </div>
            </div>
            <div className="text-right text-xs">
              <p className="font-mono font-bold text-[#172B46] tabular-nums">
                {livePayment ? livePayment.receiptNumber : refund?.refundReceiptNumber}
              </p>
              <p className="text-[#29445F] mt-0.5 tabular-nums">
                {livePayment ? livePayment.paymentDateTimeAbidjan : formatDateFr(refund?.refundDate)}
              </p>
            </div>
          </div>

          <div className="py-4 space-y-2 text-sm border-b border-[#172B46]/15">
            <div className="flex justify-between gap-2">
              <span className="text-[#29445F]">Élève :</span>
              <span className="font-semibold text-[#172B46] text-right">
                {student ? `${student.firstName} ${student.lastName}` : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#29445F]">Matricule / Niveau :</span>
              <span className="font-mono text-xs font-semibold text-[#172B46]">
                {student ? `${student.matricule} · ${student.level}` : '—'}
              </span>
            </div>

            {livePayment && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">Nature du règlement :</span>
                  <span className="font-medium text-[#172B46]">
                    {livePayment.paymentType === 'complementaire'
                      ? 'Versement complémentaire'
                      : 'Encaissement initial'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">Mode de paiement :</span>
                  <span className="font-medium text-[#172B46]">
                    {PAYMENT_METHOD_LABELS[livePayment.method]}
                    {livePayment.externalRef ? ` (${livePayment.externalRef})` : ''}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">Échéance principale :</span>
                  <span className="font-mono text-xs text-[#172B46] text-right tabular-nums">
                    {primaryInv
                      ? `${primaryInv.invoiceNumber} (Éch. ${formatDateFr(primaryInv.generatedDate)} · ${formatDateFr(primaryInv.cycleStartDate)} → ${formatDateFr(primaryInv.cycleEndDate)})`
                      : 'Affectation crédit / multiple'}
                  </span>
                </div>
              </>
            )}

            {refund && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">Mode de remboursement :</span>
                  <span className="font-medium text-[#172B46]">
                    {PAYMENT_METHOD_LABELS[refund.method]}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">Motif :</span>
                  <span className="text-[#172B46] text-right">{refund.reason}</span>
                </div>
              </>
            )}
          </div>

          {livePayment && (linkedAllocs.length > 0 || primaryInv) && (
            <div className="py-3 border-b border-[#172B46]/15">
              <p className="text-xs font-bold text-[#29445F] uppercase tracking-wider mb-2">
                Détail des échéances réglées
              </p>
              <div className="space-y-1.5 text-xs">
                {linkedAllocs.length > 0 ? (
                  linkedAllocs.map((alloc) => {
                    const inv = invoices.find((i) => i.id === alloc.invoiceId);
                    return (
                      <div key={alloc.id} className="flex justify-between gap-3 text-[#172B46]">
                        <span className="tabular-nums">
                          {inv
                            ? `${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)}, éch. ${formatDateFr(inv.generatedDate)})`
                            : alloc.invoiceId}
                          {inv
                            ? inv.remainingAmount === 0
                              ? ' — Soldée'
                              : ` — Reste dû : ${formatFCFA(inv.remainingAmount)}`
                            : ''}
                        </span>
                        <span className="font-bold tabular-nums shrink-0">
                          {formatFCFA(alloc.amountAllocated)}
                        </span>
                      </div>
                    );
                  })
                ) : primaryInv ? (
                  <div className="flex justify-between gap-3 text-[#172B46]">
                    <span className="tabular-nums">
                      {primaryInv.invoiceNumber} ({formatDateFr(primaryInv.cycleStartDate)} →{' '}
                      {formatDateFr(primaryInv.cycleEndDate)}, éch. {formatDateFr(primaryInv.generatedDate)})
                      {primaryInv.remainingAmount === 0
                        ? ' — Soldée'
                        : ` — Reste dû : ${formatFCFA(primaryInv.remainingAmount)}`}
                    </span>
                    <span className="font-bold tabular-nums shrink-0">
                      {formatFCFA(livePayment.totalSettled)}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          <div className="pt-4 space-y-2">
            {livePayment ? (
              <>
                <div className="flex justify-between text-base font-extrabold text-[#172B46]">
                  <span>Montant réellement encaissé</span>
                  <span className="tabular-nums text-[#27856F]">
                    {formatFCFA(livePayment.amountCashReceived)}
                  </span>
                </div>
                {livePayment.creditApplied > 0 && (
                  <div className="flex justify-between text-xs text-[#29445F]">
                    <span>Crédit élève antérieur appliqué</span>
                    <span className="tabular-nums font-semibold">
                      {formatFCFA(livePayment.creditApplied)}
                    </span>
                  </div>
                )}
                {livePayment.overpaymentCreditGenerated > 0 && (
                  <div className="flex justify-between text-xs text-[#27856F] font-semibold">
                    <span>Crédit élève disponible généré (trop-perçu)</span>
                    <span className="tabular-nums">
                      +{formatFCFA(livePayment.overpaymentCreditGenerated)}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex justify-between text-base font-extrabold text-rose-700">
                <span>Montant remboursé</span>
                <span className="tabular-nums">-{formatFCFA(refund?.amount || 0)}</span>
              </div>
            )}
          </div>

          <p className="mt-6 pt-3 border-t border-[#172B46]/10 text-[11px] text-[#29445F]/75 text-center">
            Document généré par CAP SAVOIR MANAGER · Heure de référence : Africa/Abidjan (GMT)
          </p>
        </div>

        <div className="no-print px-4 sm:px-5 py-3.5 border-t border-[#172B46]/10 bg-[#F5F4F0] flex flex-wrap items-center justify-end gap-2">
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cs-btn min-h-[44px] border border-[#27856F]/40 bg-[#27856F]/10 px-3.5 py-2 text-xs text-[#27856F] hover:bg-[#27856F]/15"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp parent
            </a>
          )}
          <button
            type="button"
            onClick={handleShare}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 py-2 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <Share2 className="w-4 h-4" />
            Partager / Copier
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="cs-btn-primary min-h-[44px] px-4 py-2 text-xs"
          >
            <Printer className="w-4 h-4" />
            Imprimer {showDuplicata ? '(Duplicata)' : ''}
          </button>
        </div>
      </div>
    </div>
  );
};
