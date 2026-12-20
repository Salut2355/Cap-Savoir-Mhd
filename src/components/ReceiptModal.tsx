import React from 'react';
import { Printer, Share2, MessageCircle } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA } from '../engine/abidjanDate';
import { PAYMENT_METHOD_LABELS } from '../engine/financeEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import { buildOfficialReceiptHtml, printHtmlViaIframe } from '../lib/printTemplates';
import type { Payment, Refund } from '../types/domain';
import { ModalShell } from './ui/ModalShell';
import { BannerAlert } from './ui/BannerAlert';

interface ReceiptModalProps {
  payment?: Payment | null;
  siblingPayments?: Payment[];
  onSelectPayment?: (payment: Payment) => void;
  refund?: Refund | null;
  isReprint?: boolean;
  onClose: () => void;
}

const PROVISIONAL_PRINT_STORAGE_KEY = 'cs_provisional_print_counts_v1';

function readProvisionalPrintCount(key: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(PROVISIONAL_PRINT_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Record<string, number>;
    return Number(parsed[key] || 0);
  } catch {
    return 0;
  }
}

function bumpProvisionalPrintCount(key: string): number {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = window.localStorage.getItem(PROVISIONAL_PRINT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const next = Number(parsed[key] || 0) + 1;
    parsed[key] = next;
    window.localStorage.setItem(PROVISIONAL_PRINT_STORAGE_KEY, JSON.stringify(parsed));
    return next;
  } catch {
    return 1;
  }
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  payment,
  siblingPayments,
  onSelectPayment,
  refund,
  isReprint = false,
  onClose,
}) => {
  const {
    centerSettings,
    students,
    groups,
    invoices,
    payments,
    paymentAllocations,
    incrementPaymentPrintCount,
  } = useCapSavoir();

  const livePayment =
    payment && !payment.pendingServer
      ? payments.find((p) => p.id === payment.id) || payment
      : payment;

  const provisionalKey = livePayment?.pendingServer
    ? livePayment.operationId || livePayment.id
    : '';
  const [provisionalCount, setProvisionalCount] = React.useState<number>(() =>
    provisionalKey ? readProvisionalPrintCount(provisionalKey) : 0
  );

  React.useEffect(() => {
    setProvisionalCount(provisionalKey ? readProvisionalPrintCount(provisionalKey) : 0);
  }, [provisionalKey]);

  if (!livePayment && !refund) return null;

  const student = students.find((s) => s.id === (livePayment?.studentId || refund?.studentId));
  const studentGroup = student ? groups.find((g) => g.id === student.groupId) : undefined;
  const linkedAllocs = livePayment
    ? paymentAllocations.filter((a) => a.paymentId === livePayment.id)
    : [];
  const primaryInv = livePayment
    ? invoices.find((i) => i.id === livePayment.primaryInvoiceId)
    : undefined;

  const isProvisional = !!livePayment?.pendingServer;
  const showDuplicata =
    isReprint ||
    (livePayment
      ? isProvisional
        ? provisionalCount >= 1
        : livePayment.printCount > 1
      : false);

  const receiptSummaryText = livePayment
    ? `${centerSettings?.centerName || 'CAP SAVOIR'} — Reçu ${livePayment.receiptNumber}${livePayment.paperReceipt ? ` (Cahier ${livePayment.paperReceipt})` : ''}\nÉlève : ${student ? `${student.firstName} ${student.lastName} (${student.matricule})` : ''}\nMontant versé : ${formatFCFA(livePayment.amountCashReceived)}\nMode : ${PAYMENT_METHOD_LABELS[livePayment.method]}\nDate : ${livePayment.paymentDateTimeAbidjan}${isProvisional ? '\n[PROVISOIRE — EN ATTENTE CONFIRMATION SERVEUR]' : ''}`
    : `${centerSettings?.centerName || 'CAP SAVOIR'} — Remboursement ${refund?.refundReceiptNumber}\nÉlève : ${student ? `${student.firstName} ${student.lastName}` : ''}\nMontant remboursé : ${formatFCFA(refund?.amount || 0)}\nMotif : ${refund?.reason || ''}`;

  const whatsappUrl = buildWhatsAppUrl(student?.guardianPhone, receiptSummaryText);

  const handlePrint = async () => {
    const wasDuplicate =
      isReprint ||
      (livePayment
        ? isProvisional
          ? provisionalCount >= 1
          : livePayment.printCount > 1
        : false);
    if (livePayment && !livePayment.pendingServer) {
      await incrementPaymentPrintCount(livePayment.id).catch(() => {});
    } else if (livePayment && provisionalKey) {
      const nextCount = bumpProvisionalPrintCount(provisionalKey);
      setProvisionalCount(nextCount);
    }
    const html = buildOfficialReceiptHtml({
      payment: livePayment,
      refund,
      student,
      group: studentGroup,
      primaryInvoice: primaryInv,
      allocations: linkedAllocs.map((allocation) => ({
        allocation,
        invoice: invoices.find((i) => i.id === allocation.invoiceId),
      })),
      centerSettings,
      isDuplicate: wasDuplicate,
    });
    printHtmlViaIframe(html);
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
    <ModalShell
      open={Boolean(livePayment || refund)}
      onClose={onClose}
      title={
        livePayment
          ? `Reçu de paiement ${livePayment.receiptNumber}`
          : `Reçu de remboursement ${refund?.refundReceiptNumber}`
      }
      size="lg"
      footer={
        <>
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cs-btn min-h-[44px] border border-[#27856F]/35 bg-[#27856F]/10 px-3.5 text-xs text-[#27856F] hover:bg-[#27856F]/15"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp parent
            </a>
          )}
          <button
            type="button"
            onClick={handleShare}
            className="cs-btn-secondary min-h-[44px] px-4 text-xs"
          >
            <Share2 className="w-4 h-4" />
            Partager / Copier
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="cs-btn-primary min-h-[44px] px-4 text-xs"
          >
            <Printer className="w-4 h-4" />
            Imprimer {showDuplicata ? '(Duplicata)' : ''}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {siblingPayments && siblingPayments.length > 1 && onSelectPayment && (
          <div className="cs-info-box p-2.5 space-y-1.5">
            <p className="text-[11px] font-bold text-[#172B46]">
              Reçus de la fratrie ({siblingPayments.length} enfants) :
            </p>
            <div className="flex flex-wrap gap-1.5">
              {siblingPayments.map((sp) => {
                const sib = students.find((s) => s.id === sp.studentId);
                const active = livePayment?.id === sp.id;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => onSelectPayment(sp)}
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                      active
                        ? 'bg-[#172B46] text-white border-[#172B46]'
                        : 'bg-white text-[#172B46] border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {sib ? `${sib.firstName}` : sp.receiptNumber} · {formatFCFA(sp.amountCashReceived)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {showDuplicata && (
          <div className="pointer-events-none select-none border-2 border-dashed border-[#F28A45] bg-[#F28A45]/10 rounded-xl py-2 text-center">
            <span className="text-xs font-extrabold tracking-widest text-[#172B46]">
              Duplicata — Réimpression
            </span>
          </div>
        )}

        {isProvisional && (
          <BannerAlert tone="warning">
            <strong>Reçu provisoire :</strong> enregistré hors ligne sur cet appareil. Le reçu définitif sera confirmé dès le retour de la connexion.
          </BannerAlert>
        )}

        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-12 w-auto object-contain rounded-lg border border-slate-200/80 p-0.5"
              referrerPolicy="no-referrer"
            />
            <div>
              <p className="text-base font-extrabold text-[#172B46]">
                {centerSettings?.centerName || 'CAP SAVOIR'}
              </p>
              <p className="text-xs text-[#29445F]">
                {centerSettings?.tagline || 'Cours à domicile sur mesure'}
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

        <div className="py-1 space-y-2.5 text-sm border-b border-slate-200 pb-4">
          <div className="flex justify-between gap-2">
            <span className="text-[#29445F]">Élève</span>
            <span className="font-semibold text-[#172B46] text-right">
              {student ? `${student.firstName} ${student.lastName}` : '—'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#29445F]">Matricule / Niveau</span>
            <span className="font-mono text-xs font-semibold text-[#172B46]">
              {student ? `${student.matricule} · ${student.level}` : '—'}
            </span>
          </div>

          {livePayment && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[#29445F]">Nature du règlement</span>
                <span className="font-medium text-[#172B46]">
                  {livePayment.paymentType === 'complementaire'
                    ? 'Versement complémentaire'
                    : 'Encaissement initial'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#29445F]">Mode de paiement</span>
                <span className="font-medium text-[#172B46]">
                  {PAYMENT_METHOD_LABELS[livePayment.method]}
                  {livePayment.externalRef ? ` (${livePayment.externalRef})` : ''}
                </span>
              </div>
              {livePayment.paperReceipt && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#29445F]">N° cahier physique</span>
                  <span className="font-mono text-xs font-semibold text-[#172B46]">
                    {livePayment.paperReceipt}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-[#29445F]">Échéance principale</span>
                <span className="font-mono text-xs text-[#172B46] text-right tabular-nums">
                  {primaryInv
                    ? `${primaryInv.invoiceNumber} (${formatDateFr(primaryInv.cycleStartDate)} → ${formatDateFr(primaryInv.cycleEndDate)})`
                    : 'Affectation crédit / multiple'}
                </span>
              </div>
            </>
          )}

          {refund && (
            <>
              <div className="flex justify-between gap-2">
                <span className="text-[#29445F]">Mode de remboursement</span>
                <span className="font-medium text-[#172B46]">
                  {PAYMENT_METHOD_LABELS[refund.method]}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#29445F]">Motif</span>
                <span className="text-[#172B46] text-right">{refund.reason}</span>
              </div>
            </>
          )}
        </div>

        {livePayment && (linkedAllocs.length > 0 || primaryInv) && (
          <div className="pb-4 border-b border-slate-200 space-y-2">
            <p className="text-xs font-bold text-[#172B46]">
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
                          ? `${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)})`
                          : alloc.invoiceId}
                        {inv
                          ? inv.remainingAmount === 0
                            ? ' · Soldée'
                            : ` · Reste dû : ${formatFCFA(inv.remainingAmount)}`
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
                    {formatDateFr(primaryInv.cycleEndDate)})
                    {primaryInv.remainingAmount === 0
                      ? ' · Soldée'
                      : ` · Reste dû : ${formatFCFA(primaryInv.remainingAmount)}`}
                  </span>
                  <span className="font-bold tabular-nums shrink-0">
                    {formatFCFA(livePayment.totalSettled)}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        )}

        <div className="space-y-2">
          {livePayment ? (
            <>
              <div className="flex justify-between text-base font-extrabold text-[#172B46]">
                <span>Montant encaissé</span>
                <span className="tabular-nums text-[#27856F]">
                  {formatFCFA(livePayment.amountCashReceived)}
                </span>
              </div>
              {livePayment.creditApplied > 0 && (
                <div className="flex justify-between text-xs text-[#29445F]">
                  <span>Crédit élève appliqué</span>
                  <span className="tabular-nums font-semibold">
                    {formatFCFA(livePayment.creditApplied)}
                  </span>
                </div>
              )}
              {livePayment.overpaymentCreditGenerated > 0 && (
                <div className="flex justify-between text-xs text-[#27856F] font-semibold">
                  <span>Crédit élève généré (trop-perçu)</span>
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

        <p className="pt-3 border-t border-slate-100 text-xs text-[#29445F]/75 text-center">
          Document CAP SAVOIR MANAGER · Heure Africa/Abidjan (GMT)
        </p>
      </div>
    </ModalShell>
  );
};
