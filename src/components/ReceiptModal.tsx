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
    paymentAllocations,
    incrementPaymentPrintCount,
  } = useCapSavoir();

  if (!payment && !refund) return null;

  const student = students.find((s) => s.id === (payment?.studentId || refund?.studentId));
  const linkedAllocs = payment
    ? paymentAllocations.filter((a) => a.paymentId === payment.id)
    : [];
  const primaryInv = payment
    ? invoices.find((i) => i.id === payment.primaryInvoiceId)
    : undefined;

  const showDuplicata = isReprint || (payment ? payment.printCount > 1 : false);
  const isProvisional = !!payment?.pendingServer;

  const receiptSummaryText = payment
    ? `${centerSettings?.centerName || 'CAP SAVOIR'} — Reçu ${payment.receiptNumber}\nÉlève : ${student ? `${student.firstName} ${student.lastName} (${student.matricule})` : ''}\nMontant versé : ${formatFCFA(payment.amountCashReceived)}\nMode : ${PAYMENT_METHOD_LABELS[payment.method]}\nDate : ${payment.paymentDateTimeAbidjan}${isProvisional ? '\n[PROVISOIRE — EN ATTENTE CONFIRMATION SERVEUR]' : ''}`
    : `${centerSettings?.centerName || 'CAP SAVOIR'} — Remboursement ${refund?.refundReceiptNumber}\nÉlève : ${student ? `${student.firstName} ${student.lastName}` : ''}\nMontant remboursé : ${formatFCFA(refund?.amount || 0)}\nMotif : ${refund?.reason || ''}`;

  const whatsappUrl = buildWhatsAppUrl(student?.guardianPhone, receiptSummaryText);

  const handlePrint = async () => {
    if (payment && !payment.pendingServer) {
      await incrementPaymentPrintCount(payment.id).catch(() => {});
    }
    window.print();
  };

  const handleShare = async () => {
    const title = payment
      ? `Reçu CAP SAVOIR ${payment.receiptNumber}`
      : `Reçu remboursement ${refund?.refundReceiptNumber}`;

    if (navigator.share) {
      await navigator.share({ title, text: receiptSummaryText }).catch(() => {});
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(receiptSummaryText).catch(() => {});
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200/90 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="no-print flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50/80">
          <h3 className="text-sm font-bold text-[#0B254E]">
            {payment ? `Reçu de paiement ${payment.receiptNumber}` : `Reçu de remboursement ${refund?.refundReceiptNumber}`}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-xl cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto relative">
          {showDuplicata && (
            <div className="pointer-events-none select-none mb-4 border-2 border-dashed border-amber-500/70 bg-amber-50/70 rounded-xl py-2 text-center">
              <span className="text-sm font-extrabold tracking-[0.25em] text-amber-800 uppercase">
                DUPLICATA — RÉIMPRESSION
              </span>
            </div>
          )}

          {isProvisional && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 flex items-start gap-2.5 text-xs text-amber-950">
              <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong>REÇU PROVISOIRE — EN ATTENTE DE CONFIRMATION SERVEUR</strong>
                <p className="mt-0.5">
                  Enregistré hors ligne sur cet appareil. Le reçu définitif sera confirmé dès le retour de la connexion.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/1001140628_858f34db.jpg"
                alt="CAP SAVOIR"
                className="h-14 w-auto object-contain rounded"
                referrerPolicy="no-referrer"
              />
              <div>
                <p className="text-base font-extrabold text-[#0B254E]">
                  {centerSettings?.centerName || 'CAP SAVOIR'}
                </p>
                <p className="text-xs text-slate-600">
                  {centerSettings?.tagline || 'COURS À DOMICILE SUR MESURE'}
                </p>
                {centerSettings?.phone && (
                  <p className="text-xs text-slate-500 mt-0.5">{centerSettings.phone}</p>
                )}
              </div>
            </div>
            <div className="text-right text-xs">
              <p className="font-mono font-bold text-slate-900">
                {payment ? payment.receiptNumber : refund?.refundReceiptNumber}
              </p>
              <p className="text-slate-500 mt-0.5">
                {payment ? payment.paymentDateTimeAbidjan : formatDateFr(refund?.refundDate)}
              </p>
            </div>
          </div>

          <div className="py-4 space-y-2 text-sm border-b border-slate-200">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Élève :</span>
              <span className="font-semibold text-slate-900 text-right">
                {student ? `${student.firstName} ${student.lastName}` : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Matricule / Niveau :</span>
              <span className="font-mono text-xs font-semibold text-slate-800">
                {student ? `${student.matricule} · ${student.level}` : '—'}
              </span>
            </div>

            {payment && (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Nature du règlement :</span>
                  <span className="font-medium text-slate-900">
                    {payment.paymentType === 'complementaire'
                      ? 'Versement complémentaire'
                      : 'Encaissement initial'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Mode de paiement :</span>
                  <span className="font-medium text-slate-900">
                    {PAYMENT_METHOD_LABELS[payment.method]}
                    {payment.externalRef ? ` (${payment.externalRef})` : ''}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Échéance principale :</span>
                  <span className="font-mono text-xs text-slate-800">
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
                  <span className="text-slate-500">Mode de remboursement :</span>
                  <span className="font-medium text-slate-900">
                    {PAYMENT_METHOD_LABELS[refund.method]}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Motif :</span>
                  <span className="text-slate-900 text-right">{refund.reason}</span>
                </div>
              </>
            )}
          </div>

          {payment && linkedAllocs.length > 0 && (
            <div className="py-3 border-b border-slate-200">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                Détail des échéances réglées
              </p>
              <div className="space-y-1.5 text-xs">
                {linkedAllocs.map((alloc) => {
                  const inv = invoices.find((i) => i.id === alloc.invoiceId);
                  return (
                    <div key={alloc.id} className="flex justify-between text-slate-700">
                      <span>
                        {inv ? `${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)}, éch. ${formatDateFr(inv.generatedDate)})` : alloc.invoiceId}
                        {inv ? ` — Reste après paiement : ${formatFCFA(inv.remainingAmount)}` : ''}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatFCFA(alloc.amountAllocated)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-4 space-y-2">
            {payment ? (
              <>
                <div className="flex justify-between text-base font-bold text-[#0B254E]">
                  <span>Montant réellement encaissé</span>
                  <span className="tabular-nums">{formatFCFA(payment.amountCashReceived)}</span>
                </div>
                {payment.creditApplied > 0 && (
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Crédit élève antérieur appliqué</span>
                    <span className="tabular-nums">{formatFCFA(payment.creditApplied)}</span>
                  </div>
                )}
                {payment.overpaymentCreditGenerated > 0 && (
                  <div className="flex justify-between text-xs text-emerald-700 font-medium">
                    <span>Crédit élève disponible généré (trop-perçu)</span>
                    <span className="tabular-nums">
                      +{formatFCFA(payment.overpaymentCreditGenerated)}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex justify-between text-base font-bold text-red-700">
                <span>Montant remboursé</span>
                <span className="tabular-nums">-{formatFCFA(refund?.amount || 0)}</span>
              </div>
            )}
          </div>

          <p className="mt-6 pt-3 border-t border-slate-100 text-[11px] text-slate-400 text-center">
            Document généré par CAP SAVOIR MANAGER · Heure de référence : Africa/Abidjan (GMT)
          </p>
        </div>

        <div className="no-print px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-end gap-2">
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp parent
            </a>
          )}
          <button
            type="button"
            onClick={handleShare}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Share2 className="w-4 h-4" />
            Partager / Copier
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#0B254E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0B254E]/90 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            Imprimer {showDuplicata ? '(Duplicata)' : ''}
          </button>
        </div>
      </div>
    </div>
  );
};
