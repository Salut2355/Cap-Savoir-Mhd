import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Printer,
  RotateCcw,
  AlertTriangle,
  Lock,
  CheckCircle2,
  Clock,
  Receipt,
  Search,
  Copy,
  BellRing,
  Users,
  MessageSquare,
  MessageCircle,
  TrendingUp,
  Wallet,
  Percent,
  CalendarClock,
  ShieldCheck,
  Download,
  FileSpreadsheet,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { UnderlineTabs, SegmentedTabs } from '../components/ui/Tabs';
import { StatCard } from '../components/ui/StatCard';
import { SectionCard } from '../components/ui/SectionCard';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  diffDaysIso,
  formatDateFr,
  formatFCFA,
  getCurrentAbidjanDate,
  getCurrentAbidjanDateTime,
} from '../engine/abidjanDate';
import {
  evaluateInvoiceDelinquency,
  evaluateStudentDebtStanding,
  groupStudentsByFamily,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import { runConsistencyChecks, type ConsistencySeverity } from '../engine/consistencyEngine';
import {
  computeCashReconciliationSummary,
  computeCollectionRatePercent,
  computeFinancialReport,
  computePeriodicTreasurySummary,
  computeTreasuryPeriodDivergence,
  distributeFundsAcrossInvoicesFifo,
  findClosedTreasuryPeriodForDate,
  getEffectivePromiseStatus,
  getMaxRefundableAmount,
  getSuggestedOpeningCashBalance,
  getSuggestedPeriodicOpeningBalance,
  listTreasuryPeriods,
  PAYMENT_METHOD_LABELS,
  PAYMENT_PROMISE_STATUS_LABELS,
  resolveTreasuryPeriodForDate,
} from '../engine/financeEngine';
import { toCsvString, triggerFileDownload } from '../lib/driveBackup';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import {
  buildCashClosurePrintHtml,
  buildOverdueListPrintHtml,
  printHtmlViaIframe,
} from '../lib/printTemplates';
import { ReceiptModal } from '../components/ReceiptModal';
import type {
  Payment,
  PaymentMethod,
  PaymentPromise,
  PaymentPromiseStatus,
  Refund,
  ReminderChannel,
  ReminderKind,
} from '../types/domain';

export type FinanceTab = 'encaissements' | 'echeances' | 'depenses' | 'caisse' | 'synthese' | 'coherence';
type UnpaidFilter = 'tous' | 'a_signaler' | 'en_retard' | 'suspendus';

export interface FinancesPreset {
  tab?: FinanceTab;
  unpaidFilter?: UnpaidFilter;
  studentId?: string | null;
  focusStudentId?: string | null;
  paymentSearch?: string;
  expenseSearch?: string;
  nonce: number;
}

interface FinancesViewProps {
  preset?: FinancesPreset | null;
  onConsumePreset?: () => void;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  preset,
  onConsumePreset,
}) => {
  const {
    user,
    userRole,
    students,
    groups,
    groupSeats,
    invoices,
    payments,
    paymentAllocations,
    studentCredits,
    refunds,
    expenses,
    otherRevenues,
    financialAdjustments,
    cashClosings,
    parentReminders,
    paymentPromises,
    paymentPromiseHistory,
    offlineQueue,
    centerSettings,
    recordPayment,
    recordFamilyGroupedPayment,
    recordParentReminder,
    createPaymentPromise,
    updatePaymentPromise,
    recordRefund,
    recordExpense,
    recordOtherRevenue,
    createFinancialAdjustment,
    createCashClosing,
    runBillingGenerationForAll,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;

  const [tab, setTab] = useState<FinanceTab>('encaissements');
  const [receiptPayment, setReceiptPayment] = useState<Payment | null>(null);
  const [receiptFamilyBatch, setReceiptFamilyBatch] = useState<Payment[]>([]);
  const [receiptRefund, setReceiptRefund] = useState<Refund | null>(null);
  const [receiptReprint, setReceiptReprint] = useState(false);

  // Payment form state (individuel vs fratrie)
  const [payMode, setPayMode] = useState<'individuel' | 'fratrie'>('individuel');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [creditToUse, setCreditToUse] = useState<number>(0);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);
  const [allocInputs, setAllocInputs] = useState<Record<string, number>>({});
  const [manualAllocMode, setManualAllocMode] = useState(false);
  const [selectedFamilyKey, setSelectedFamilyKey] = useState<string>('');
  const [familyEntriesState, setFamilyEntriesState] = useState<
    Record<string, { included: boolean; cashAmount: number; invoiceIds: string[] }>
  >({});
  const [payMethod, setPayMethod] = useState<PaymentMethod>('especes');
  const [externalRef, setExternalRef] = useState('');
  const [paperReceipt, setPaperReceipt] = useState('');
  const [payDate, setPayDate] = useState(today);
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<PaymentMethod | 'ALL'>('ALL');
  const [unpaidFilter, setUnpaidFilter] = useState<UnpaidFilter>('tous');
  const [unpaidSearch, setUnpaidSearch] = useState('');
  const [focusedStudentId, setFocusedStudentId] = useState<string | null>(null);
  const [expenseSearch, setExpenseSearch] = useState('');
  const [copiedStudentId, setCopiedStudentId] = useState<string | null>(null);
  const [copiedFamilyKey, setCopiedFamilyKey] = useState<string | null>(null);
  const [copiedBatchList, setCopiedBatchList] = useState(false);

  // Inline reminder logging in tab 'echeances'
  const [remFormStudentId, setRemFormStudentId] = useState<string | null>(null);
  const [remChannel, setRemChannel] = useState<ReminderChannel>('whatsapp');
  const [remKind, setRemKind] = useState<ReminderKind>('pre_echeance');
  const [remSummary, setRemSummary] = useState('');
  const [remSaving, setRemSaving] = useState(false);

  // Payment promises management in tab 'echeances'
  const [promFormStudentId, setPromFormStudentId] = useState<string | null>(null);
  const [promAmount, setPromAmount] = useState<number>(0);
  const [promDate, setPromDate] = useState<string>(today);
  const [promNote, setPromNote] = useState<string>('');
  const [promSaving, setPromSaving] = useState(false);
  const [editingPromiseId, setEditingPromiseId] = useState<string | null>(null);
  const [editPromAmount, setEditPromAmount] = useState<number>(0);
  const [editPromDate, setEditPromDate] = useState<string>(today);
  const [editPromNote, setEditPromNote] = useState<string>('');
  const [editPromSaving, setEditPromSaving] = useState(false);
  const [openPromHistoryId, setOpenPromHistoryId] = useState<string | null>(null);

  // Refund modal
  const [refundTargetPayment, setRefundTargetPayment] = useState<Payment | null>(null);
  const [refundAmount, setRefundAmount] = useState<number>(0);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('especes');
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [submittingRefund, setSubmittingRefund] = useState(false);

  // Corrective adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<{
    collection: 'payments' | 'expenses' | 'otherRevenues';
    id: string;
    label: string;
    entryDate: string;
  } | null>(null);
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustPostClosingConfirmed, setAdjustPostClosingConfirmed] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [submittingAdjust, setSubmittingAdjust] = useState(false);
  const isOwnerAccount = userRole === 'owner';

  // Expense / Other Revenue form
  const [entryKind, setEntryKind] = useState<'depense' | 'recette'>('depense');
  const [entryCategory, setEntryCategory] = useState('Fournitures');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmount, setEntryAmount] = useState<number>(0);
  const [entryMethod, setEntryMethod] = useState<PaymentMethod>('especes');
  const [entryExternalRef, setEntryExternalRef] = useState('');
  const [entryDate, setEntryDate] = useState(today);
  const [entryMsg, setEntryMsg] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [submittingEntry, setSubmittingEntry] = useState(false);
  const [billingSyncMsg, setBillingSyncMsg] = useState<string | null>(null);

  // Cash closing & Periodic Treasury state
  const [caisseViewMode, setCaisseViewMode] = useState<'tresorerie' | 'caisse_especes'>('tresorerie');

  const physicalCashClosings = useMemo(
    () => cashClosings.filter((c) => c.closingScope !== 'tresorerie_globale'),
    [cashClosings]
  );

  const lastClosingDate = useMemo(() => {
    if (physicalCashClosings.length === 0) return '1970-01-01';
    return [...physicalCashClosings].sort((a, b) => b.closingDate.localeCompare(a.closingDate))[0].closingDate;
  }, [physicalCashClosings]);

  const suggestedOpening = useMemo(() => getSuggestedOpeningCashBalance(cashClosings), [cashClosings]);
  const [closingStartDate, setClosingStartDate] = useState(lastClosingDate === '1970-01-01' ? today : lastClosingDate);
  const [closingStartEdited, setClosingStartEdited] = useState(false);
  const [closingEndDate, setClosingEndDate] = useState(today);
  const [openingCash, setOpeningCash] = useState<number>(suggestedOpening);
  const [openingCashEdited, setOpeningCashEdited] = useState(false);
  const [countedCash, setCountedCash] = useState<number>(0);
  const [varianceJustif, setVarianceJustif] = useState('');
  const [closingError, setClosingError] = useState<string | null>(null);
  const [closingMsg, setClosingMsg] = useState<string | null>(null);
  const [submittingClosing, setSubmittingClosing] = useState(false);

  // Periodic treasury ("du 20 au 20") state
  const treasuryPeriods = useMemo(
    () =>
      listTreasuryPeriods({
        currentDate: today,
        payments,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
      }),
    [today, payments, otherRevenues, expenses, refunds, cashClosings]
  );
  const currentTreasuryPeriod = useMemo(() => resolveTreasuryPeriodForDate(today), [today]);
  const [selectedTreasuryPeriodKey, setSelectedTreasuryPeriodKey] = useState<string>(
    currentTreasuryPeriod.key
  );
  const selectedTreasuryPeriod = useMemo(
    () =>
      treasuryPeriods.find((p) => p.key === selectedTreasuryPeriodKey) || currentTreasuryPeriod,
    [treasuryPeriods, selectedTreasuryPeriodKey, currentTreasuryPeriod]
  );
  const suggestedPeriodicOpening = useMemo(
    () =>
      getSuggestedPeriodicOpeningBalance({
        period: selectedTreasuryPeriod,
        closings: cashClosings,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [selectedTreasuryPeriod, cashClosings, payments, otherRevenues, expenses, refunds]
  );
  const [treasuryOpeningEdited, setTreasuryOpeningEdited] = useState(false);
  const [treasuryOpeningInput, setTreasuryOpeningInput] = useState<number>(suggestedPeriodicOpening);
  const [treasuryDeclaredBalance, setTreasuryDeclaredBalance] = useState<number>(0);
  const [treasuryDeclaredTouched, setTreasuryDeclaredTouched] = useState(false);
  const [treasuryVarianceJustif, setTreasuryVarianceJustif] = useState('');
  const [treasuryError, setTreasuryError] = useState<string | null>(null);
  const [treasuryMsg, setTreasuryMsg] = useState<string | null>(null);
  const [submittingTreasury, setSubmittingTreasury] = useState(false);

  // Consistency control filter
  const [consistencySeverityFilter, setConsistencySeverityFilter] = useState<'toutes' | ConsistencySeverity>('toutes');

  useEffect(() => {
    setTreasuryOpeningEdited(false);
    setTreasuryOpeningInput(suggestedPeriodicOpening);
    setTreasuryDeclaredTouched(false);
    setTreasuryVarianceJustif('');
    setTreasuryError(null);
  }, [selectedTreasuryPeriod.key, suggestedPeriodicOpening]);

  useEffect(() => {
    if (!closingStartEdited) {
      setClosingStartDate(lastClosingDate === '1970-01-01' ? today : lastClosingDate);
    }
  }, [lastClosingDate, today, closingStartEdited]);

  useEffect(() => {
    if (!openingCashEdited) {
      setOpeningCash(suggestedOpening);
    }
  }, [suggestedOpening, openingCashEdited]);

  // Synthèse financière period selector
  const [summaryStartDate, setSummaryStartDate] = useState(`${today.slice(0, 7)}-01`);
  const [summaryEndDate, setSummaryEndDate] = useState(today);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );
  const groupById = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups]
  );

  const invoicesByStudentId = useMemo(() => {
    const map = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const list = map.get(inv.studentId);
      if (list) list.push(inv);
      else map.set(inv.studentId, [inv]);
    }
    return map;
  }, [invoices]);

  const studentUnpaidInvoices = useMemo(
    () =>
      (invoicesByStudentId.get(selectedStudentId) || [])
        .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
        .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate)),
    [invoicesByStudentId, selectedStudentId]
  );

  const indivPreview = useMemo(() => {
    let allocatedTotal = 0;
    let selectedCount = 0;
    for (const inv of studentUnpaidInvoices) {
      const val = allocInputs[inv.id] || 0;
      if (val > 0) {
        allocatedTotal += val;
        selectedCount += 1;
      }
    }
    const totalEntered = Math.max(0, cashReceived) + Math.max(0, creditToUse);
    const surplusToCredit = Math.max(0, totalEntered - allocatedTotal);
    return { allocatedTotal, selectedCount, totalEntered, surplusToCredit };
  }, [studentUnpaidInvoices, allocInputs, cashReceived, creditToUse]);

  const isCashPayInClosedPeriod =
    payMethod === 'especes' && lastClosingDate !== '1970-01-01' && payDate <= lastClosingDate;

  const isCashEntryInClosedPeriod =
    entryMethod === 'especes' && lastClosingDate !== '1970-01-01' && entryDate <= lastClosingDate;

  const studentAvailableCredit = useMemo(
    () =>
      studentCredits
        .filter((c) => c.studentId === selectedStudentId && c.status === 'disponible' && c.remainingAmount > 0)
        .reduce((acc, c) => acc + c.remainingAmount, 0),
    [studentCredits, selectedStudentId]
  );

  const multiStudentFamilies = useMemo(
    () =>
      groupStudentsByFamily(students.filter((s) => s.status !== 'preinscrit')).filter(
        (f) => f.students.length >= 2
      ),
    [students]
  );

  const selectedFamily = useMemo(
    () => multiStudentFamilies.find((f) => f.familyKey === selectedFamilyKey) || null,
    [multiStudentFamilies, selectedFamilyKey]
  );

  const familyTotalCash = useMemo(() => {
    if (!selectedFamily) return 0;
    return selectedFamily.students.reduce((sum, stu) => {
      const st = familyEntriesState[stu.id];
      if (!st || !st.included) return sum;
      return sum + Math.max(0, st.cashAmount || 0);
    }, 0);
  }, [selectedFamily, familyEntriesState]);

  const handleSelectFamily = (familyKey: string) => {
    setSelectedFamilyKey(familyKey);
    setPayError(null);
    setPaySuccess(null);
    const fam = multiStudentFamilies.find((f) => f.familyKey === familyKey);
    if (!fam) {
      setFamilyEntriesState({});
      return;
    }
    const nextState: Record<string, { included: boolean; cashAmount: number; invoiceIds: string[] }> = {};
    for (const s of fam.students) {
      const invs = (invoicesByStudentId.get(s.id) || [])
        .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
        .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
      const unpaidTotal = invs.reduce((acc, inv) => acc + inv.remainingAmount, 0);
      nextState[s.id] = {
        included: invs.length > 0,
        cashAmount: unpaidTotal,
        invoiceIds: invs.map((i) => i.id),
      };
    }
    setFamilyEntriesState(nextState);
  };

  const handleSelectStudent = (stuId: string) => {
    setPayMode('individuel');
    setSelectedStudentId(stuId);
    setPayError(null);
    setPaySuccess(null);
    setCreditToUse(0);
    setManualAllocMode(false);
    const invs = (invoicesByStudentId.get(stuId) || [])
      .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
      .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
    if (invs.length > 0) {
      setSelectedInvoiceIds([invs[0].id]);
      setCashReceived(invs[0].remainingAmount);
      setAllocInputs({ [invs[0].id]: invs[0].remainingAmount });
    } else {
      setSelectedInvoiceIds([]);
      setCashReceived(0);
      setAllocInputs({});
    }
  };

  useEffect(() => {
    if (manualAllocMode || payMode !== 'individuel') return;
    const selectedSet = new Set(selectedInvoiceIds);
    const checkedInvoices = studentUnpaidInvoices.filter((inv) => selectedSet.has(inv.id));
    if (checkedInvoices.length === 0) {
      setAllocInputs({});
      return;
    }
    const nextFifo = distributeFundsAcrossInvoicesFifo(
      checkedInvoices,
      Math.max(0, cashReceived) + Math.max(0, creditToUse)
    );
    setAllocInputs(nextFifo);
  }, [manualAllocMode, payMode, selectedInvoiceIds, studentUnpaidInvoices, cashReceived, creditToUse]);

  useEffect(() => {
    if (!preset) return;
    if (preset.tab) {
      setTab(preset.tab);
    }
    if (preset.unpaidFilter) {
      setUnpaidFilter(preset.unpaidFilter);
    }
    if (typeof preset.paymentSearch === 'string') {
      setPaymentSearch(preset.paymentSearch);
    }
    if (typeof preset.expenseSearch === 'string') {
      setExpenseSearch(preset.expenseSearch);
    }
    if (preset.focusStudentId) {
      setFocusedStudentId(preset.focusStudentId);
      setUnpaidSearch('');
    } else if (!preset.studentId) {
      setFocusedStudentId(null);
    }
    if (preset.studentId) {
      setTab('encaissements');
      handleSelectStudent(preset.studentId);
    }
    onConsumePreset?.();
  }, [preset?.nonce]);

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return [...payments]
      .filter((p) => {
        if (paymentMethodFilter !== 'ALL' && p.method !== paymentMethodFilter) return false;
        if (!q) return true;
        const stu = studentById.get(p.studentId);
        return (
          p.receiptNumber.toLowerCase().includes(q) ||
          (p.paperReceipt ? p.paperReceipt.toLowerCase().includes(q) : false) ||
          (stu
            ? `${stu.firstName} ${stu.lastName} ${stu.matricule}`.toLowerCase().includes(q)
            : false)
        );
      })
      .sort((a, b) => b.paymentDateTimeAbidjan.localeCompare(a.paymentDateTimeAbidjan));
  }, [payments, paymentSearch, paymentMethodFilter, studentById]);

  const buildStudentReminderMessage = (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    const allApproaching =
      !standing.isLate &&
      standing.unpaidInvoices.every((inv) => isInvoiceApproachingDue(inv, today));
    const lines = standing.unpaidInvoices
      .map(
        (inv) =>
          `- ${inv.invoiceNumber} (cycle du ${formatDateFr(inv.cycleStartDate)} au ${formatDateFr(inv.cycleEndDate)}, fin le ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
      )
      .join('\n');
    return allApproaching
      ? `Bonjour ${student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} pour ${student.firstName} ${student.lastName} (${student.matricule}) :\nL'échéance mensuelle approche de sa fin de cycle :\n${lines}\nTotal à prévoir : ${formatFCFA(standing.totalBalanceDue)}.\nMerci par avance pour votre règlement.`
      : `Bonjour ${student.guardianName},\nRappel de ${centerSettings?.centerName || 'CAP SAVOIR'} pour ${student.firstName} ${student.lastName} (${student.matricule}) :\n${lines}\nTotal restant dû : ${formatFCFA(standing.totalBalanceDue)}.`;
  };

  const handleCopyStudentReminder = async (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    const msg = buildStudentReminderMessage(student, standing);
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedStudentId(student.id);
      setTimeout(() => setCopiedStudentId(null), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const toggleInvoiceAllocation = (invId: string) => {
    setManualAllocMode(false);
    setSelectedInvoiceIds((prev) =>
      prev.includes(invId) ? prev.filter((id) => id !== invId) : [...prev, invId]
    );
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError(null);
    setPaySuccess(null);

    if (payMode === 'fratrie') {
      if (!selectedFamily) {
        setPayError('Sélectionnez une fratrie / famille.');
        return;
      }
      const entries: Array<{
        studentId: string;
        cashReceived: number;
        creditToUse: number;
        allocations: Array<{ invoiceId: string; amount: number }>;
      }> = [];

      for (const stu of selectedFamily.students) {
        const cfg = familyEntriesState[stu.id];
        if (!cfg || !cfg.included || cfg.cashAmount <= 0) continue;

        const stuInvoices = invoices
          .filter(
            (i) =>
              i.studentId === stu.id &&
              i.status !== 'annulee' &&
              i.remainingAmount > 0 &&
              cfg.invoiceIds.includes(i.id)
          )
          .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));

        let remainingCashToAllocate = cfg.cashAmount;
        const allocations: Array<{ invoiceId: string; amount: number }> = [];
        for (const inv of stuInvoices) {
          if (remainingCashToAllocate <= 0) break;
          const alloc = Math.min(remainingCashToAllocate, inv.remainingAmount);
          if (alloc > 0) {
            allocations.push({ invoiceId: inv.id, amount: alloc });
            remainingCashToAllocate -= alloc;
          }
        }

        entries.push({
          studentId: stu.id,
          cashReceived: cfg.cashAmount,
          creditToUse: 0,
          allocations,
        });
      }

      if (entries.length === 0) {
        setPayError('Cochez au moins un élève de la fratrie avec un montant supérieur à 0 FCFA.');
        return;
      }

      setSubmittingPay(true);
      try {
        const res = await recordFamilyGroupedPayment({
          entries,
          method: payMethod,
          externalRef,
          paperReceipt,
          paymentDate: payDate,
          notes: payNotes,
        });
        const receiptsText = res.payments.map((p) => p.receiptNumber).join(', ');
        setPaySuccess(
          res.queuedOffline
            ? `Reçus provisoires enregistrés hors ligne : ${receiptsText}.`
            : `Encaissement groupé fratrie validé (${res.payments.length} reçu(s) : ${receiptsText}).`
        );
        if (res.payments.length > 0) {
          setReceiptFamilyBatch(res.payments);
          setReceiptPayment(res.payments[0]);
          setReceiptReprint(false);
        }
        setExternalRef('');
        setPaperReceipt('');
        setPayNotes('');
        handleSelectFamily(selectedFamily.familyKey);
      } catch (err) {
        setPayError(
          err instanceof Error ? err.message : 'Erreur lors de l’encaissement groupé.'
        );
      } finally {
        setSubmittingPay(false);
      }
      return;
    }

    if (!selectedStudentId) {
      setPayError('Sélectionnez un élève.');
      return;
    }
    setSubmittingPay(true);
    try {
      const allocations = Object.entries(allocInputs)
        .filter(([, amount]) => amount > 0)
        .map(([invoiceId, amount]) => ({ invoiceId, amount }));

      const res = await recordPayment({
        studentId: selectedStudentId,
        cashReceived,
        creditToUse,
        allocations,
        method: payMethod,
        externalRef,
        paperReceipt,
        paymentDate: payDate,
        notes: payNotes,
      });

      setPaySuccess(
        res.queuedOffline
          ? `Reçu provisoire ${res.payment.receiptNumber} enregistré hors ligne (en attente serveur).`
          : `Encaissement confirmé : reçu ${res.payment.receiptNumber}.`
      );
      setReceiptFamilyBatch([]);
      setReceiptPayment(res.payment);
      setReceiptReprint(false);
      setExternalRef('');
      setPaperReceipt('');
      setPayNotes('');
      setSelectedInvoiceIds([]);
      setAllocInputs({});
      setManualAllocMode(false);
      setCashReceived(0);
      setCreditToUse(0);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Erreur lors de l’encaissement.');
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTargetPayment || submittingRefund) return;
    setRefundError(null);
    setSubmittingRefund(true);
    try {
      const created = await recordRefund({
        paymentId: refundTargetPayment.id,
        amount: refundAmount,
        method: refundMethod,
        reason: refundReason,
        refundDate: today,
      });
      setRefundTargetPayment(null);
      setReceiptPayment(null);
      setReceiptRefund(created);
      setReceiptReprint(false);
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Erreur remboursement.');
    } finally {
      setSubmittingRefund(false);
    }
  };

  const adjustClosedPeriod = useMemo(
    () => (adjustTarget ? findClosedTreasuryPeriodForDate(adjustTarget.entryDate, cashClosings) : null),
    [adjustTarget, cashClosings]
  );

  const handleConfirmAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || submittingAdjust) return;
    setAdjustError(null);
    setSubmittingAdjust(true);
    try {
      await createFinancialAdjustment({
        targetCollection: adjustTarget.collection,
        targetId: adjustTarget.id,
        reason: adjustReason,
        postClosingConfirmed: adjustClosedPeriod ? adjustPostClosingConfirmed : undefined,
      });
      setAdjustTarget(null);
      setAdjustReason('');
      setAdjustPostClosingConfirmed(false);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Erreur lors de l’écriture corrective.');
    } finally {
      setSubmittingAdjust(false);
    }
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingEntry) return;
    setEntryMsg(null);
    setEntryError(null);
    setSubmittingEntry(true);
    try {
      if (entryKind === 'depense') {
        const res = await recordExpense({
          category: entryCategory,
          description: entryDesc,
          amount: entryAmount,
          method: entryMethod,
          externalRef: entryExternalRef,
          expenseDate: entryDate,
        });
        setEntryMsg(
          res.queuedOffline
            ? `Dépense ${res.expense.reference} enregistrée hors ligne (en attente serveur).`
            : `Dépense ${res.expense.reference} validée.`
        );
      } else {
        const res = await recordOtherRevenue({
          category: entryCategory,
          description: entryDesc,
          amount: entryAmount,
          method: entryMethod,
          externalRef: entryExternalRef,
          revenueDate: entryDate,
        });
        setEntryMsg(
          res.queuedOffline
            ? `Autre recette ${res.revenue.reference} enregistrée hors ligne (en attente serveur).`
            : `Autre recette ${res.revenue.reference} validée.`
        );
      }
      setEntryDesc('');
      setEntryAmount(0);
      setEntryExternalRef('');
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setSubmittingEntry(false);
    }
  };

  const cashSummary = useMemo(
    () =>
      computeCashReconciliationSummary({
        openingCashBalance: openingCash,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart: closingStartDate,
        dateEnd: closingEndDate,
      }),
    [openingCash, payments, refunds, expenses, otherRevenues, closingStartDate, closingEndDate]
  );

  const financeSummaryReport = useMemo(
    () =>
      computeFinancialReport({
        invoices,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart: summaryStartDate,
        dateEnd: summaryEndDate,
      }),
    [invoices, payments, refunds, expenses, otherRevenues, summaryStartDate, summaryEndDate]
  );
  const summaryCollectionRate = computeCollectionRatePercent(financeSummaryReport);

  const handleConfirmCashClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingClosing) return;
    setClosingError(null);
    setClosingMsg(null);
    setSubmittingClosing(true);
    try {
      const created = await createCashClosing({
        closingDate: closingEndDate,
        openingCashBalance: cashSummary.openingCashBalance,
        cashInflows: cashSummary.cashInflows,
        cashOutflows: cashSummary.cashOutflows,
        theoreticalCashBalance: cashSummary.theoreticalCashBalance,
        countedCashBalance: countedCash,
        varianceJustification: varianceJustif,
        waveTotal: cashSummary.waveTotal,
        orangeTotal: cashSummary.orangeTotal,
        mtnTotal: cashSummary.mtnTotal,
        moovTotal: cashSummary.moovTotal,
        transferTotal: cashSummary.transferTotal,
        checkTotal: cashSummary.checkTotal,
      });
      setClosingMsg(`Clôture ${created.reference} enregistrée définitivement.`);
      setClosingStartDate(created.closingDate);
      setClosingStartEdited(false);
      setOpeningCash(created.countedCashBalance);
      setOpeningCashEdited(false);
      setCountedCash(0);
      setVarianceJustif('');
    } catch (err) {
      setClosingError(err instanceof Error ? err.message : 'Erreur de clôture.');
    } finally {
      setSubmittingClosing(false);
    }
  };

  const periodicSummary = useMemo(
    () =>
      computePeriodicTreasurySummary({
        period: selectedTreasuryPeriod,
        openingBalanceOverride: treasuryOpeningEdited ? treasuryOpeningInput : undefined,
        closings: cashClosings,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [
      selectedTreasuryPeriod,
      treasuryOpeningEdited,
      treasuryOpeningInput,
      cashClosings,
      payments,
      otherRevenues,
      expenses,
      refunds,
    ]
  );

  useEffect(() => {
    if (!treasuryDeclaredTouched && !periodicSummary.closedRecord) {
      setTreasuryDeclaredBalance(Math.max(0, periodicSummary.theoreticalClosingBalance));
    }
  }, [periodicSummary.theoreticalClosingBalance, periodicSummary.closedRecord, treasuryDeclaredTouched]);

  const handleConfirmPeriodicTreasuryClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTreasury || periodicSummary.closedRecord) return;
    setTreasuryError(null);
    setTreasuryMsg(null);
    setSubmittingTreasury(true);
    try {
      const created = await createCashClosing({
        closingDate: selectedTreasuryPeriod.endDate,
        closingScope: 'tresorerie_globale',
        periodKey: selectedTreasuryPeriod.key,
        periodStartDate: selectedTreasuryPeriod.startDate,
        periodEndDate: selectedTreasuryPeriod.endDate,
        totalInflows: periodicSummary.totalInflows,
        totalOutflows: periodicSummary.totalOutflows,
        openingCashBalance: periodicSummary.openingBalance,
        cashInflows: periodicSummary.totalInflows,
        cashOutflows: periodicSummary.totalOutflows,
        theoreticalCashBalance: periodicSummary.theoreticalClosingBalance,
        countedCashBalance: treasuryDeclaredBalance,
        varianceJustification: treasuryVarianceJustif,
        waveTotal: 0,
        orangeTotal: 0,
        mtnTotal: 0,
        moovTotal: 0,
        transferTotal: 0,
        checkTotal: 0,
      });
      setTreasuryMsg(
        `Trésorerie ${created.reference} clôturée définitivement pour la période ${selectedTreasuryPeriod.label}.`
      );
      setTreasuryVarianceJustif('');
      setTreasuryDeclaredTouched(false);
    } catch (err) {
      setTreasuryError(err instanceof Error ? err.message : 'Erreur lors de la clôture périodique.');
    } finally {
      setSubmittingTreasury(false);
    }
  };

  const periodicDivergence = useMemo(
    () => computeTreasuryPeriodDivergence(periodicSummary),
    [periodicSummary]
  );

  const closedPeriodForPayDate = useMemo(
    () => findClosedTreasuryPeriodForDate(payDate, cashClosings),
    [payDate, cashClosings]
  );

  const closedPeriodForEntryDate = useMemo(
    () => findClosedTreasuryPeriodForDate(entryDate, cashClosings),
    [entryDate, cashClosings]
  );

  const consistencyReport = useMemo(
    () =>
      runConsistencyChecks({
        students,
        groups,
        groupSeats,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        expenses,
        otherRevenues,
        cashClosings,
        paymentPromises,
        financialAdjustments,
        offlineQueue,
      }),
    [
      students,
      groups,
      groupSeats,
      invoices,
      payments,
      paymentAllocations,
      refunds,
      expenses,
      otherRevenues,
      cashClosings,
      paymentPromises,
      financialAdjustments,
      offlineQueue,
    ]
  );

  const consistencyBadgeCount =
    consistencyReport.criticalCount + consistencyReport.warningCount;

  const allUnpaidStudents = useMemo(() => {
    return students
      .map((s) => {
        const standing = evaluateStudentDebtStanding(
          invoicesByStudentId.get(s.id) || [],
          today,
          lateDays,
          suspensionDays
        );
        const approachingInvoices = standing.unpaidInvoices.filter((inv) =>
          isInvoiceApproachingDue(inv, today)
        );
        return {
          student: s,
          standing,
          approachingInvoices,
        };
      })
      .filter((x) => x.standing.totalBalanceDue > 0)
      .sort((a, b) => b.standing.totalBalanceDue - a.standing.totalBalanceDue);
  }, [students, invoicesByStudentId, today, lateDays, suspensionDays]);

  const approachingStudents = useMemo(
    () => allUnpaidStudents.filter((x) => x.approachingInvoices.length > 0),
    [allUnpaidStudents]
  );

  const filteredUnpaidStudents = useMemo(() => {
    let base = allUnpaidStudents;
    if (unpaidFilter === 'a_signaler') {
      base = approachingStudents;
    } else if (unpaidFilter === 'en_retard') {
      base = allUnpaidStudents.filter((x) => x.standing.isLate && !x.standing.shouldBeSuspended);
    } else if (unpaidFilter === 'suspendus') {
      base = allUnpaidStudents.filter((x) => x.standing.shouldBeSuspended);
    }

    const q = unpaidSearch.trim().toLowerCase();
    if (q) {
      base = base.filter(({ student, standing }) => {
        const matchStudent = `${student.firstName} ${student.lastName} ${student.matricule} ${student.guardianName} ${student.guardianPhone}`
          .toLowerCase()
          .includes(q);
        const matchInvoice = standing.unpaidInvoices.some((inv) =>
          inv.invoiceNumber.toLowerCase().includes(q)
        );
        return matchStudent || matchInvoice;
      });
    }

    if (focusedStudentId) {
      const idx = base.findIndex((x) => x.student.id === focusedStudentId);
      if (idx > 0) {
        const target = base[idx];
        base = [target, ...base.slice(0, idx), ...base.slice(idx + 1)];
      }
    }

    return base;
  }, [allUnpaidStudents, approachingStudents, unpaidFilter, unpaidSearch, focusedStudentId]);

  const latestReminderByStudentId = useMemo(() => {
    const map = new Map<string, (typeof parentReminders)[number]>();
    const sorted = [...parentReminders].sort((a, b) =>
      b.reminderDateTimeAbidjan.localeCompare(a.reminderDateTimeAbidjan)
    );
    for (const r of sorted) {
      if (!map.has(r.studentId)) {
        map.set(r.studentId, r);
      }
    }
    return map;
  }, [parentReminders]);

  const promisesByStudentId = useMemo(() => {
    const map = new Map<string, PaymentPromise[]>();
    const sorted = [...paymentPromises].sort((a, b) => b.promisedDate.localeCompare(a.promisedDate));
    for (const p of sorted) {
      const list = map.get(p.studentId);
      if (list) list.push(p);
      else map.set(p.studentId, [p]);
    }
    return map;
  }, [paymentPromises]);

  const promiseHistoryByPromiseId = useMemo(() => {
    const map = new Map<string, (typeof paymentPromiseHistory)[number][]>();
    for (const h of paymentPromiseHistory) {
      const list = map.get(h.promiseId);
      if (list) list.push(h);
      else map.set(h.promiseId, [h]);
    }
    return map;
  }, [paymentPromiseHistory]);

  const dueOrOverduePromisesCount = useMemo(
    () =>
      paymentPromises.filter((p) => {
        const eff = getEffectivePromiseStatus(p, today);
        return eff === 'echue' || (eff === 'a_venir' && p.promisedDate === today);
      }).length,
    [paymentPromises, today]
  );

  const familiesWithDebt = useMemo(() => {
    const standingMap = new Map(allUnpaidStudents.map((x) => [x.student.id, x.standing]));
    return multiStudentFamilies
      .map((fam) => {
        const members = fam.students
          .map((s) => ({ student: s, standing: standingMap.get(s.id) }))
          .filter(
            (m): m is { student: (typeof fam.students)[number]; standing: NonNullable<typeof m.standing> } =>
              Boolean(m.standing && m.standing.totalBalanceDue > 0)
          );
        const totalDue = members.reduce((acc, m) => acc + m.standing.totalBalanceDue, 0);
        return { family: fam, members, totalDue };
      })
      .filter((x) => x.members.length >= 2 && x.totalDue > 0);
  }, [multiStudentFamilies, allUnpaidStudents]);

  const handleCopyBatchApproaching = async () => {
    if (approachingStudents.length === 0) return;
    const lines = approachingStudents.map(({ student, approachingInvoices }) => {
      const inv = approachingInvoices[0];
      return `- ${student.firstName} ${student.lastName} (${student.matricule}) · Tuteur : ${student.guardianName} (${student.guardianPhone}) · Fin cycle le ${formatDateFr(inv.cycleEndDate)} : ${formatFCFA(inv.remainingAmount)}`;
    });
    const text = `Parents à signaler — Échéances J-${leadDays} (${formatDateFr(today)}) :\n${lines.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBatchList(true);
      setTimeout(() => setCopiedBatchList(false), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const buildFamilyDebtMessage = (item: (typeof familiesWithDebt)[number]) => {
    const lines: string[] = [];
    for (const m of item.members) {
      lines.push(
        `• ${m.student.firstName} ${m.student.lastName} (${m.student.level}) : ${formatFCFA(m.standing.totalBalanceDue)}`
      );
      for (const inv of m.standing.unpaidInvoices) {
        lines.push(
          `   - ${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
        );
      }
    }
    return `Bonjour ${item.family.guardianName || 'cher parent'},\nRécapitulatif fratrie ${centerSettings?.centerName || 'CAP SAVOIR'} :\n${lines.join('\n')}\nTotal foyer à régler : ${formatFCFA(item.totalDue)}.\nMerci par avance.`;
  };

  const handleCopyFamilyDebtNotice = async (item: (typeof familiesWithDebt)[number]) => {
    const text = buildFamilyDebtMessage(item);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFamilyKey(item.family.familyKey);
      setTimeout(() => setCopiedFamilyKey(null), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const handleSaveInlineReminder = async (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    if (!remSummary.trim()) return;
    setRemSaving(true);
    try {
      await recordParentReminder({
        studentId: student.id,
        invoiceIds: standing.unpaidInvoices.map((i) => i.id),
        channel: remChannel,
        kind: remKind,
        summary: remSummary,
      });
      setRemFormStudentId(null);
      setRemSummary('');
      setBillingSyncMsg(`Relance enregistrée pour ${student.firstName} ${student.lastName}.`);
    } catch (err) {
      setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur d’enregistrement de la relance.');
    } finally {
      setRemSaving(false);
    }
  };

  const handleSaveInlinePromise = async (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    if (promSaving || promAmount < 1 || !promDate) return;
    setPromSaving(true);
    try {
      await createPaymentPromise({
        studentId: student.id,
        invoiceId: standing.unpaidInvoices[0]?.id,
        promisedAmount: promAmount,
        promisedDate: promDate,
        note: promNote,
      });
      setPromFormStudentId(null);
      setPromNote('');
      setBillingSyncMsg(
        `Promesse enregistrée pour ${student.firstName} ${student.lastName} (${formatFCFA(promAmount)} le ${formatDateFr(promDate)}).`
      );
    } catch (err) {
      setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur d’enregistrement de la promesse.');
    } finally {
      setPromSaving(false);
    }
  };

  const handleUpdatePromiseStatus = async (
    promiseId: string,
    status: PaymentPromiseStatus
  ) => {
    setEditPromSaving(true);
    try {
      await updatePaymentPromise({ promiseId, status });
      setBillingSyncMsg(`Statut de la promesse mis à jour : ${PAYMENT_PROMISE_STATUS_LABELS[status]}.`);
    } catch (err) {
      setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur lors de la mise à jour de la promesse.');
    } finally {
      setEditPromSaving(false);
    }
  };

  const handleSaveRescheduledPromise = async (promiseId: string) => {
    if (editPromSaving || editPromAmount < 1 || !editPromDate) return;
    setEditPromSaving(true);
    try {
      await updatePaymentPromise({
        promiseId,
        status: 'a_venir',
        promisedAmount: editPromAmount,
        promisedDate: editPromDate,
        note: editPromNote,
      });
      setEditingPromiseId(null);
      setBillingSyncMsg(`Promesse mise à jour pour le ${formatDateFr(editPromDate)}.`);
    } catch (err) {
      setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur lors de la modification de la promesse.');
    } finally {
      setEditPromSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Finances"
        subtitle={`${allUnpaidStudents.length} élève(s) avec solde dû`}
        actions={
          <button
            type="button"
            onClick={async () => {
              setBillingSyncMsg(null);
              try {
                const count = await runBillingGenerationForAll();
                setBillingSyncMsg(
                  count > 0
                    ? `${count} nouvelle(s) échéance(s) créée(s).`
                    : 'Toutes les échéances sont à jour.'
                );
              } catch (err) {
                setBillingSyncMsg(
                  err instanceof Error ? err.message : 'Erreur lors de la mise à jour.'
                );
              }
            }}
            className="cs-btn-secondary min-h-[44px] px-4 text-sm"
          >
            Actualiser
          </button>
        }
      />

      {billingSyncMsg && (
        <BannerAlert
          tone={/erreur|bloquée/i.test(billingSyncMsg) ? 'danger' : 'info'}
          onClose={() => setBillingSyncMsg(null)}
        >
          {billingSyncMsg}
        </BannerAlert>
      )}

      <UnderlineTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'encaissements', label: 'Encaisser' },
          { id: 'echeances', label: `Impayés (${allUnpaidStudents.length})` },
          { id: 'depenses', label: 'Dépenses' },
          { id: 'caisse', label: 'Trésorerie' },
          { id: 'synthese', label: 'Synthèse' },
          {
            id: 'coherence',
            label:
              consistencyBadgeCount > 0
                ? `Contrôle (${consistencyBadgeCount})`
                : 'Contrôle',
          },
        ]}
      />

      {/* TAB 1: Encaissements & Reçus */}
      {tab === 'encaissements' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleSubmitPayment} className="lg:col-span-6 cs-panel p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#202A55]">Enregistrer un encaissement</h2>
              {multiStudentFamilies.length > 0 && (
                <SegmentedTabs
                  value={payMode}
                  onChange={(mode) => {
                    setPayMode(mode);
                    setPayError(null);
                    setPaySuccess(null);
                  }}
                  tabs={[
                    { id: 'individuel', label: 'Individuel' },
                    {
                      id: 'fratrie',
                      label: `Fratrie (${multiStudentFamilies.length})`,
                      icon: <Users className="w-3.5 h-3.5" />,
                    },
                  ]}
                />
              )}
            </div>

            {payMode === 'fratrie' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#202A55] mb-1">
                    Famille / Fratrie *
                  </label>
                  <select
                    required
                    value={selectedFamilyKey}
                    onChange={(e) => handleSelectFamily(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  >
                    <option value="">Sélectionner une famille...</option>
                    {multiStudentFamilies.map((f) => (
                      <option key={f.familyKey} value={f.familyKey}>
                        {f.guardianName || f.label} · {f.students.length} enfants ({f.familyCode ? `Code ${f.familyCode}` : f.guardianPhone})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedFamily && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#202A55]">
                        Ventilation par enfant ({selectedFamily.students.length})
                      </span>
                      <span className="font-bold text-[#0C7516] tabular-nums">
                        Total fratrie : {formatFCFA(familyTotalCash)}
                      </span>
                    </div>
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {selectedFamily.students.map((stu) => {
                        const stuInvs = (invoicesByStudentId.get(stu.id) || [])
                          .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
                          .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
                        const stuDue = stuInvs.reduce((acc, i) => acc + i.remainingAmount, 0);
                        const cfg = familyEntriesState[stu.id] || {
                          included: false,
                          cashAmount: 0,
                          invoiceIds: [],
                        };
                        return (
                          <div
                            key={stu.id}
                            className={`rounded-xl border p-3 text-xs space-y-2 transition-colors ${
                              cfg.included
                                ? 'border-[#202A55]/30 bg-[#F0F4FD]'
                                : 'border-[#DFE0E1] bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2 font-semibold text-[#202A55] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={cfg.included}
                                  onChange={(e) =>
                                    setFamilyEntriesState((prev) => ({
                                      ...prev,
                                      [stu.id]: {
                                        ...cfg,
                                        included: e.target.checked,
                                        cashAmount: e.target.checked
                                          ? cfg.cashAmount || stuDue
                                          : cfg.cashAmount,
                                      },
                                    }))
                                  }
                                  className="w-4 h-4 accent-[#202A55]"
                                />
                                <span>
                                  {stu.firstName} {stu.lastName} ({stu.level})
                                </span>
                              </label>
                              <span className="tabular-nums font-semibold text-[#525B76]">
                                Dû : {formatFCFA(stuDue)}
                              </span>
                            </div>
                            {cfg.included && (
                              <div className="flex items-center justify-between gap-2 pl-6">
                                <span className="text-[11px] text-[#525B76]">
                                  {stuInvs.length > 0
                                    ? `${stuInvs.length} échéance(s) ouverte(s)`
                                    : 'Avance (crédit élève)'}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  value={cfg.cashAmount}
                                  onChange={(e) =>
                                    setFamilyEntriesState((prev) => ({
                                      ...prev,
                                      [stu.id]: {
                                        ...cfg,
                                        cashAmount: Math.max(0, Number(e.target.value)),
                                      },
                                    }))
                                  }
                                  className="cs-input w-32 min-h-[40px] px-2 text-right font-bold tabular-nums bg-white"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-[#202A55] mb-1">Élève *</label>
                  <select
                    required
                    value={selectedStudentId}
                    onChange={(e) => handleSelectStudent(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  >
                    <option value="">Sélectionner un élève...</option>
                    {students
                      .filter((s) => s.status !== 'preinscrit')
                      .sort((a, b) => a.lastName.localeCompare(b.lastName))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.lastName.toUpperCase()} {s.firstName} ({s.matricule} · {s.level})
                        </option>
                      ))}
                  </select>
                </div>

                {selectedStudentId && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#202A55]">
                        Choisissez les échéances à régler ({studentUnpaidInvoices.length})
                      </span>
                      {studentAvailableCredit > 0 && (
                        <span className="font-semibold text-[#0C7516] tabular-nums">
                          Crédit disponible : {formatFCFA(studentAvailableCredit)}
                        </span>
                      )}
                    </div>

                    {studentUnpaidInvoices.length === 0 ? (
                      <p className="text-xs text-[#525B76] cs-inset p-3">
                        Aucune échéance impayée. Tout versement générera un crédit élève disponible pour ses prochains cycles.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] text-[#525B76]">
                          <span>
                            {manualAllocMode
                              ? 'Répartition manuelle activée'
                              : 'Répartition automatique FIFO selon le montant versé'}
                          </span>
                          {manualAllocMode && (
                            <button
                              type="button"
                              onClick={() => setManualAllocMode(false)}
                              className="font-semibold text-[#202A55] underline cursor-pointer"
                            >
                              Répartir auto (FIFO)
                            </button>
                          )}
                        </div>
                        <div className="space-y-2 max-h-60 overflow-y-auto">
                          {studentUnpaidInvoices.map((inv) => {
                            const delinq = evaluateInvoiceDelinquency(inv, today, lateDays, suspensionDays);
                            const approaching = isInvoiceApproachingDue(inv, today);
                            const isChecked = selectedInvoiceIds.includes(inv.id);
                            const allocated = allocInputs[inv.id] || 0;
                            return (
                              <div
                                key={inv.id}
                                className={`rounded-xl border p-3 text-xs space-y-2 transition-colors ${
                                  isChecked
                                    ? 'border-[#202A55]/30 bg-[#F0F4FD]'
                                    : 'border-[#DFE0E1] bg-white'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <label className="flex items-center gap-2 font-semibold text-[#202A55] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => toggleInvoiceAllocation(inv.id)}
                                      className="w-4 h-4 accent-[#202A55]"
                                    />
                                    <span>
                                      {inv.invoiceNumber} · Créée {formatDateFr(inv.generatedDate)} ({formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)})
                                      {inv.amountPaid > 0 ? ' (complément)' : ''}
                                    </span>
                                  </label>
                                  <span className="tabular-nums font-bold text-[#B84A00] shrink-0">
                                    Reste : {formatFCFA(inv.remainingAmount)}
                                  </span>
                                </div>

                                <div className="flex items-center justify-between gap-3 pl-6">
                                  <span className={approaching ? 'font-semibold text-[#B84A00]' : 'text-[#525B76]'}>
                                    {delinq.isSuspensionTrigger
                                      ? `Suspension J+${delinq.daysSinceGeneration}`
                                      : delinq.isLate
                                        ? `En retard (fin cycle dépassée)`
                                        : approaching
                                          ? `Signal J-${leadDays} · Fin cycle le ${formatDateFr(inv.cycleEndDate)}`
                                          : `Dans le délai`}
                                  </span>
                                  {isChecked && (
                                    <input
                                      type="number"
                                      min={0}
                                      max={inv.remainingAmount}
                                      value={allocated}
                                      onChange={(e) => {
                                        setManualAllocMode(true);
                                        setAllocInputs((prev) => ({
                                          ...prev,
                                          [inv.id]: Math.min(inv.remainingAmount, Math.max(0, Number(e.target.value))),
                                        }));
                                      }}
                                      className="cs-input w-32 min-h-[40px] px-2 text-right font-semibold tabular-nums bg-white"
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {payMode === 'individuel' && (
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Montant réellement encaissé (FCFA) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={cashReceived}
                    onChange={(e) => setCashReceived(Math.max(0, Number(e.target.value)))}
                    className="cs-input w-full min-h-[44px] px-3 text-sm font-bold tabular-nums"
                  />
                </div>
              )}
              {payMode === 'individuel' && studentAvailableCredit > 0 && (
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Crédit élève appliqué (max {formatFCFA(studentAvailableCredit)})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={studentAvailableCredit}
                    value={creditToUse}
                    onChange={(e) =>
                      setCreditToUse(Math.min(studentAvailableCredit, Math.max(0, Number(e.target.value))))
                    }
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Mode de paiement *</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                >
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Date de paiement</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
                {closedPeriodForPayDate && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-700">
                    Période clôturée ({closedPeriodForPayDate.reference}) : choisissez une date ouverte.
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">
                  Référence externe (Wave / OM / Moov / Chèque)
                </label>
                <input
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  placeholder="Optionnel"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">
                  N° reçu cahier physique (optionnel)
                </label>
                <input
                  maxLength={60}
                  value={paperReceipt}
                  onChange={(e) => setPaperReceipt(e.target.value)}
                  placeholder="Ex. CAH-0142"
                  className="cs-input w-full min-h-[44px] px-3 text-sm font-mono"
                />
              </div>
              <div className={payMode === 'individuel' && studentAvailableCredit > 0 ? '' : 'sm:col-span-2'}>
                <label className="block font-semibold text-[#202A55] mb-1">Notes</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
            </div>

            {payMode === 'individuel' && selectedStudentId && indivPreview.totalEntered > 0 && (
              <div className="cs-info-box px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between text-[#202A55]">
                  <span>Ventilation sur {indivPreview.selectedCount} échéance(s)</span>
                  <strong className="tabular-nums text-[#202A55]">{formatFCFA(indivPreview.allocatedTotal)}</strong>
                </div>
                {indivPreview.surplusToCredit > 0 && (
                  <div className="flex items-center justify-between text-[#0C7516]">
                    <span>Trop-perçu / avance crédit élève</span>
                    <strong className="tabular-nums">+{formatFCFA(indivPreview.surplusToCredit)}</strong>
                  </div>
                )}
              </div>
            )}

            {payMode === 'individuel' &&
              indivPreview.allocatedTotal > indivPreview.totalEntered && (
                <BannerAlert tone="danger">
                  <strong>Affectation supérieure aux fonds :</strong> le total affecté ({formatFCFA(indivPreview.allocatedTotal)}) dépasse le montant versé + crédit ({formatFCFA(indivPreview.totalEntered)}). Cliquez sur « Répartir auto (FIFO) » ou ajustez les montants.
                </BannerAlert>
              )}

            {payMode === 'individuel' &&
              studentUnpaidInvoices.length > 0 &&
              indivPreview.totalEntered > 0 &&
              indivPreview.allocatedTotal === 0 && (
                <BannerAlert tone="warning">
                  <strong>Attention :</strong> aucune échéance ouverte n’est cochée. La totalité du versement ({formatFCFA(indivPreview.totalEntered)}) sera enregistrée en crédit élève sans solder les factures ci-dessus.
                </BannerAlert>
              )}

            {isCashPayInClosedPeriod && (
              <BannerAlert tone="warning">
                <strong>Période clôturée :</strong> la date choisie ({formatDateFr(payDate)}) est antérieure ou égale à la dernière clôture de caisse ({formatDateFr(lastClosingDate)}). Pour un encaissement espèces du jour, vérifiez la date sélectionnée.
              </BannerAlert>
            )}

            {payError && <BannerAlert tone="danger">{payError}</BannerAlert>}
            {paySuccess && <BannerAlert tone="success">{paySuccess}</BannerAlert>}

            <button
              type="submit"
              disabled={submittingPay}
              className="cs-btn-cta w-full min-h-[48px] text-sm"
            >
              {submittingPay ? 'Validation...' : 'Valider l’encaissement et générer le reçu'}
            </button>
          </form>

          {/* Payment History */}
          <SectionCard
            className="lg:col-span-6"
            title={`Journal des encaissements (${filteredPayments.length}${
              filteredPayments.length !== payments.length ? ` / ${payments.length}` : ''
            })`}
            icon={<Receipt className="w-4 h-4" />}
          >
            {payments.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2 mb-4">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#525B76]/60 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={paymentSearch}
                    onChange={(e) => setPaymentSearch(e.target.value)}
                    placeholder="Reçu, n° cahier, nom élève ou matricule..."
                    className="cs-input w-full min-h-[44px] pl-9 pr-2.5 text-xs"
                  />
                </div>
                <select
                  value={paymentMethodFilter}
                  onChange={(e) => setPaymentMethodFilter(e.target.value as PaymentMethod | 'ALL')}
                  className="cs-input min-h-[44px] px-3 text-xs font-medium"
                >
                  <option value="ALL">Tous modes</option>
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {filteredPayments.length === 0 ? (
              <EmptyState
                icon={<Receipt className="w-5 h-5" />}
                title={
                  payments.length === 0
                    ? 'Aucun paiement enregistré pour l’instant'
                    : 'Aucun encaissement ne correspond à la recherche'
                }
              />
            ) : (
              <div className="divide-y divide-[#DFE0E1]/70 max-h-[560px] overflow-y-auto">
                {filteredPayments.map((p) => {
                  const stu = studentById.get(p.studentId);
                  const maxRef = getMaxRefundableAmount(p, refunds);
                  return (
                    <div key={p.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-[#202A55]">
                              {p.receiptNumber}
                            </span>
                            <span className="text-[#525B76]">
                              · {p.paymentType === 'complementaire' ? 'Complément' : 'Initial'}
                            </span>
                            {p.pendingServer && (
                              <span className="inline-flex items-center gap-1 text-[#B84A00] font-semibold">
                                · <Clock className="w-3 h-3 text-[#F47214]" /> En attente serveur
                              </span>
                            )}
                            {p.status === 'annule' && (
                              <span className="text-rose-700 font-semibold">
                                · Annulé (écriture corrective)
                              </span>
                            )}
                          </div>
                          <p className="text-[#202A55] font-semibold mt-0.5">
                            {stu ? `${stu.firstName} ${stu.lastName} (${stu.matricule})` : p.studentId}
                          </p>
                          <p className="text-[#525B76] tabular-nums">
                            {formatDateFr(p.paymentDate)} · {PAYMENT_METHOD_LABELS[p.method]}
                            {p.paperReceipt ? ` · Cahier ${p.paperReceipt}` : ''}
                            {p.refundedAmount > 0 ? ` · Remboursé : ${formatFCFA(p.refundedAmount)}` : ''}
                          </p>
                        </div>
                        <span className="text-sm font-bold text-[#0C7516] tabular-nums shrink-0">
                          {formatFCFA(p.amountCashReceived)}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setReceiptRefund(null);
                            setReceiptFamilyBatch([]);
                            setReceiptPayment(p);
                            setReceiptReprint(true);
                          }}
                          className="cs-btn-secondary min-h-[44px] sm:min-h-[40px] px-3 text-xs"
                        >
                          <Printer className="w-3.5 h-3.5" /> Réimprimer (Duplicata)
                        </button>

                        {p.status === 'valide' && !p.pendingServer && maxRef > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTargetPayment(p);
                              setRefundAmount(maxRef);
                              setRefundMethod(p.method);
                              setRefundReason('');
                              setRefundError(null);
                            }}
                            className="cs-btn min-h-[40px] border border-[#F47214]/45 bg-[#F47214]/10 px-3 text-xs text-[#202A55] hover:bg-[#F47214]/18"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#B84A00]" /> Rembourser
                          </button>
                        )}

                        {p.status === 'valide' && !p.pendingServer && (
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustPostClosingConfirmed(false);
                              setAdjustError(null);
                              setAdjustTarget({
                                collection: 'payments',
                                id: p.id,
                                label: `Annulation du reçu ${p.receiptNumber}`,
                                entryDate: p.paymentDate,
                              });
                            }}
                            className="cs-btn-danger min-h-[40px] px-3 text-xs"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" /> Écriture corrective
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* TAB 2: Échéances, Retards & Suspensions */}
      {tab === 'echeances' && (
        <SectionCard
          title="Suivi des échéances et retards"
          subtitle={`Échéances à signaler (J-${leadDays}), retards (J+${lateDays}) et suspensions (J+${suspensionDays}).`}
          icon={<BellRing className="w-4 h-4" />}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {filteredUnpaidStudents.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const filterLabels: Record<UnpaidFilter, string> = {
                      tous: 'Tous les élèves avec solde dû',
                      a_signaler: `Échéances J-${leadDays} à signaler`,
                      en_retard: 'Élèves en retard',
                      suspendus: 'Élèves en suspension',
                    };
                    const html = buildOverdueListPrintHtml({
                      rows: filteredUnpaidStudents.map(({ student, standing }) => ({
                        student,
                        groupCode: groupById.get(student.groupId)?.code,
                        unpaidCount: standing.unpaidInvoices.length,
                        totalBalanceDue: standing.totalBalanceDue,
                        isLate: standing.isLate,
                        shouldBeSuspended: standing.shouldBeSuspended,
                        oldestDueDate: [...standing.unpaidInvoices]
                          .sort((a, b) => a.cycleEndDate.localeCompare(b.cycleEndDate))[0]
                          ?.cycleEndDate,
                      })),
                      centerSettings,
                      generatedAtAbidjan: getCurrentAbidjanDateTime(),
                      filterLabel: filterLabels[unpaidFilter],
                    });
                    printHtmlViaIframe(html);
                  }}
                  className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimer les impayés ({filteredUnpaidStudents.length})
                </button>
              )}
              {approachingStudents.length > 0 && (
                <button
                  type="button"
                  onClick={handleCopyBatchApproaching}
                  className="cs-btn min-h-[44px] border border-[#F47214]/45 bg-[#F47214]/10 px-3.5 text-xs text-[#202A55] hover:bg-[#F47214]/18"
                >
                  <BellRing className="w-3.5 h-3.5 text-[#B84A00]" />
                  {copiedBatchList
                    ? 'Liste à signaler copiée !'
                    : `Copier la liste à signaler (${approachingStudents.length})`}
                </button>
              )}
            </div>
          }
          bodyClassName="space-y-4"
        >
          {familiesWithDebt.length > 0 && (
            <div className="cs-info-box p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-[#202A55]">
                <Users className="w-4 h-4 text-[#202A55]" />
                Fratries / familles avec solde dû ({familiesWithDebt.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {familiesWithDebt.map((item) => {
                  const famWaHref = buildWhatsAppUrl(item.family.guardianPhone, buildFamilyDebtMessage(item));
                  return (
                    <div
                      key={item.family.familyKey}
                      className="rounded-xl border border-[#DFE0E1] bg-white px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[#202A55] truncate">
                          {item.family.guardianName || item.family.label} · {item.members.length} enfants
                        </p>
                        <p className="text-[11px] text-[#525B76] truncate">
                          {item.members.map((m) => m.student.firstName).join(', ')}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span className="font-bold text-[#B84A00] tabular-nums mr-1">
                          {formatFCFA(item.totalDue)}
                        </span>
                        {famWaHref && (
                          <a
                            href={famWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cs-btn min-h-[40px] px-2.5 border border-[#0C7516]/30 bg-[#0C7516]/10 text-[11px] text-[#202A55] hover:bg-[#0C7516]/15"
                          >
                            <MessageCircle className="w-3 h-3 text-[#0C7516]" />
                            WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyFamilyDebtNotice(item)}
                          className="cs-btn-secondary min-h-[40px] px-2.5 text-[11px]"
                        >
                          {copiedFamilyKey === item.family.familyKey ? 'Copié !' : 'Copier'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPayMode('fratrie');
                            handleSelectFamily(item.family.familyKey);
                            setTab('encaissements');
                          }}
                          className="cs-btn-primary min-h-[40px] px-3 text-[11px]"
                        >
                          Encaisser
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="overflow-x-auto no-scrollbar pb-1">
              <SegmentedTabs
                value={unpaidFilter}
                onChange={setUnpaidFilter}
                tabs={[
                  { id: 'tous', label: `Tous (${allUnpaidStudents.length})` },
                  { id: 'a_signaler', label: `À signaler J-${leadDays} (${approachingStudents.length})` },
                  {
                    id: 'en_retard',
                    label: `En retard (${allUnpaidStudents.filter((x) => x.standing.isLate && !x.standing.shouldBeSuspended).length})`,
                  },
                  {
                    id: 'suspendus',
                    label: `Suspendus (${allUnpaidStudents.filter((x) => x.standing.shouldBeSuspended).length})`,
                  },
                ]}
              />
            </div>

            <div className="relative sm:w-64">
              <Search className="w-4 h-4 text-[#525B76]/60 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={unpaidSearch}
                onChange={(e) => setUnpaidSearch(e.target.value)}
                placeholder="Élève, matricule, n° échéance..."
                className="cs-input w-full min-h-[44px] pl-9 pr-2.5 text-xs"
              />
            </div>
          </div>

          {focusedStudentId && (
            <div className="rounded-xl border border-[#F47214]/45 bg-[#F47214]/10 px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#202A55]">
                Échéance ciblée mise en avant ci-dessous.
              </span>
              <button
                type="button"
                onClick={() => setFocusedStudentId(null)}
                className="font-bold text-[#B84A00] hover:underline cursor-pointer"
              >
                Effacer la sélection
              </button>
            </div>
          )}

          {dueOrOverduePromisesCount > 0 && (
            <div className="mb-3 rounded-xl border border-[#F47214]/40 bg-[#F47214]/10 px-3.5 py-2.5 flex items-center gap-2 text-xs font-semibold text-[#B84A00]">
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span>
                {dueOrOverduePromisesCount} promesse(s) de paiement attendue(s) aujourd’hui ou échue(s) à vérifier ci-dessous.
              </span>
            </div>
          )}

          {filteredUnpaidStudents.length === 0 ? (
            <EmptyState
              tone="success"
              icon={<CheckCircle2 className="w-6 h-6" />}
              title={
                allUnpaidStudents.length === 0
                  ? 'Tous les élèves sont actuellement à jour de leurs échéances'
                  : 'Aucun élève ne correspond à ce filtre'
              }
              action={
                allUnpaidStudents.length > 0 && (unpaidFilter !== 'tous' || unpaidSearch) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setUnpaidFilter('tous');
                      setUnpaidSearch('');
                    }}
                    className="cs-btn-secondary min-h-[44px] px-4 text-xs"
                  >
                    Afficher toutes les échéances dues
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70">
              {filteredUnpaidStudents.map(({ student, standing, approachingInvoices }) => {
                const lastRem = latestReminderByStudentId.get(student.id);
                const isRemOpen = remFormStudentId === student.id;
                const isPromOpen = promFormStudentId === student.id;
                const isFocused = focusedStudentId === student.id;
                const studentPromises = promisesByStudentId.get(student.id) || [];
                const activePromise =
                  studentPromises.find((p) => {
                    const eff = getEffectivePromiseStatus(p, today);
                    return eff === 'a_venir' || eff === 'echue';
                  }) || studentPromises[0];
                const activePromiseEffStatus = activePromise
                  ? getEffectivePromiseStatus(activePromise, today)
                  : null;
                const stuWaHref = buildWhatsAppUrl(
                  student.guardianPhone,
                  buildStudentReminderMessage(student, standing)
                );
                const initials =
                  `${(student.firstName || '').charAt(0).toUpperCase()}${(student.lastName || '').charAt(0).toUpperCase()}` ||
                  'CS';
                return (
                  <div
                    key={student.id}
                    className={`py-4 first:pt-0 last:pb-0 space-y-3 ${
                      isFocused ? 'rounded-xl bg-[#F47214]/8 ring-2 ring-[#F47214]/55 px-3 -mx-3' : ''
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#202A55] flex items-center justify-center text-xs font-extrabold shrink-0 mt-0.5">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-[#202A55]">
                              {student.firstName} {student.lastName}
                            </span>
                            <span className="text-xs font-mono text-[#525B76]">{student.matricule}</span>
                            {standing.shouldBeSuspended && (
                              <span className="text-[11px] font-semibold text-rose-700">
                                · Suspension déclenchée ({standing.suspensionTriggerInvoices.length} échéance(s))
                              </span>
                            )}
                            {!standing.shouldBeSuspended && standing.isLate && (
                              <span className="text-[11px] font-semibold text-[#B84A00]">
                                · En retard
                              </span>
                            )}
                            {approachingInvoices.length > 0 && (
                              <span className="text-[11px] font-bold text-[#B84A00] inline-flex items-center gap-1">
                                · <BellRing className="w-3 h-3 text-[#F47214]" />
                                Signal J-{leadDays}
                              </span>
                            )}
                            {lastRem && (
                              <span className="text-[11px] font-medium text-[#0C7516]">
                                · Relancé le {formatDateFr(lastRem.reminderDate)} ({lastRem.channel})
                              </span>
                            )}
                            {activePromise && activePromiseEffStatus && (
                              <span
                                className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                  activePromiseEffStatus === 'echue'
                                    ? 'text-rose-700'
                                    : activePromiseEffStatus === 'respectee'
                                      ? 'text-[#0C7516]'
                                      : activePromiseEffStatus === 'annulee'
                                        ? 'text-[#525B76]/70'
                                        : 'text-[#202A55]'
                                }`}
                              >
                                · <CalendarClock className="w-3 h-3" />
                                Promesse le {formatDateFr(activePromise.promisedDate)} ({formatFCFA(activePromise.promisedAmount)} · {PAYMENT_PROMISE_STATUS_LABELS[activePromiseEffStatus]})
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#525B76] mt-0.5">
                            Tuteur : {student.guardianName} ({student.guardianPhone})
                          </p>
                          <div className="mt-2 space-y-1 text-xs">
                            {standing.unpaidInvoices.map((inv) => {
                              const d = evaluateInvoiceDelinquency(inv, today, lateDays, suspensionDays);
                              const approaching = isInvoiceApproachingDue(inv, today);
                              const daysLeft = diffDaysIso(today, inv.cycleEndDate);
                              return (
                                <div
                                  key={inv.id}
                                  className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums ${
                                    d.isSuspensionTrigger
                                      ? 'text-rose-700 font-medium'
                                      : d.isLate || approaching
                                        ? 'text-[#B84A00] font-medium'
                                        : 'text-[#525B76]'
                                  }`}
                                >
                                  <span className="font-mono font-semibold">{inv.invoiceNumber}</span>
                                  <span>·</span>
                                  <span>
                                    Cycle {formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)}
                                  </span>
                                  <span>·</span>
                                  <span className="font-bold">{formatFCFA(inv.remainingAmount)}</span>
                                  <span className="text-[11px] opacity-85">
                                    {approaching ? `(Fin dans ${daysLeft} j)` : `(J+${d.daysSinceGeneration})`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-base font-bold text-[#B84A00] tabular-nums mr-1">
                          {formatFCFA(standing.totalBalanceDue)}
                        </span>
                        {stuWaHref && (
                          <a
                            href={stuWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cs-btn min-h-[44px] border border-[#0C7516]/30 bg-[#0C7516]/10 px-3 text-xs text-[#202A55] hover:bg-[#0C7516]/15"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-[#0C7516]" />
                            WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyStudentReminder(student, standing)}
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedStudentId === student.id
                            ? 'Copié !'
                            : approachingInvoices.length > 0 && !standing.isLate
                              ? 'Copier avis'
                              : 'Copier rappel'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isPromOpen) {
                              setPromFormStudentId(null);
                            } else {
                              setRemFormStudentId(null);
                              setPromFormStudentId(student.id);
                              setPromAmount(standing.totalBalanceDue);
                              setPromDate(today);
                              setPromNote('');
                            }
                          }}
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          Promesse
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isRemOpen) {
                              setRemFormStudentId(null);
                            } else {
                              setPromFormStudentId(null);
                              setRemFormStudentId(student.id);
                              setRemKind(
                                standing.shouldBeSuspended
                                  ? 'suspension'
                                  : standing.isLate
                                    ? 'retard'
                                    : 'pre_echeance'
                              );
                              setRemSummary(
                                approachingInvoices.length > 0 && !standing.isLate
                                  ? `Avis J-${leadDays} transmis à ${student.guardianName}`
                                  : `Relance effectuée auprès de ${student.guardianName}`
                              );
                            }
                          }}
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Journaliser
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectStudent(student.id);
                            setTab('encaissements');
                          }}
                          className="cs-btn-cta min-h-[44px] px-3.5 text-xs"
                        >
                          Encaisser
                        </button>
                      </div>
                    </div>

                    {isPromOpen && (
                      <div className="cs-inset p-3.5 space-y-3 text-xs">
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            value={promAmount || ''}
                            onChange={(e) => setPromAmount(Number(e.target.value))}
                            placeholder="Montant promis (FCFA)"
                            className="cs-input min-h-[44px] px-3 w-full sm:w-40 tabular-nums"
                          />
                          <input
                            type="date"
                            value={promDate}
                            onChange={(e) => setPromDate(e.target.value)}
                            className="cs-input min-h-[44px] px-3"
                          />
                          <input
                            value={promNote}
                            onChange={(e) => setPromNote(e.target.value)}
                            placeholder="Note facultative (ex. Papa passe samedi matin)"
                            className="cs-input flex-1 min-h-[44px] px-3"
                          />
                          <button
                            type="button"
                            disabled={promSaving || promAmount < 1 || !promDate}
                            onClick={() => handleSaveInlinePromise(student, standing)}
                            className="cs-btn-primary min-h-[44px] px-3.5"
                          >
                            {promSaving ? 'Enregistrement...' : 'Créer promesse'}
                          </button>
                        </div>

                        {studentPromises.length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-[#DFE0E1]">
                            <p className="font-semibold text-[#202A55]">
                              Promesses enregistrées ({studentPromises.length})
                            </p>
                            {studentPromises.map((pr) => {
                              const effStatus = getEffectivePromiseStatus(pr, today);
                              const histList = promiseHistoryByPromiseId.get(pr.id) || [];
                              const isEditingThis = editingPromiseId === pr.id;
                              const isHistOpen = openPromHistoryId === pr.id;
                              return (
                                <div key={pr.id} className="rounded-xl bg-white border border-[#DFE0E1] p-2.5 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <span className="font-bold text-[#202A55] tabular-nums">
                                        {formatDateFr(pr.promisedDate)} · {formatFCFA(pr.promisedAmount)}
                                      </span>
                                      <span
                                        className={`ml-2 font-semibold ${
                                          effStatus === 'echue'
                                            ? 'text-rose-700'
                                            : effStatus === 'respectee'
                                              ? 'text-[#0C7516]'
                                              : effStatus === 'annulee'
                                                ? 'text-[#525B76]/70'
                                                : 'text-[#B84A00]'
                                        }`}
                                      >
                                        {PAYMENT_PROMISE_STATUS_LABELS[effStatus]}
                                      </span>
                                      {pr.note && <p className="text-[#525B76] mt-0.5">{pr.note}</p>}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {(effStatus === 'a_venir' || effStatus === 'echue') && (
                                        <>
                                          <button
                                            type="button"
                                            disabled={editPromSaving}
                                            onClick={() => handleUpdatePromiseStatus(pr.id, 'respectee')}
                                            className="cs-btn-secondary min-h-[34px] px-2.5 text-[11px] text-[#0C7516]"
                                          >
                                            Respectée
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (isEditingThis) {
                                                setEditingPromiseId(null);
                                              } else {
                                                setEditingPromiseId(pr.id);
                                                setEditPromAmount(pr.promisedAmount);
                                                setEditPromDate(pr.promisedDate);
                                                setEditPromNote(pr.note || '');
                                              }
                                            }}
                                            className="cs-btn-secondary min-h-[34px] px-2.5 text-[11px]"
                                          >
                                            Reporter
                                          </button>
                                          <button
                                            type="button"
                                            disabled={editPromSaving}
                                            onClick={() => handleUpdatePromiseStatus(pr.id, 'annulee')}
                                            className="cs-btn-secondary min-h-[34px] px-2.5 text-[11px] text-rose-700"
                                          >
                                            Annuler
                                          </button>
                                        </>
                                      )}
                                      {histList.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => setOpenPromHistoryId(isHistOpen ? null : pr.id)}
                                          className="cs-btn-secondary min-h-[34px] px-2.5 text-[11px]"
                                        >
                                          Historique ({histList.length})
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {isEditingThis && (
                                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#DFE0E1]/70">
                                      <input
                                        type="number"
                                        min={1}
                                        value={editPromAmount || ''}
                                        onChange={(e) => setEditPromAmount(Number(e.target.value))}
                                        className="cs-input min-h-[38px] px-2.5 w-full sm:w-32 tabular-nums"
                                      />
                                      <input
                                        type="date"
                                        value={editPromDate}
                                        onChange={(e) => setEditPromDate(e.target.value)}
                                        className="cs-input min-h-[38px] px-2.5"
                                      />
                                      <input
                                        value={editPromNote}
                                        onChange={(e) => setEditPromNote(e.target.value)}
                                        placeholder="Note mise à jour"
                                        className="cs-input flex-1 min-h-[38px] px-2.5"
                                      />
                                      <button
                                        type="button"
                                        disabled={editPromSaving || editPromAmount < 1 || !editPromDate}
                                        onClick={() => handleSaveRescheduledPromise(pr.id)}
                                        className="cs-btn-primary min-h-[38px] px-3"
                                      >
                                        Enregistrer
                                      </button>
                                    </div>
                                  )}
                                  {isHistOpen && histList.length > 0 && (
                                    <div className="pt-2 border-t border-[#DFE0E1]/70 space-y-1 text-[11px] text-[#525B76]">
                                      {histList.map((h) => (
                                        <div key={h.id} className="flex flex-wrap justify-between gap-2">
                                          <span>
                                            <strong className="text-[#202A55]">{h.action}</strong> ·{' '}
                                            {PAYMENT_PROMISE_STATUS_LABELS[h.newStatus]} ·{' '}
                                            {formatFCFA(h.newAmount)} le {formatDateFr(h.newDate)}
                                            {h.note ? ` (${h.note})` : ''}
                                          </span>
                                          <span>{h.changedBy}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {isRemOpen && (
                      <div className="cs-inset p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
                        <select
                          value={remChannel}
                          onChange={(e) => setRemChannel(e.target.value as ReminderChannel)}
                          className="cs-input min-h-[44px] px-2.5"
                        >
                          <option value="whatsapp">WhatsApp</option>
                          <option value="appel">Appel</option>
                          <option value="sms">SMS</option>
                          <option value="en_personne">Sur place</option>
                        </select>
                        <select
                          value={remKind}
                          onChange={(e) => setRemKind(e.target.value as ReminderKind)}
                          className="cs-input min-h-[44px] px-2.5"
                        >
                          <option value="pre_echeance">Pré-échéance J-{leadDays}</option>
                          <option value="retard">Retard</option>
                          <option value="suspension">Suspension</option>
                          <option value="fratrie">Fratrie</option>
                          <option value="autre">Autre</option>
                        </select>
                        <input
                          value={remSummary}
                          onChange={(e) => setRemSummary(e.target.value)}
                          placeholder="Résumé court (ex. Promesse règlement samedi)"
                          className="cs-input flex-1 min-h-[44px] px-3"
                        />
                        <button
                          type="button"
                          disabled={remSaving || !remSummary.trim()}
                          onClick={() => handleSaveInlineReminder(student, standing)}
                          className="cs-btn-primary min-h-[44px] px-3.5"
                        >
                          {remSaving ? 'Enregistrement...' : 'Enregistrer'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* TAB 3: Dépenses & Autres recettes */}
      {tab === 'depenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleSubmitEntry} className="lg:col-span-5 cs-panel p-5 space-y-4 text-xs">
            <h2 className="text-base font-bold text-[#202A55]">Saisir une dépense ou autre recette</h2>

            <SegmentedTabs
              fullWidth
              value={entryKind}
              onChange={setEntryKind}
              tabs={[
                { id: 'depense', label: 'Dépense (sortie)' },
                { id: 'recette', label: 'Autre recette (entrée)' },
              ]}
            />

            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Catégorie *</label>
              <input
                required
                value={entryCategory}
                onChange={(e) => setEntryCategory(e.target.value)}
                placeholder={entryKind === 'depense' ? 'Loyer, Électricité, Fournitures...' : 'Frais dossier, Vente manuels...'}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Description *</label>
              <input
                required
                value={entryDesc}
                onChange={(e) => setEntryDesc(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Montant (FCFA) *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={entryAmount || ''}
                  onChange={(e) => setEntryAmount(Number(e.target.value))}
                  className="cs-input w-full min-h-[44px] px-3 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Canal</label>
                <select
                  value={entryMethod}
                  onChange={(e) => setEntryMethod(e.target.value as PaymentMethod)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                >
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
                {closedPeriodForEntryDate && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-700">
                    Période clôturée ({closedPeriodForEntryDate.reference}) : choisissez une date ouverte.
                  </p>
                )}
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">
                  Référence externe (optionnel)
                </label>
                <input
                  maxLength={100}
                  value={entryExternalRef}
                  onChange={(e) => setEntryExternalRef(e.target.value)}
                  placeholder="N° Wave / OM / Moov / facture..."
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
            </div>

            {isCashEntryInClosedPeriod && (
              <BannerAlert tone="warning">
                <strong>Période clôturée :</strong> la date choisie ({formatDateFr(entryDate)}) est antérieure ou égale à la dernière clôture de caisse ({formatDateFr(lastClosingDate)}).
              </BannerAlert>
            )}

            {entryError && <BannerAlert tone="danger">{entryError}</BannerAlert>}
            {entryMsg && <BannerAlert tone="success">{entryMsg}</BannerAlert>}

            <button type="submit" disabled={submittingEntry} className="cs-btn-cta w-full min-h-[44px] text-xs">
              <Plus className="w-4 h-4" />
              {submittingEntry ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </form>

          <SectionCard
            className="lg:col-span-7"
            title={`Historique dépenses (${expenses.length}) & autres recettes (${otherRevenues.length})`}
            icon={<Receipt className="w-4 h-4" />}
            bodyClassName="space-y-3"
          >
            {(expenses.length > 0 || otherRevenues.length > 0) && (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#525B76]/60 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={expenseSearch}
                    onChange={(e) => setExpenseSearch(e.target.value)}
                    placeholder="Filtrer par référence (DEP-/REC-), catégorie ou description..."
                    className="cs-input w-full min-h-[44px] pl-9 pr-3 text-xs"
                  />
                </div>
                {expenseSearch && (
                  <button
                    type="button"
                    onClick={() => setExpenseSearch('')}
                    className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0"
                    aria-label="Effacer le filtre"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            {(() => {
              const q = expenseSearch.trim().toLowerCase();
              const combinedRows = [
                ...expenses.map((e) => ({ ...e, kind: 'depense' as const, date: e.expenseDate })),
                ...otherRevenues.map((r) => ({ ...r, kind: 'recette' as const, date: r.revenueDate })),
              ]
                .filter((row) => {
                  if (!q) return true;
                  return `${row.reference} ${row.category} ${row.description} ${row.externalRef || ''}`
                    .toLowerCase()
                    .includes(q);
                })
                .sort((a, b) => b.date.localeCompare(a.date));

              if (combinedRows.length === 0) {
                return (
                  <EmptyState
                    icon={<Receipt className="w-5 h-5" />}
                    title={
                      expenses.length === 0 && otherRevenues.length === 0
                        ? 'Aucune dépense ni autre recette enregistrée'
                        : 'Aucune opération ne correspond à ce filtre'
                    }
                  />
                );
              }

              return (
                <div className="divide-y divide-[#DFE0E1]/70 max-h-[480px] overflow-y-auto text-xs">
                  {combinedRows.map((row) => (
                    <div
                      key={row.id}
                      className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#202A55]">
                          <span className="font-mono text-[#525B76]">{row.reference}</span> · {row.category} — {row.description}
                        </p>
                        <p className="text-[#525B76] mt-0.5 tabular-nums">
                          {formatDateFr(row.date)} · {PAYMENT_METHOD_LABELS[row.method]}
                          {row.externalRef ? ` · Réf. ${row.externalRef}` : ''}
                          {row.status === 'annulee' ? ' · ANNULÉE' : ''}
                        </p>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                        <span
                          className={`font-bold tabular-nums ${
                            row.status === 'annulee'
                              ? 'line-through text-[#525B76]/50'
                              : row.kind === 'depense'
                                ? 'text-rose-700'
                                : 'text-[#0C7516]'
                          }`}
                        >
                          {row.kind === 'depense' ? '-' : '+'}
                          {formatFCFA(row.amount)}
                        </span>
                        {row.status === 'validee' && !row.pendingServer && (
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustPostClosingConfirmed(false);
                              setAdjustError(null);
                              setAdjustTarget({
                                collection: row.kind === 'depense' ? 'expenses' : 'otherRevenues',
                                id: row.id,
                                label: `Annulation ${row.reference}`,
                                entryDate: row.date,
                              });
                            }}
                            className="min-h-[40px] px-2.5 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                          >
                            Corriger
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </SectionCard>
        </div>
      )}

      {/* TAB 4: Trésorerie périodique (du 20 au 20) & Clôtures */}
      {tab === 'caisse' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <SegmentedTabs
              value={caisseViewMode}
              onChange={setCaisseViewMode}
              tabs={[
                { id: 'tresorerie', label: 'Trésorerie globale (du 20 au 20)' },
                { id: 'caisse_especes', label: 'Caisse espèces (historique)' },
              ]}
            />
            {caisseViewMode === 'tresorerie' && (
              <button
                type="button"
                onClick={() => {
                  const csv = toCsvString(
                    ['Date', 'Référence', 'Nature', 'Libellé', 'Canal', 'Sens', 'Montant (FCFA)'],
                    periodicSummary.entries.map((entry) => [
                      entry.date,
                      entry.reference,
                      entry.kind,
                      entry.label,
                      PAYMENT_METHOD_LABELS[entry.method],
                      entry.direction === 'entree' ? 'Entrée' : 'Sortie',
                      entry.direction === 'entree' ? entry.amount : -entry.amount,
                    ])
                  );
                  triggerFileDownload(
                    `cap_savoir_tresorerie_${selectedTreasuryPeriod.startDate}_${selectedTreasuryPeriod.endDate}.csv`,
                    csv,
                    'text/csv;charset=utf-8;'
                  );
                  setBillingSyncMsg(
                    `Export CSV de la période ${selectedTreasuryPeriod.label} téléchargé (${periodicSummary.entries.length} mouvement(s)).`
                  );
                }}
                className="cs-btn-secondary min-h-[44px] px-3.5 text-xs shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0C7516]" /> Exporter la période (CSV)
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {caisseViewMode === 'tresorerie' ? (
              <form
                onSubmit={handleConfirmPeriodicTreasuryClosing}
                className="lg:col-span-6 cs-panel p-5 space-y-4 text-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-[#202A55]" />
                    <h2 className="text-base font-bold text-[#202A55]">
                      Trésorerie globale périodique
                    </h2>
                  </div>
                  <span
                    className={`text-xs font-bold ${
                      periodicSummary.closedRecord ? 'text-[#0C7516]' : 'text-[#B84A00]'
                    }`}
                  >
                    {periodicSummary.closedRecord
                      ? `Clôturée (${periodicSummary.closedRecord.reference})`
                      : selectedTreasuryPeriod.endDate < today
                        ? 'Période passée (non clôturée)'
                        : 'Période en cours'}
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Période fixe (déterminée automatiquement : 1er–20 sept. 2026 puis du 21 au 20)
                  </label>
                  <select
                    value={selectedTreasuryPeriod.key}
                    onChange={(e) => setSelectedTreasuryPeriodKey(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm font-semibold text-[#202A55]"
                  >
                    {treasuryPeriods.map((p) => {
                      const isClosed = cashClosings.some(
                        (c) => c.closingScope === 'tresorerie_globale' && c.periodKey === p.key
                      );
                      const isCurrent = p.key === currentTreasuryPeriod.key;
                      return (
                        <option key={p.key} value={p.key}>
                          {p.label} ({formatDateFr(p.startDate)} → {formatDateFr(p.endDate)})
                          {isCurrent ? ' · En cours' : ''}
                          {isClosed ? ' · Clôturée' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Hero Treasury Balance Card (matching reference mockups) */}
                <div className="rounded-2xl bg-gradient-to-br from-[#202A55] via-[#202A55] to-[#063199] text-white p-4 sm:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-white/75">Solde théorique final</p>
                      <p className="text-2xl sm:text-[28px] font-bold tabular-nums tracking-tight mt-0.5 text-white">
                        {formatFCFA(
                          periodicSummary.closedRecord?.theoreticalCashBalance ??
                            periodicSummary.theoreticalClosingBalance
                        )}
                      </p>
                    </div>
                    <span className="px-2 py-1 rounded-lg bg-[#F47214] text-[#202A55] text-[10px] font-bold shrink-0">
                      20 → 20
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/15">
                    <div>
                      <p className="text-[11px] text-white/70">Entrées encaissées</p>
                      <p className="text-sm font-bold tabular-nums text-[#7AE884]">
                        +{formatFCFA(
                          periodicSummary.closedRecord?.totalInflows ?? periodicSummary.totalInflows
                        )}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-white/70">Sorties payées</p>
                      <p className="text-sm font-bold tabular-nums text-[#FFC291]">
                        −{formatFCFA(
                          periodicSummary.closedRecord?.totalOutflows ?? periodicSummary.totalOutflows
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="cs-info-box p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#202A55]">Solde d’ouverture</span>
                    {periodicSummary.closedRecord ? (
                      <strong className="tabular-nums text-[#202A55]">
                        {formatFCFA(periodicSummary.openingBalance)}
                      </strong>
                    ) : (
                      <input
                        type="number"
                        value={
                          treasuryOpeningEdited
                            ? treasuryOpeningInput
                            : periodicSummary.openingBalance
                        }
                        onChange={(e) => {
                          setTreasuryOpeningEdited(true);
                          setTreasuryOpeningInput(Number(e.target.value));
                        }}
                        className="cs-input w-36 min-h-[40px] px-2.5 text-right font-bold tabular-nums bg-white"
                      />
                    )}
                  </div>
                  <div className="flex justify-between text-[#0C7516]">
                    <span>+ Total des entrées réellement encaissées</span>
                    <strong className="tabular-nums">
                      +{formatFCFA(
                        periodicSummary.closedRecord?.totalInflows ?? periodicSummary.totalInflows
                      )}
                    </strong>
                  </div>
                  <div className="flex justify-between text-[#B42318]">
                    <span>− Total des sorties réellement payées</span>
                    <strong className="tabular-nums">
                      −{formatFCFA(
                        periodicSummary.closedRecord?.totalOutflows ?? periodicSummary.totalOutflows
                      )}
                    </strong>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#DFE0E1] text-sm font-bold text-[#202A55]">
                    <span>Solde théorique final</span>
                    <span className="tabular-nums">
                      {formatFCFA(
                        periodicSummary.closedRecord?.theoreticalCashBalance ??
                          periodicSummary.theoreticalClosingBalance
                      )}
                    </span>
                  </div>
                </div>

                {periodicSummary.closedRecord ? (
                  <div className="space-y-3">
                    <div className="cs-inset p-4 space-y-2">
                      <div className="flex justify-between">
                        <span className="text-[#525B76]">Montant réellement disponible déclaré à la clôture</span>
                        <strong className="tabular-nums text-[#202A55]">
                          {formatFCFA(periodicSummary.closedRecord.countedCashBalance)}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#525B76]">Écart constaté</span>
                        <strong
                          className={`tabular-nums ${
                            periodicSummary.closedRecord.variance === 0
                              ? 'text-[#0C7516]'
                              : 'text-rose-700'
                          }`}
                        >
                          {formatFCFA(periodicSummary.closedRecord.variance)}
                        </strong>
                      </div>
                      {periodicSummary.closedRecord.varianceJustification && (
                        <p className="text-rose-800 pt-1 border-t border-[#DFE0E1]">
                          <strong>Justification :</strong>{' '}
                          {periodicSummary.closedRecord.varianceJustification}
                        </p>
                      )}
                    </div>
                    {periodicDivergence && periodicDivergence.hasDivergence && (
                      <BannerAlert tone="danger">
                        <strong>Divergence post-clôture détectée</strong> (clôture figée préservée sans modification) :{' '}
                        entrées figées +{formatFCFA(periodicDivergence.frozenInflows)} vs actuelles +{formatFCFA(periodicDivergence.liveInflows)} ·{' '}
                        sorties figées −{formatFCFA(periodicDivergence.frozenOutflows)} vs actuelles −{formatFCFA(periodicDivergence.liveOutflows)}{' '}
                        (écart sur solde théorique : {formatFCFA(periodicDivergence.theoreticalDelta)}).
                      </BannerAlert>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const html = buildCashClosurePrintHtml({
                          centerSettings,
                          closing: periodicSummary.closedRecord,
                          generatedAtAbidjan: getCurrentAbidjanDateTime(),
                          isProvisional: false,
                        });
                        printHtmlViaIframe(html);
                      }}
                      className="cs-btn-secondary w-full min-h-[44px] px-4 text-xs"
                    >
                      <Printer className="w-4 h-4" /> Imprimer la clôture périodique
                    </button>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block font-semibold text-[#202A55] mb-1">
                        Montant réellement disponible déclaré à la clôture (FCFA) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={treasuryDeclaredBalance}
                        onChange={(e) => {
                          setTreasuryDeclaredTouched(true);
                          setTreasuryDeclaredBalance(Number(e.target.value));
                        }}
                        className="cs-input w-full min-h-[44px] px-3 text-base font-bold tabular-nums"
                      />
                    </div>

                    <div className="cs-inset flex items-center justify-between px-4 py-3">
                      <span className="font-semibold text-[#202A55]">Écart constaté</span>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          treasuryDeclaredBalance - periodicSummary.theoreticalClosingBalance === 0
                            ? 'text-[#0C7516]'
                            : 'text-rose-700'
                        }`}
                      >
                        {formatFCFA(
                          treasuryDeclaredBalance - periodicSummary.theoreticalClosingBalance
                        )}
                      </span>
                    </div>

                    {treasuryDeclaredBalance - periodicSummary.theoreticalClosingBalance !== 0 && (
                      <div>
                        <label className="block font-semibold text-rose-800 mb-1">
                          Justification obligatoire en cas d’écart *
                        </label>
                        <textarea
                          rows={2}
                          required
                          value={treasuryVarianceJustif}
                          onChange={(e) => setTreasuryVarianceJustif(e.target.value)}
                          placeholder="Expliquez la cause de l'écart avant clôture..."
                          className="cs-input w-full border-rose-300 bg-white p-3 text-sm"
                        />
                      </div>
                    )}

                    {treasuryError && <BannerAlert tone="danger">{treasuryError}</BannerAlert>}
                    {treasuryMsg && <BannerAlert tone="success">{treasuryMsg}</BannerAlert>}

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          const html = buildCashClosurePrintHtml({
                            centerSettings,
                            livePreview: {
                              closingScope: 'tresorerie_globale',
                              dateStart: selectedTreasuryPeriod.startDate,
                              dateEnd: selectedTreasuryPeriod.endDate,
                              openingCashBalance: periodicSummary.openingBalance,
                              cashInflows: periodicSummary.totalInflows,
                              cashOutflows: periodicSummary.totalOutflows,
                              theoreticalCashBalance: periodicSummary.theoreticalClosingBalance,
                              countedCashBalance: treasuryDeclaredBalance,
                              variance:
                                treasuryDeclaredBalance - periodicSummary.theoreticalClosingBalance,
                              varianceJustification: treasuryVarianceJustif.trim() || undefined,
                              waveTotal: 0,
                              orangeTotal: 0,
                              mtnTotal: 0,
                              moovTotal: 0,
                              transferTotal: 0,
                              checkTotal: 0,
                              operatorEmail: user?.email || undefined,
                            },
                            generatedAtAbidjan: getCurrentAbidjanDateTime(),
                            isProvisional: true,
                          });
                          printHtmlViaIframe(html);
                        }}
                        className="cs-btn-secondary sm:w-auto min-h-[48px] px-4 text-xs"
                      >
                        <Printer className="w-4 h-4" /> Aperçu imprimable
                      </button>
                      <button
                        type="submit"
                        disabled={submittingTreasury}
                        className="cs-btn-primary flex-1 min-h-[48px] text-sm"
                      >
                        {submittingTreasury ? 'Clôture en cours...' : 'Clôturer la période'}
                      </button>
                    </div>
                  </>
                )}

                {/* Journal détaillé des mouvements de la période */}
                <div className="pt-3 border-t border-[#DFE0E1] space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-[#202A55]">
                      Mouvements de la période ({periodicSummary.entries.length})
                    </p>
                    <span className="text-[11px] text-[#525B76] tabular-nums">
                      {formatDateFr(selectedTreasuryPeriod.startDate)} →{' '}
                      {formatDateFr(selectedTreasuryPeriod.endDate)}
                    </span>
                  </div>
                  {periodicSummary.entries.length === 0 ? (
                    <p className="text-[#525B76] cs-inset p-3">
                      Aucune entrée ni sortie validée sur cette période.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#DFE0E1]/70 max-h-60 overflow-y-auto">
                      {periodicSummary.entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#202A55] truncate">
                              <span className="font-mono text-[#525B76]">{entry.reference}</span> ·{' '}
                              {entry.label}
                            </p>
                            <p className="text-[11px] text-[#525B76] tabular-nums">
                              {formatDateFr(entry.date)} · {PAYMENT_METHOD_LABELS[entry.method]}
                            </p>
                          </div>
                          <span
                            className={`font-bold tabular-nums shrink-0 ${
                              entry.direction === 'entree' ? 'text-[#0C7516]' : 'text-rose-700'
                            }`}
                          >
                            {entry.direction === 'entree' ? '+' : '-'}
                            {formatFCFA(entry.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </form>
            ) : (
              <form onSubmit={handleConfirmCashClosing} className="lg:col-span-6 cs-panel p-5 space-y-4 text-xs">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#202A55]" />
                  <h2 className="text-base font-bold text-[#202A55]">
                    Rapprochement et clôture de caisse espèces (immuable)
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#202A55] mb-1">Du</label>
                    <input
                      type="date"
                      value={closingStartDate}
                      onChange={(e) => {
                        setClosingStartEdited(true);
                        setClosingStartDate(e.target.value);
                      }}
                      className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#202A55] mb-1">Au (date clôture)</label>
                    <input
                      type="date"
                      value={closingEndDate}
                      onChange={(e) => setClosingEndDate(e.target.value)}
                      className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="cs-info-box p-4 space-y-2">
                  <p className="font-bold text-[#202A55]">Caisse Espèces physique</p>
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-[#202A55]">Solde d’ouverture espèces</span>
                    <input
                      type="number"
                      value={openingCash}
                      onChange={(e) => {
                        setOpeningCashEdited(true);
                        setOpeningCash(Number(e.target.value));
                      }}
                      className="cs-input w-32 min-h-[40px] px-2 text-right font-semibold tabular-nums"
                    />
                  </div>
                  <div className="flex justify-between text-[#0C7516]">
                    <span>+ Entrées espèces</span>
                    <strong className="tabular-nums">{formatFCFA(cashSummary.cashInflows)}</strong>
                  </div>
                  <div className="flex justify-between text-rose-700">
                    <span>- Sorties espèces (dépenses & remboursements)</span>
                    <strong className="tabular-nums">{formatFCFA(cashSummary.cashOutflows)}</strong>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#DFE0E1] text-sm font-bold text-[#202A55]">
                    <span>Solde théorique espèces</span>
                    <span className="tabular-nums">{formatFCFA(cashSummary.theoreticalCashBalance)}</span>
                  </div>
                </div>

                <div className="cs-lavender-box p-4 space-y-1.5">
                  <p className="font-bold text-[#202A55] mb-1">
                    Canaux électroniques & bancaires (hors caisse espèces)
                  </p>
                  <div className="flex justify-between text-[#202A55]">
                    <span>Wave</span>
                    <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.waveTotal)}</span>
                  </div>
                  <div className="flex justify-between text-[#202A55]">
                    <span>Orange Money</span>
                    <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.orangeTotal)}</span>
                  </div>
                  <div className="flex justify-between text-[#202A55]">
                    <span>MTN Mobile Money</span>
                    <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.mtnTotal)}</span>
                  </div>
                  <div className="flex justify-between text-[#202A55]">
                    <span>Moov Money</span>
                    <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.moovTotal)}</span>
                  </div>
                  <div className="flex justify-between text-[#202A55]">
                    <span>Virement / Chèque</span>
                    <span className="tabular-nums font-semibold">
                      {formatFCFA(cashSummary.transferTotal + cashSummary.checkTotal)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Montant réel compté en caisse espèces (FCFA) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={countedCash}
                    onChange={(e) => setCountedCash(Number(e.target.value))}
                    className="cs-input w-full min-h-[44px] px-3 text-base font-bold tabular-nums"
                  />
                </div>

                {(() => {
                  const cashDiff = countedCash - cashSummary.theoreticalCashBalance;
                  const balanced = cashDiff === 0;
                  return (
                    <div
                      className={`rounded-xl border px-4 py-3.5 flex items-center justify-between gap-3 ${
                        balanced
                          ? 'bg-[#E6F6E8] border-[#129D20]/35 text-[#0C5E14]'
                          : 'bg-[#FEF2F2] border-[#E74C3C]/40 text-[#B42318]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold">
                          {balanced ? 'Caisse équilibrée' : 'Écart de caisse constaté'}
                        </p>
                        <p className="text-[11px] opacity-85 mt-0.5 tabular-nums">
                          Théorique : {formatFCFA(cashSummary.theoreticalCashBalance)} · Compté : {formatFCFA(countedCash)}
                        </p>
                      </div>
                      <span className="text-sm font-extrabold tabular-nums shrink-0">
                        {balanced ? '0 FCFA' : formatFCFA(cashDiff)}
                      </span>
                    </div>
                  );
                })()}

                {countedCash - cashSummary.theoreticalCashBalance !== 0 && (
                  <div>
                    <label className="block font-semibold text-rose-800 mb-1">
                      Justification obligatoire de l’écart *
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={varianceJustif}
                      onChange={(e) => setVarianceJustif(e.target.value)}
                      placeholder="Expliquez la cause de l'écart avant clôture..."
                      className="cs-input w-full border-rose-300 bg-white p-3 text-sm"
                    />
                  </div>
                )}

                {closingError && <BannerAlert tone="danger">{closingError}</BannerAlert>}
                {closingMsg && <BannerAlert tone="success">{closingMsg}</BannerAlert>}

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const html = buildCashClosurePrintHtml({
                        centerSettings,
                        livePreview: {
                          dateStart: closingStartDate,
                          dateEnd: closingEndDate,
                          openingCashBalance: cashSummary.openingCashBalance,
                          cashInflows: cashSummary.cashInflows,
                          cashOutflows: cashSummary.cashOutflows,
                          theoreticalCashBalance: cashSummary.theoreticalCashBalance,
                          countedCashBalance: countedCash,
                          variance: countedCash - cashSummary.theoreticalCashBalance,
                          varianceJustification: varianceJustif.trim() || undefined,
                          waveTotal: cashSummary.waveTotal,
                          orangeTotal: cashSummary.orangeTotal,
                          mtnTotal: cashSummary.mtnTotal,
                          moovTotal: cashSummary.moovTotal,
                          transferTotal: cashSummary.transferTotal,
                          checkTotal: cashSummary.checkTotal,
                          operatorEmail: user?.email || undefined,
                        },
                        generatedAtAbidjan: getCurrentAbidjanDateTime(),
                        isProvisional: true,
                      });
                      printHtmlViaIframe(html);
                    }}
                    className="cs-btn-secondary sm:w-auto min-h-[48px] px-4 text-xs"
                  >
                    <Printer className="w-4 h-4" /> Aperçu imprimable
                  </button>
                  <button
                    type="submit"
                    disabled={submittingClosing}
                    className="cs-btn-primary flex-1 min-h-[48px] text-sm"
                  >
                    {submittingClosing ? 'Clôture en cours...' : 'Valider et figer la clôture de caisse'}
                  </button>
                </div>
              </form>
            )}

            <SectionCard
              className="lg:col-span-6"
              title="Clôtures archivées"
              icon={<Receipt className="w-4 h-4" />}
            >
              {cashClosings.length === 0 ? (
                <EmptyState icon={<Lock className="w-5 h-5" />} title="Aucune clôture enregistrée" />
              ) : (
                <div className="divide-y divide-[#DFE0E1]/70 max-h-[580px] overflow-y-auto text-xs">
                  {[...cashClosings]
                    .sort((a, b) => b.closingDate.localeCompare(a.closingDate))
                    .map((c) => {
                      const isGlobal = c.closingScope === 'tresorerie_globale';
                      return (
                        <div key={c.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="flex flex-wrap justify-between items-center gap-2 font-bold text-[#202A55]">
                            <span className="font-mono text-[#202A55]">
                              {c.reference}{' '}
                              <span className="font-sans text-[11px] font-semibold text-[#525B76]">
                                · {isGlobal ? 'Trésorerie globale (période fixe)' : 'Caisse espèces'}
                              </span>
                            </span>
                            <span className="tabular-nums">
                              {isGlobal && c.periodStartDate && c.periodEndDate
                                ? `${formatDateFr(c.periodStartDate)} → ${formatDateFr(c.periodEndDate)}`
                                : formatDateFr(c.closingDate)}
                            </span>
                          </div>
                          <div className="flex justify-between text-[#525B76] tabular-nums">
                            <span>Théorique : {formatFCFA(c.theoreticalCashBalance)}</span>
                            <span>
                              {isGlobal ? 'Disponible déclaré' : 'Compté'} : {formatFCFA(c.countedCashBalance)}
                            </span>
                          </div>
                          <div className="flex justify-between tabular-nums">
                            <span
                              className={
                                c.variance === 0 ? 'text-[#0C7516] font-semibold' : 'text-rose-700 font-semibold'
                              }
                            >
                              Écart : {formatFCFA(c.variance)}
                            </span>
                            <span className="text-[#525B76]">
                              {isGlobal
                                ? `Entrées +${formatFCFA(c.totalInflows ?? c.cashInflows)} · Sorties -${formatFCFA(c.totalOutflows ?? c.cashOutflows)}`
                                : `Électronique : ${formatFCFA(c.waveTotal + c.orangeTotal + c.mtnTotal + (c.moovTotal ?? 0) + c.transferTotal + c.checkTotal)}`}
                            </span>
                          </div>
                          {c.varianceJustification && (
                            <p className="text-[#525B76] pt-0.5">
                              Justification : {c.varianceJustification}
                            </p>
                          )}
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                const html = buildCashClosurePrintHtml({
                                  centerSettings,
                                  closing: c,
                                  generatedAtAbidjan: getCurrentAbidjanDateTime(),
                                  isProvisional: false,
                                });
                                printHtmlViaIframe(html);
                              }}
                              className="cs-btn-secondary min-h-[40px] px-3 text-xs"
                            >
                              <Printer className="w-3.5 h-3.5" /> Imprimer bordereau
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      {/* TAB 5: Synthèse financière */}
      {tab === 'synthese' && (
        <div className="space-y-5">
          <div className="cs-panel p-4 sm:p-5 flex flex-wrap items-end justify-between gap-3 text-xs">
            <div>
              <h2 className="text-base font-bold text-[#202A55]">Synthèse financière consolidée</h2>
              <p className="text-[#525B76] mt-0.5">
                Situation financière consolidée sur la période.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSummaryStartDate(`${today.slice(0, 7)}-01`);
                  setSummaryEndDate(today);
                }}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs"
              >
                Ce mois
              </button>
              <button
                type="button"
                onClick={() => {
                  setSummaryStartDate(`${today.slice(0, 4)}-01-01`);
                  setSummaryEndDate(today);
                }}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs"
              >
                Année {today.slice(0, 4)}
              </button>
              <input
                type="date"
                value={summaryStartDate}
                onChange={(e) => setSummaryStartDate(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
              />
              <span className="text-[#525B76]">→</span>
              <input
                type="date"
                value={summaryEndDate}
                onChange={(e) => setSummaryEndDate(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
              />
            </div>
          </div>

          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <StatCard
              label="Facturé sur la période"
              value={formatFCFA(financeSummaryReport.totalBilled)}
              icon={<Receipt className="w-5 h-5" />}
              tone="navy"
            />
            <StatCard
              label="Encaissements nets écolage"
              value={formatFCFA(financeSummaryReport.netTuitionCashIn)}
              hint={`Initiaux : ${formatFCFA(financeSummaryReport.initialCashIn)} · Compl. : ${formatFCFA(financeSummaryReport.complementaryCashIn)}`}
              icon={<Wallet className="w-5 h-5" />}
              tone="teal"
            />
            <StatCard
              label="Taux de recouvrement"
              value={summaryCollectionRate === null ? '—' : `${summaryCollectionRate}%`}
              hint={`Créances ouvertes : ${formatFCFA(financeSummaryReport.totalOutstandingReceivables)}`}
              icon={<Percent className="w-5 h-5" />}
              tone={financeSummaryReport.totalOutstandingReceivables > 0 ? 'orange' : 'navy'}
            />
            <StatCard
              label="Résultat d’exploitation net"
              value={formatFCFA(financeSummaryReport.operatingResult)}
              hint={`Autres rec. +${formatFCFA(financeSummaryReport.totalOtherRevenues)} · Dép. -${formatFCFA(financeSummaryReport.totalExpenses)}`}
              icon={<TrendingUp className="w-5 h-5" />}
              tone={financeSummaryReport.operatingResult >= 0 ? 'teal' : 'danger'}
            />
          </section>

          <SectionCard
            title="Encaissements bruts par mode de paiement"
            subtitle={`${formatDateFr(summaryStartDate)} → ${formatDateFr(summaryEndDate)}`}
            icon={<Wallet className="w-4 h-4" />}
            noPadding
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="cs-table-head">
                  <tr>
                    <th className="py-3 px-5 font-bold">Mode de paiement</th>
                    <th className="py-3 px-5 font-bold text-right">Total encaissé</th>
                    <th className="py-3 px-5 font-bold text-right">Part</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFE0E1]/70">
                  {(() => {
                    const methodKeys = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];
                    const grandTotal = methodKeys.reduce(
                      (acc, key) => acc + financeSummaryReport.cashInByMethod[key],
                      0
                    );
                    return (
                      <>
                        {methodKeys.map((m) => {
                          const val = financeSummaryReport.cashInByMethod[m];
                          const pct = grandTotal > 0 ? Math.round((val / grandTotal) * 100) : 0;
                          return (
                            <tr key={m} className="hover:bg-slate-50 transition-colors">
                              <td className="py-3 px-5 font-semibold text-[#202A55]">
                                {PAYMENT_METHOD_LABELS[m]}
                              </td>
                              <td className="py-3 px-5 text-right font-bold text-[#202A55] tabular-nums">
                                {formatFCFA(val)}
                              </td>
                              <td className="py-3 px-5 text-right text-[#525B76] tabular-nums">
                                {pct}%
                              </td>
                            </tr>
                          );
                        })}
                        <tr className="bg-slate-50/90 font-extrabold text-[#202A55]">
                          <td className="py-3 px-5">Total encaissements bruts</td>
                          <td className="py-3 px-5 text-right tabular-nums text-[#0C7516]">
                            {formatFCFA(grandTotal)}
                          </td>
                          <td className="py-3 px-5 text-right tabular-nums">
                            {grandTotal > 0 ? '100%' : '0%'}
                          </td>
                        </tr>
                      </>
                    );
                  })()}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 6: Contrôle de cohérence (lecture seule) */}
      {tab === 'coherence' && (
        <div className="space-y-5">
          <BannerAlert tone="info">
            <strong>Contrôle automatique en lecture seule :</strong> cet écran vérifie la cohérence des ventilations, échéances, places de groupes, références et opérations hors ligne sans jamais modifier les données automatiquement.
          </BannerAlert>

          <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <StatCard
              label="Anomalies critiques"
              value={consistencyReport.criticalCount}
              icon={<AlertTriangle className="w-5 h-5" />}
              tone={consistencyReport.criticalCount > 0 ? 'danger' : 'teal'}
            />
            <StatCard
              label="Avertissements"
              value={consistencyReport.warningCount}
              icon={<BellRing className="w-5 h-5" />}
              tone={consistencyReport.warningCount > 0 ? 'orange' : 'navy'}
            />
            <StatCard
              label="Informations"
              value={consistencyReport.infoCount}
              icon={<ShieldCheck className="w-5 h-5" />}
              tone="navy"
            />
          </section>

          <SectionCard
            title={`Résultats du contrôle (${consistencyReport.anomalies.length})`}
            subtitle="Vérification croisée en temps réel des données locales & Firestore"
            icon={<ShieldCheck className="w-4 h-4" />}
            action={
              <SegmentedTabs
                value={consistencySeverityFilter}
                onChange={setConsistencySeverityFilter}
                tabs={[
                  { id: 'toutes', label: `Toutes (${consistencyReport.anomalies.length})` },
                  { id: 'critique', label: `Critiques (${consistencyReport.criticalCount})` },
                  { id: 'avertissement', label: `Avert. (${consistencyReport.warningCount})` },
                  { id: 'info', label: `Infos (${consistencyReport.infoCount})` },
                ]}
              />
            }
          >
            {(() => {
              const items =
                consistencySeverityFilter === 'toutes'
                  ? consistencyReport.anomalies
                  : consistencyReport.anomalies.filter(
                      (a) => a.severity === consistencySeverityFilter
                    );

              if (items.length === 0) {
                return (
                  <EmptyState
                    tone="success"
                    icon={<CheckCircle2 className="w-6 h-6" />}
                    title={
                      consistencyReport.anomalies.length === 0
                        ? 'Aucune anomalie de cohérence détectée'
                        : 'Aucun résultat pour ce niveau de gravité'
                    }
                    description="Les ventilations comptables, échéances et capacités de groupes sont cohérentes."
                  />
                );
              }

              return (
                <div className="divide-y divide-[#DFE0E1]/70 text-xs">
                  {items.map((a) => (
                    <div
                      key={a.id}
                      className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`font-bold uppercase text-[10px] tracking-wider ${
                              a.severity === 'critique'
                                ? 'text-rose-700'
                                : a.severity === 'avertissement'
                                  ? 'text-[#B84A00]'
                                  : 'text-[#525B76]'
                            }`}
                          >
                            {a.severity}
                          </span>
                          <span className="text-[#525B76]/75">·</span>
                          <span className="font-bold text-sm text-[#202A55]">{a.title}</span>
                        </div>
                        <p className="text-[#525B76] leading-relaxed">{a.description}</p>
                      </div>
                      {a.targetTab === 'finances' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (a.category === 'echeances') setTab('echeances');
                            else if (a.category === 'ecart_cloture') setTab('caisse');
                            else setTab('encaissements');
                          }}
                          className="cs-btn-secondary min-h-[40px] px-3 text-xs shrink-0"
                        >
                          Inspecter
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </SectionCard>
        </div>
      )}

      {/* Receipt Modal */}
      <ReceiptModal
        payment={receiptPayment}
        siblingPayments={receiptFamilyBatch}
        onSelectPayment={(selected) => setReceiptPayment(selected)}
        refund={receiptRefund}
        isReprint={receiptReprint}
        onClose={() => {
          setReceiptPayment(null);
          setReceiptFamilyBatch([]);
          setReceiptRefund(null);
        }}
      />

      {/* Refund Modal */}
      <ModalShell
        open={Boolean(refundTargetPayment)}
        onClose={() => setRefundTargetPayment(null)}
        title={refundTargetPayment ? `Remboursement sur ${refundTargetPayment.receiptNumber}` : ''}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRefundTargetPayment(null)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="refund-form"
              disabled={submittingRefund}
              className="cs-btn-cta min-h-[44px] px-4 text-xs"
            >
              {submittingRefund ? 'Validation...' : 'Confirmer le remboursement'}
            </button>
          </>
        }
      >
        {refundTargetPayment && (
          <form id="refund-form" onSubmit={handleConfirmRefund} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">
                Montant remboursé (max {formatFCFA(getMaxRefundableAmount(refundTargetPayment, refunds))}) *
              </label>
              <input
                type="number"
                min={1}
                max={getMaxRefundableAmount(refundTargetPayment, refunds)}
                required
                value={refundAmount}
                onChange={(e) => setRefundAmount(Number(e.target.value))}
                className="cs-input w-full min-h-[44px] px-3 text-sm font-bold tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Mode de restitution</label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              >
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Motif du remboursement *</label>
              <input
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Ex. Erreur de double règlement"
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            {refundError && <BannerAlert tone="danger">{refundError}</BannerAlert>}
          </form>
        )}
      </ModalShell>

      {/* Corrective Adjustment Modal */}
      <ModalShell
        open={Boolean(adjustTarget)}
        onClose={() => {
          setAdjustTarget(null);
          setAdjustPostClosingConfirmed(false);
          setAdjustError(null);
        }}
        title={adjustTarget ? adjustTarget.label : ''}
        subtitle="Les opérations validées ne sont jamais supprimées : une écriture corrective officielle sera enregistrée dans le grand livre."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setAdjustTarget(null);
                setAdjustPostClosingConfirmed(false);
                setAdjustError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="adjustment-form"
              disabled={
                submittingAdjust ||
                Boolean(adjustClosedPeriod && (!isOwnerAccount || !adjustPostClosingConfirmed))
              }
              className="cs-btn min-h-[44px] bg-rose-700 hover:bg-rose-800 disabled:opacity-50 px-4 font-semibold text-white text-xs"
            >
              {submittingAdjust ? 'Traitement...' : 'Passer l’écriture corrective'}
            </button>
          </>
        }
      >
        <form id="adjustment-form" onSubmit={handleConfirmAdjustment} className="space-y-3 text-xs">
          {adjustClosedPeriod && (
            <BannerAlert tone={isOwnerAccount ? 'warning' : 'danger'}>
              {isOwnerAccount ? (
                <>
                  <strong>Correction exceptionnelle post-clôture ({adjustClosedPeriod.reference}) :</strong>{' '}
                  cette opération appartient à une période de trésorerie déjà clôturée. La clôture d’origine restera immuable, une divergence sera signalée et l’action sera journalisée dans l’audit.
                </>
              ) : (
                <>
                  <strong>Période clôturée ({adjustClosedPeriod.reference}) :</strong>{' '}
                  seul le propriétaire peut autoriser une correction exceptionnelle sur une période déjà clôturée.
                </>
              )}
            </BannerAlert>
          )}
          <div>
            <label className="block font-semibold text-[#202A55] mb-1">
              {adjustClosedPeriod
                ? 'Justification détaillée obligatoire (min. 10 caractères) *'
                : 'Motif obligatoire *'}
            </label>
            <input
              required
              minLength={adjustClosedPeriod ? 10 : 3}
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="Ex. Erreur de saisie de montant ou d'élève"
              className="cs-input w-full min-h-[44px] px-3 text-sm"
            />
          </div>
          {adjustClosedPeriod && isOwnerAccount && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[#202A55] cursor-pointer">
              <input
                type="checkbox"
                checked={adjustPostClosingConfirmed}
                onChange={(e) => setAdjustPostClosingConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#202A55]"
              />
              <span>
                Je confirme cette correction exceptionnelle post-clôture en sachant que la clôture{' '}
                <strong>{adjustClosedPeriod.reference}</strong> ne sera pas modifiée silencieusement.
              </span>
            </label>
          )}
          {adjustError && <BannerAlert tone="danger">{adjustError}</BannerAlert>}
        </form>
      </ModalShell>
    </div>
  );
};
