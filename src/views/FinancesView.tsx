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
  CalendarClock,
  ShieldCheck,
  Download,
  FileSpreadsheet,
  ArrowDownRight,
  History,
  X,
  ChevronDown,
  ArrowRight,
} from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/Tabs';
import { StatCard } from '../components/ui/StatCard';
import { SectionCard } from '../components/ui/SectionCard';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';
import { Disclosure } from '../components/ui/Disclosure';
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
  auditCycleAttributionConcordance,
  computeCashFlowsForCycles,
  computeCashReconciliationSummary,
  computeGlobalTreasuryOverview,
  computeGlobalTreasuryRangeSummary,
  computePeriodicTreasurySummary,
  computeSchoolCycleFinancialSummary,
  computeSchoolCycleUnifiedSummary,
  computeTreasuryPeriodDivergence,
  computeUnallocatedStudentCreditTotal,
  distributeFundsAcrossInvoicesFifo,
  findClosedTreasuryPeriodForDate,
  getEffectivePromiseStatus,
  getMaxRefundableAmount,
  getShortSchoolCycleLabel,
  getSuggestedOpeningCashBalance,
  listSchoolCycles,
  listTreasuryPeriods,
  PAYMENT_METHOD_LABELS,
  PAYMENT_PROMISE_STATUS_LABELS,
  resolveSchoolYearRange,
  resolveTreasuryPeriodForDate,
  type SchoolCycleInstallmentStatus,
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

export type FinanceTab =
  | 'synthese'
  | 'caisse'
  | 'encaissements'
  | 'depenses'
  | 'historique'
  | 'echeances'
  | 'coherence';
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
    tuitionRates,
    rateHistory,
    studentDiscounts,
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

  const [tab, setTab] = useState<FinanceTab>('synthese');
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
  const [surplusCreditConfirmed, setSurplusCreditConfirmed] = useState(false);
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
  const [payStudentSearch, setPayStudentSearch] = useState('');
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
  const [expenseCycleFilter, setExpenseCycleFilter] = useState<string>('tous');
  const [expenseKindFilter, setExpenseKindFilter] = useState<'tous' | 'depense' | 'recette'>('tous');
  const [cycleCashFlowFilter, setCycleCashFlowFilter] = useState<'toutes' | 'entrees' | 'sorties'>('toutes');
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
  // Règle unifiée : rattachement des recettes scolaires à la fin du cycle individuel (cycleEndDate)
  const cycleMatchMode = 'cycleEndDate' as const;
  const [cycleInstallmentFilter, setCycleInstallmentFilter] = useState<
    'toutes' | SchoolCycleInstallmentStatus
  >('toutes');
  const [expandedCycleInstallmentId, setExpandedCycleInstallmentId] = useState<string | null>(null);
  const cycleProjection = useMemo(
    () => ({
      students,
      tuitionRates,
      rateHistory,
      studentDiscounts,
      preBillingLeadDays: centerSettings?.preBillingLeadDays,
    }),
    [students, tuitionRates, rateHistory, studentDiscounts, centerSettings?.preBillingLeadDays]
  );
  const schoolCycles = useMemo(
    () =>
      listSchoolCycles({
        currentDate: today,
        invoices,
        payments,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
        matchBy: cycleMatchMode,
        projection: cycleProjection,
      }),
    [
      today,
      invoices,
      payments,
      otherRevenues,
      expenses,
      refunds,
      cashClosings,
      cycleMatchMode,
      cycleProjection,
    ]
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
  const [selectedSchoolCycleKey, setSelectedSchoolCycleKey] = useState<string>(
    currentTreasuryPeriod.key
  );
  const selectedSchoolCycle = useMemo(
    () =>
      schoolCycles.find((p) => p.key === selectedSchoolCycleKey) || currentTreasuryPeriod,
    [schoolCycles, selectedSchoolCycleKey, currentTreasuryPeriod]
  );
  const [treasuryDeclaredBalance, setTreasuryDeclaredBalance] = useState<number>(0);
  const [treasuryDeclaredTouched, setTreasuryDeclaredTouched] = useState(false);
  const [treasuryVarianceJustif, setTreasuryVarianceJustif] = useState('');
  const [treasuryError, setTreasuryError] = useState<string | null>(null);
  const [treasuryMsg, setTreasuryMsg] = useState<string | null>(null);
  const [submittingTreasury, setSubmittingTreasury] = useState(false);

  // Consistency control filter
  const [consistencySeverityFilter, setConsistencySeverityFilter] = useState<'toutes' | ConsistencySeverity>('toutes');
  const [concordanceFilter, setConcordanceFilter] = useState<
    'toutes' | 'anomalies' | 'recettes' | 'depenses' | 'remboursements'
  >('toutes');

  useEffect(() => {
    setTreasuryDeclaredTouched(false);
    setTreasuryVarianceJustif('');
    setTreasuryError(null);
  }, [selectedTreasuryPeriod.key]);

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

  const currentSchoolYear = useMemo(() => resolveSchoolYearRange(today), [today]);

  // Synthèse financière period selector (par défaut : tous cycles scolaires confondus)
  const [summaryAllCyclesMode, setSummaryAllCyclesMode] = useState(true);
  const [summaryStartDate, setSummaryStartDate] = useState(currentTreasuryPeriod.startDate);
  const [summaryEndDate, setSummaryEndDate] = useState(currentTreasuryPeriod.endDate);

  // Historique et rapports filters (année scolaire courante par défaut)
  const [histStartDate, setHistStartDate] = useState(currentSchoolYear.startDate);
  const [histEndDate, setHistEndDate] = useState(today);
  const [histTypeFilter, setHistTypeFilter] = useState<
    'tous' | 'encaissement_eleve' | 'autre_recette' | 'depense' | 'remboursement'
  >('tous');
  const [histStudentFilter, setHistStudentFilter] = useState('ALL');
  const [histCycleFilter, setHistCycleFilter] = useState('ALL');
  const [histMethodFilter, setHistMethodFilter] = useState<PaymentMethod | 'ALL'>('ALL');
  const [histSearch, setHistSearch] = useState('');
  const [exportsMenuOpen, setExportsMenuOpen] = useState(false);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );
  const invoiceById = useMemo(
    () => new Map(invoices.map((i) => [i.id, i])),
    [invoices]
  );
  const paymentById = useMemo(
    () => new Map(payments.map((p) => [p.id, p])),
    [payments]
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
    const settledCycleNames: string[] = [];
    const seenCycleKeys = new Set<string>();
    for (const inv of studentUnpaidInvoices) {
      const val = allocInputs[inv.id] || 0;
      if (val > 0) {
        allocatedTotal += val;
        selectedCount += 1;
        const p = resolveTreasuryPeriodForDate(inv.cycleEndDate || inv.cycleStartDate);
        if (!seenCycleKeys.has(p.key)) {
          seenCycleKeys.add(p.key);
          settledCycleNames.push(getShortSchoolCycleLabel(p));
        }
      }
    }
    const totalEntered = Math.max(0, cashReceived) + Math.max(0, creditToUse);
    const surplusToCredit = Math.max(0, totalEntered - allocatedTotal);
    const totalStudentDue = studentUnpaidInvoices.reduce((acc, inv) => acc + inv.remainingAmount, 0);
    const remainingDueAfter = Math.max(0, totalStudentDue - allocatedTotal);
    return {
      allocatedTotal,
      selectedCount,
      settledCycleNames,
      totalEntered,
      surplusToCredit,
      totalStudentDue,
      remainingDueAfter,
    };
  }, [studentUnpaidInvoices, allocInputs, cashReceived, creditToUse]);

  const nextUncheckedInvoice = useMemo(() => {
    const selectedSet = new Set(selectedInvoiceIds);
    return studentUnpaidInvoices.find((inv) => !selectedSet.has(inv.id)) || null;
  }, [studentUnpaidInvoices, selectedInvoiceIds]);

  useEffect(() => {
    setSurplusCreditConfirmed(false);
  }, [selectedStudentId, cashReceived, creditToUse, selectedInvoiceIds]);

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
    if (indivPreview.allocatedTotal > indivPreview.totalEntered) {
      setPayError(
        `Le total affecté (${formatFCFA(indivPreview.allocatedTotal)}) dépasse les fonds disponibles (${formatFCFA(indivPreview.totalEntered)}). Ajustez les montants ou cliquez sur « Répartir automatiquement ».`
      );
      return;
    }
    if (indivPreview.surplusToCredit > 0 && !surplusCreditConfirmed) {
      setPayError(
        nextUncheckedInvoice
          ? `Un reliquat de ${formatFCFA(indivPreview.surplusToCredit)} n’est pas affecté. Sélectionnez une échéance supplémentaire ou confirmez explicitement sa mise en crédit élève.`
          : `Un montant de ${formatFCFA(indivPreview.surplusToCredit)} dépassera les échéances dues. Cochez la confirmation pour le conserver en crédit élève.`
      );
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
      setSurplusCreditConfirmed(false);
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
        closings: cashClosings,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [selectedTreasuryPeriod, cashClosings, payments, otherRevenues, expenses, refunds]
  );

  const globalRangeSummary = useMemo(
    () =>
      computeGlobalTreasuryRangeSummary({
        startDate: summaryStartDate,
        endDate: summaryEndDate,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [summaryStartDate, summaryEndDate, payments, otherRevenues, expenses, refunds]
  );

  const historyRangeSummary = useMemo(
    () =>
      computeGlobalTreasuryRangeSummary({
        startDate: histStartDate,
        endDate: histEndDate,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [histStartDate, histEndDate, payments, otherRevenues, expenses, refunds]
  );

  const { settledCyclesByPaymentId, settledCycleKeysByPaymentId } = useMemo(() => {
    const labelMap = new Map<string, string[]>();
    const keyMap = new Map<string, string[]>();
    const addEntry = (paymentId: string, rawDate: string) => {
      const p = resolveTreasuryPeriodForDate(rawDate);
      const label = getShortSchoolCycleLabel(p);
      const existingLabels = labelMap.get(paymentId);
      if (existingLabels) {
        if (!existingLabels.includes(label)) existingLabels.push(label);
      } else {
        labelMap.set(paymentId, [label]);
      }
      const existingKeys = keyMap.get(paymentId);
      if (existingKeys) {
        if (!existingKeys.includes(p.key)) existingKeys.push(p.key);
      } else {
        keyMap.set(paymentId, [p.key]);
      }
    };
    const pickInvDate = (inv: { cycleStartDate?: string; cycleEndDate?: string }) =>
      inv.cycleEndDate || inv.cycleStartDate;

    for (const alloc of paymentAllocations) {
      const inv = invoiceById.get(alloc.invoiceId);
      const d = inv ? pickInvDate(inv) : undefined;
      if (!d) continue;
      addEntry(alloc.paymentId, d);
    }
    for (const p of payments) {
      if (labelMap.has(p.id) || !p.primaryInvoiceId) continue;
      const inv = invoiceById.get(p.primaryInvoiceId);
      const d = inv ? pickInvDate(inv) : undefined;
      if (d) {
        addEntry(p.id, d);
      }
    }
    return {
      settledCyclesByPaymentId: labelMap,
      settledCycleKeysByPaymentId: keyMap,
    };
  }, [paymentAllocations, payments, invoiceById, cycleMatchMode]);

  const filteredHistoryEntries = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return historyRangeSummary.entries.filter((entry) => {
      if (histTypeFilter !== 'tous' && entry.kind !== histTypeFilter) return false;
      if (histMethodFilter !== 'ALL' && entry.method !== histMethodFilter) return false;
      if (histStudentFilter !== 'ALL' && entry.studentId !== histStudentFilter) return false;
      if (histCycleFilter !== 'ALL') {
        if (entry.kind === 'encaissement_eleve') {
          const paymentId = entry.id.replace(/^pay_/, '');
          const keys = settledCycleKeysByPaymentId.get(paymentId) || [];
          if (!keys.includes(histCycleFilter)) return false;
        } else {
          if (resolveTreasuryPeriodForDate(entry.date).key !== histCycleFilter) return false;
        }
      }
      if (!q) return true;
      const stu = entry.studentId ? studentById.get(entry.studentId) : undefined;
      const stuText = stu ? `${stu.firstName} ${stu.lastName} ${stu.matricule}` : '';
      return `${entry.reference} ${entry.label} ${PAYMENT_METHOD_LABELS[entry.method]} ${stuText}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    historyRangeSummary.entries,
    histTypeFilter,
    histMethodFilter,
    histStudentFilter,
    histCycleFilter,
    histSearch,
    settledCycleKeysByPaymentId,
    studentById,
  ]);

  const treasuryOverview = useMemo(
    () =>
      computeGlobalTreasuryOverview({
        allCyclesMode: summaryAllCyclesMode,
        startDate: summaryStartDate,
        endDate: summaryEndDate,
        invoices,
        payments,
        paymentAllocations,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
        ignoreClosings: true,
      }),
    [
      summaryAllCyclesMode,
      summaryStartDate,
      summaryEndDate,
      invoices,
      payments,
      paymentAllocations,
      otherRevenues,
      expenses,
      refunds,
      cashClosings,
    ]
  );

  const filteredHistoryTotals = useMemo(() => {
    let inflows = 0;
    let outflows = 0;
    for (const entry of filteredHistoryEntries) {
      if (entry.direction === 'entree') inflows += entry.amount;
      else outflows += entry.amount;
    }
    return { inflows, outflows, net: inflows - outflows };
  }, [filteredHistoryEntries]);

  const schoolCycleSummary = useMemo(
    () =>
      computeSchoolCycleFinancialSummary({
        period: selectedSchoolCycle,
        currentDate: today,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        matchBy: cycleMatchMode,
        projection: cycleProjection,
      }),
    [
      selectedSchoolCycle,
      today,
      invoices,
      payments,
      paymentAllocations,
      refunds,
      cycleMatchMode,
      cycleProjection,
    ]
  );

  const cycleCashFlows = useMemo(
    () =>
      computeCashFlowsForCycles({
        cycles: schoolCycles,
        payments,
        otherRevenues,
        expenses,
        refunds,
      }),
    [schoolCycles, payments, otherRevenues, expenses, refunds]
  );

  const cycleCashFlowsDesc = useMemo(
    () => [...cycleCashFlows].sort((a, b) => b.period.startDate.localeCompare(a.period.startDate)),
    [cycleCashFlows]
  );

  // Règle unique de rattachement scolaire (écolages par cycleEndDate, dépenses/autres recettes par date de réalisation)
  const unifiedCycleSummary = useMemo(
    () =>
      computeSchoolCycleUnifiedSummary({
        cycles: schoolCycles,
        invoices,
        payments,
        paymentAllocations,
        otherRevenues,
        expenses,
        refunds,
        rangeStartDate: summaryAllCyclesMode ? undefined : summaryStartDate,
        rangeEndDate: summaryAllCyclesMode ? undefined : summaryEndDate,
      }),
    [
      schoolCycles,
      invoices,
      payments,
      paymentAllocations,
      otherRevenues,
      expenses,
      refunds,
      summaryAllCyclesMode,
      summaryStartDate,
      summaryEndDate,
    ]
  );

  // Indicateurs attendus / réglés / restants par cycle scolaire (même référentiel cycleEndDate)
  const schoolCycleRecoveryByKey = useMemo(() => {
    const map = new Map<
      string,
      { totalExpected: number; netSettled: number; remainingDue: number }
    >();
    for (const cycle of schoolCycles) {
      const s = computeSchoolCycleFinancialSummary({
        period: cycle,
        currentDate: today,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        matchBy: cycleMatchMode,
        projection: cycleProjection,
      });
      map.set(cycle.key, {
        totalExpected: s.totalExpected,
        netSettled: s.netSettled,
        remainingDue: s.remainingDue,
      });
    }
    return map;
  }, [
    schoolCycles,
    today,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    cycleMatchMode,
    cycleProjection,
  ]);

  const cycleCashFlowByKey = useMemo(
    () => new Map(cycleCashFlows.map((cf) => [cf.period.key, cf])),
    [cycleCashFlows]
  );

  const selectedCycleCashFlow = useMemo(
    () => cycleCashFlowByKey.get(selectedSchoolCycle.key) || null,
    [cycleCashFlowByKey, selectedSchoolCycle.key]
  );

  const concordanceReport = useMemo(
    () =>
      auditCycleAttributionConcordance({
        invoices,
        payments,
        paymentAllocations,
        otherRevenues,
        expenses,
        refunds,
        studentCredits,
        students,
      }),
    [invoices, payments, paymentAllocations, otherRevenues, expenses, refunds, studentCredits, students]
  );

  const handleExportConcordanceCsv = () => {
    const csv = toCsvString(
      [
        'Opération',
        'Montant (FCFA)',
        'Date',
        'Cycle actuellement attribué',
        'Cycle correct attendu',
        'Anomalie constatée',
        'Justification',
        'Gravité',
      ],
      concordanceReport.rows.map((r) => [
        r.operation,
        r.amount,
        r.date ? formatDateFr(r.date) : '',
        r.currentCycleLabel,
        r.expectedCycleLabel,
        r.anomaly,
        r.justification,
        r.severity,
      ])
    );
    triggerFileDownload(
      `cap_savoir_concordance_cycles_${today}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const cycleCombinedInstallments = useMemo(() => {
    const emitted = schoolCycleSummary.invoiceRows.map((row) => ({
      id: row.invoice.id,
      studentId: row.invoice.studentId,
      invoiceNumber: row.invoice.invoiceNumber,
      cycleStartDate: row.invoice.cycleStartDate,
      cycleEndDate: row.invoice.cycleEndDate,
      triggerDate: row.invoice.generatedDate,
      expected: row.invoice.amountDue,
      settled: row.netSettled,
      remaining: row.remainingDue,
      refunded: row.refundedAllocated,
      status: row.effectiveStatus,
      isProjected: false as const,
      hasDiscount: false,
      payments: row.payments,
    }));
    const projected = schoolCycleSummary.projectedRows.map((p) => ({
      id: p.id,
      studentId: p.studentId,
      invoiceNumber: null as string | null,
      cycleStartDate: p.cycleStartDate,
      cycleEndDate: p.cycleEndDate,
      triggerDate: p.triggerDate,
      expected: p.amountDue,
      settled: 0,
      remaining: p.amountDue,
      refunded: 0,
      status: p.effectiveStatus,
      isProjected: true as const,
      hasDiscount: p.hasDiscount,
      payments: [] as typeof schoolCycleSummary.allocatedPaymentRows,
    }));
    return [...emitted, ...projected].sort((a, b) => {
      const dateCmp = a.cycleEndDate.localeCompare(b.cycleEndDate);
      if (dateCmp !== 0) return dateCmp;
      const sa = studentById.get(a.studentId);
      const sb = studentById.get(b.studentId);
      const na = sa ? `${sa.lastName} ${sa.firstName}` : a.studentId;
      const nb = sb ? `${sb.lastName} ${sb.firstName}` : b.studentId;
      return na.localeCompare(nb);
    });
  }, [schoolCycleSummary.invoiceRows, schoolCycleSummary.projectedRows, studentById]);

  const filteredCycleInstallments = useMemo(
    () =>
      cycleInstallmentFilter === 'toutes'
        ? cycleCombinedInstallments
        : cycleCombinedInstallments.filter((it) => it.status === cycleInstallmentFilter),
    [cycleCombinedInstallments, cycleInstallmentFilter]
  );

  const unallocatedStudentCredit = useMemo(
    () => computeUnallocatedStudentCreditTotal(studentCredits),
    [studentCredits]
  );

  useEffect(() => {
    if (!treasuryDeclaredTouched && !periodicSummary.closedRecord) {
      setTreasuryDeclaredBalance(Math.max(0, periodicSummary.cycleNetResult));
    }
  }, [periodicSummary.cycleNetResult, periodicSummary.closedRecord, treasuryDeclaredTouched]);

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
        openingCashBalance: 0,
        cashInflows: periodicSummary.totalInflows,
        cashOutflows: periodicSummary.totalOutflows,
        theoreticalCashBalance: periodicSummary.cycleNetResult,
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
        `Cycle ${created.reference} clôturé définitivement (${selectedTreasuryPeriod.label}).`
      );
      setTreasuryVarianceJustif('');
      setTreasuryDeclaredTouched(false);
    } catch (err) {
      setTreasuryError(err instanceof Error ? err.message : 'Erreur lors de la clôture du cycle.');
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

      {(() => {
        const isCycleGroup = tab === 'caisse' || tab === 'echeances';
        const isExpensesReportsGroup =
          tab === 'depenses' || tab === 'historique' || tab === 'coherence';
        const navItems: Array<{
          id: FinanceTab;
          title: string;
          desc: string;
          icon: React.ReactNode;
          active: boolean;
        }> = [
          {
            id: 'synthese',
            title: 'Trésorerie globale',
            desc: 'Solde disponible réel et flux encaissés/payés.',
            icon: <Wallet className="w-4 h-4 shrink-0" />,
            active: tab === 'synthese',
          },
          {
            id: 'caisse',
            title: 'Suivi par cycle',
            desc: 'Attendus, réglés, restes et impayés élèves.',
            icon: <CalendarClock className="w-4 h-4 shrink-0" />,
            active: isCycleGroup,
          },
          {
            id: 'encaissements',
            title: 'Encaissements',
            desc: 'Enregistrer un paiement et éditer un reçu.',
            icon: <Receipt className="w-4 h-4 shrink-0" />,
            active: tab === 'encaissements',
          },
          {
            id: 'depenses',
            title: 'Dépenses et rapports',
            desc: 'Sorties, autres recettes, historique et exports.',
            icon: <ArrowDownRight className="w-4 h-4 shrink-0" />,
            active: isExpensesReportsGroup,
          },
        ];

        return (
          <div className="space-y-3">
            <nav
              aria-label="Sections Finances"
              className="grid grid-cols-2 lg:grid-cols-4 gap-2"
            >
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={item.active ? 'page' : undefined}
                  className={`text-left rounded-xl border p-3 min-h-[60px] transition-colors cursor-pointer flex flex-col justify-start gap-1 ${
                    item.active
                      ? 'border-[#202A55] bg-[#202A55] text-white shadow-[0_2px_8px_rgba(32,42,85,0.14)]'
                      : 'border-[#DFE0E1] bg-white text-[#202A55] hover:border-[#202A55]/40 hover:bg-[#F7F8FA]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={item.active ? 'text-[#F47214]' : 'text-[#525B76]'}>
                      {item.icon}
                    </span>
                    <span className="text-[13px] font-bold leading-tight">{item.title}</span>
                  </div>
                  <p
                    className={`text-[11px] leading-snug ${
                      item.active ? 'text-white/75' : 'text-[#525B76]'
                    }`}
                  >
                    {item.desc}
                  </p>
                </button>
              ))}
            </nav>

            {isCycleGroup && (
              <SegmentedTabs
                value={tab}
                onChange={setTab}
                className="overflow-x-auto no-scrollbar max-w-full"
                tabs={[
                  { id: 'caisse', label: 'Cycle' },
                  { id: 'echeances', label: `Impayés (${allUnpaidStudents.length})` },
                ]}
              />
            )}

            {isExpensesReportsGroup && (
              <SegmentedTabs
                value={tab}
                onChange={setTab}
                className="overflow-x-auto no-scrollbar max-w-full"
                tabs={[
                  { id: 'depenses', label: 'Dépenses & recettes' },
                  { id: 'historique', label: 'Historique & exports' },
                  {
                    id: 'coherence',
                    label:
                      consistencyBadgeCount > 0
                        ? `Contrôle (${consistencyBadgeCount})`
                        : 'Contrôle',
                  },
                ]}
              />
            )}
          </div>
        );
      })()}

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

            {payMode === 'individuel' && (() => {
              const step1Done = Boolean(selectedStudentId);
              const step2Done = step1Done && (selectedInvoiceIds.length > 0 || studentUnpaidInvoices.length === 0);
              const step3Done = step1Done && indivPreview.totalEntered > 0;
              const steps = [
                { num: 1, label: 'Élève', done: step1Done },
                { num: 2, label: 'Échéances', done: step2Done },
                { num: 3, label: 'Montant & mode', done: step3Done },
              ];
              return (
                <div className="grid grid-cols-3 gap-1.5 pb-1 border-b border-[#DFE0E1]/70">
                  {steps.map((s) => (
                    <div key={s.num} className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                          s.done
                            ? 'bg-[#129D20] text-white'
                            : 'bg-[#F0F2F7] text-[#525B76]'
                        }`}
                      >
                        {s.num}
                      </span>
                      <span
                        className={`text-[11px] font-semibold truncate ${
                          s.done ? 'text-[#202A55]' : 'text-[#525B76]'
                        }`}
                      >
                        {s.label}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}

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
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#202A55]">
                    1. Choisir l’élève *
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-[#525B76]/60 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={payStudentSearch}
                      onChange={(e) => setPayStudentSearch(e.target.value)}
                      placeholder="Rechercher par nom, matricule ou niveau..."
                      className="cs-input w-full min-h-[44px] pl-9 pr-3 text-sm"
                    />
                  </div>
                  {(() => {
                    const q = payStudentSearch.trim().toLowerCase();
                    const candidates = students
                      .filter((s) => s.status !== 'preinscrit')
                      .filter((s) => {
                        if (!q || s.id === selectedStudentId) return true;
                        return `${s.lastName} ${s.firstName} ${s.matricule} ${s.level} ${s.guardianPhone || ''}`
                          .toLowerCase()
                          .includes(q);
                      })
                      .sort((a, b) => a.lastName.localeCompare(b.lastName));
                    return (
                      <select
                        required
                        value={selectedStudentId}
                        onChange={(e) => handleSelectStudent(e.target.value)}
                        className="cs-input w-full min-h-[44px] px-3 text-sm"
                      >
                        <option value="">
                          {candidates.length === 0
                            ? 'Aucun élève trouvé'
                            : `Sélectionner un élève (${candidates.length})...`}
                        </option>
                        {candidates.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.lastName.toUpperCase()} {s.firstName} ({s.matricule} · {s.level})
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                </div>

                {selectedStudentId && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#202A55]">
                        2. Choisir le cycle concerné ({studentUnpaidInvoices.length})
                      </span>
                      {studentAvailableCredit > 0 && (
                        <span className="font-semibold text-[#0C7516] tabular-nums">
                          Crédit dispo : {formatFCFA(studentAvailableCredit)}
                        </span>
                      )}
                    </div>

                    {studentUnpaidInvoices.length === 0 ? (
                      <p className="text-xs text-[#525B76] cs-inset p-3">
                        Aucune échéance impayée. Si vous enregistrez un versement, il sera conservé en crédit élève uniquement après votre confirmation ci-dessous.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {/* Sélecteur rapide tactile par cycle scolaire */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {studentUnpaidInvoices.map((inv) => {
                            const invPeriod = resolveTreasuryPeriodForDate(inv.cycleEndDate || inv.cycleStartDate);
                            const shortName = getShortSchoolCycleLabel(invPeriod);
                            const isChecked = selectedInvoiceIds.includes(inv.id);
                            const cycleTag =
                              inv.cycleEndDate < today
                                ? 'Passé'
                                : inv.cycleStartDate > today
                                  ? 'Anticipé'
                                  : 'En cours';
                            return (
                              <button
                                key={inv.id}
                                type="button"
                                onClick={() => toggleInvoiceAllocation(inv.id)}
                                className={`min-h-[56px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                                  isChecked
                                    ? 'bg-[#202A55] border-[#202A55] text-white'
                                    : 'bg-white border-[#DFE0E1] text-[#202A55] hover:border-[#202A55]/40'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-sm font-bold truncate">{shortName}</span>
                                  <span
                                    className={`text-[11px] font-semibold shrink-0 ${
                                      isChecked ? 'text-white/80' : 'text-[#525B76]'
                                    }`}
                                  >
                                    {cycleTag}
                                  </span>
                                </div>
                                <p
                                  className={`text-[11px] font-semibold tabular-nums mt-0.5 ${
                                    isChecked ? 'text-[#7AE884]' : 'text-[#B84A00]'
                                  }`}
                                >
                                  {formatFCFA(inv.remainingAmount)}
                                </p>
                              </button>
                            );
                          })}
                        </div>

                        {/* Détail / ajustement manuel pour paiement partiel ou multi-cycles */}
                        {selectedInvoiceIds.length > 0 && (
                          <div className="space-y-1.5 cs-inset p-3 text-xs">
                            <div className="flex items-center justify-between text-[11px] text-[#525B76]">
                              <span>
                                {manualAllocMode
                                  ? 'Répartition manuelle activée'
                                  : 'Répartition automatique sur les cycles choisis'}
                              </span>
                              {manualAllocMode && (
                                <button
                                  type="button"
                                  onClick={() => setManualAllocMode(false)}
                                  className="font-semibold text-[#202A55] underline cursor-pointer"
                                >
                                  Répartir automatiquement
                                </button>
                              )}
                            </div>
                            {studentUnpaidInvoices
                              .filter((inv) => selectedInvoiceIds.includes(inv.id))
                              .map((inv) => {
                                const invPeriod = resolveTreasuryPeriodForDate(inv.cycleEndDate || inv.cycleStartDate);
                                const allocated = allocInputs[inv.id] || 0;
                                return (
                                  <div
                                    key={inv.id}
                                    className="flex items-center justify-between gap-2 pt-1.5 first:pt-0"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-semibold text-[#202A55] truncate">
                                        {getShortSchoolCycleLabel(invPeriod)}{' '}
                                        <span className="font-normal text-[#525B76]">
                                          ({formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)})
                                        </span>
                                      </p>
                                      <p className="text-[11px] text-[#525B76] font-mono">
                                        {inv.invoiceNumber} · Reste {formatFCFA(inv.remainingAmount)}
                                      </p>
                                    </div>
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
                                      className="cs-input w-28 min-h-[40px] px-2 text-right font-semibold tabular-nums bg-white shrink-0"
                                    />
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="space-y-3 text-xs">
              {payMode === 'individuel' && (
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    3. Saisir le montant (FCFA) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={cashReceived}
                    onChange={(e) => setCashReceived(Math.max(0, Number(e.target.value)))}
                    placeholder="Ex. 10 000"
                    className="cs-input w-full min-h-[48px] px-3 text-base font-bold tabular-nums"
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
                  <p className="mt-1 text-[11px] text-[#525B76]">
                    Affectation interne : règle le cycle choisi sans créer de nouvelle entrée de trésorerie.
                  </p>
                </div>
              )}

              {/* 4. Mode de paiement (3 boutons tactiles simples : Espèces / Mobile Money / Autre) */}
              <div className="space-y-2">
                <label className="block font-semibold text-[#202A55]">
                  4. Mode de paiement *
                </label>
                {(() => {
                  const isMobile =
                    payMethod === 'wave' ||
                    payMethod === 'orange_money' ||
                    payMethod === 'mtn_momo' ||
                    payMethod === 'moov_money';
                  const isOther = payMethod === 'virement' || payMethod === 'cheque';
                  return (
                    <>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setPayMethod('especes')}
                          className={`min-h-[44px] rounded-xl border px-2 text-xs font-bold transition-colors cursor-pointer ${
                            payMethod === 'especes'
                              ? 'bg-[#202A55] border-[#202A55] text-white'
                              : 'bg-white border-[#DFE0E1] text-[#202A55] hover:border-[#202A55]/40'
                          }`}
                        >
                          Espèces
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isMobile) setPayMethod('wave');
                          }}
                          className={`min-h-[44px] rounded-xl border px-2 text-xs font-bold transition-colors cursor-pointer ${
                            isMobile
                              ? 'bg-[#202A55] border-[#202A55] text-white'
                              : 'bg-white border-[#DFE0E1] text-[#202A55] hover:border-[#202A55]/40'
                          }`}
                        >
                          Mobile Money
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isOther) setPayMethod('virement');
                          }}
                          className={`min-h-[44px] rounded-xl border px-2 text-xs font-bold transition-colors cursor-pointer ${
                            isOther
                              ? 'bg-[#202A55] border-[#202A55] text-white'
                              : 'bg-white border-[#DFE0E1] text-[#202A55] hover:border-[#202A55]/40'
                          }`}
                        >
                          Autre
                        </button>
                      </div>

                      {isMobile && (
                        <div className="flex flex-wrap gap-1.5">
                          {(['wave', 'orange_money', 'mtn_momo', 'moov_money'] as PaymentMethod[]).map(
                            (m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setPayMethod(m)}
                                className={`min-h-[36px] px-3 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                  payMethod === m
                                    ? 'bg-[#F0F4FD] border-[#063199]/50 text-[#063199]'
                                    : 'bg-white border-[#DFE0E1] text-[#525B76]'
                                }`}
                              >
                                {PAYMENT_METHOD_LABELS[m]}
                              </button>
                            )
                          )}
                        </div>
                      )}

                      {isOther && (
                        <div className="flex flex-wrap gap-1.5">
                          {(['virement', 'cheque'] as PaymentMethod[]).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setPayMethod(m)}
                              className={`min-h-[36px] px-3 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                payMethod === m
                                  ? 'bg-[#F0F4FD] border-[#063199]/50 text-[#063199]'
                                  : 'bg-white border-[#DFE0E1] text-[#525B76]'
                              }`}
                            >
                              {PAYMENT_METHOD_LABELS[m]}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Date réelle d’encaissement
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                  <p className="mt-1 text-[10px] text-[#525B76]">
                    Entre en trésorerie à cette date ; le cycle réglé reste celui de l’échéance.
                  </p>
                  {closedPeriodForPayDate && (
                    <p className="mt-1 text-[11px] font-semibold text-rose-700">
                      Période clôturée ({closedPeriodForPayDate.reference}) : choisissez une date ouverte.
                    </p>
                  )}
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
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Référence externe (optionnel)
                  </label>
                  <input
                    value={externalRef}
                    onChange={(e) => setExternalRef(e.target.value)}
                    placeholder="Wave / OM / Moov / Chèque"
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">Notes</label>
                  <input
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
              </div>
            </div>

            {payMode === 'individuel' && selectedStudentId && indivPreview.totalEntered > 0 && (
              <div className="rounded-xl border border-[#202A55]/20 bg-[#F0F4FD] px-4 py-3.5 text-xs space-y-2">
                <div className="flex items-center justify-between text-[#202A55]">
                  <span>Montant reçu</span>
                  <strong className="text-sm tabular-nums">{formatFCFA(cashReceived)}</strong>
                </div>
                {creditToUse > 0 && (
                  <div className="flex items-center justify-between text-[#525B76]">
                    <span>Crédit élève utilisé (interne)</span>
                    <strong className="tabular-nums">{formatFCFA(creditToUse)}</strong>
                  </div>
                )}
                <div className="flex items-center justify-between text-[#202A55]">
                  <span>Affecté aux échéances</span>
                  <strong className="tabular-nums">{formatFCFA(indivPreview.allocatedTotal)}</strong>
                </div>
                {indivPreview.surplusToCredit > 0 && (
                  <div className="flex items-center justify-between text-[#B84A00]">
                    <span>Avance / crédit élève</span>
                    <strong className="tabular-nums">{formatFCFA(indivPreview.surplusToCredit)}</strong>
                  </div>
                )}
                <div className="flex items-center justify-between text-[#525B76]">
                  <span>Date réelle d’encaissement</span>
                  <strong className="tabular-nums text-[#202A55]">{formatDateFr(payDate)}</strong>
                </div>
                <div className="flex items-center justify-between text-[#202A55]">
                  <span>Cycle réglé</span>
                  <strong className="tabular-nums text-right">
                    {indivPreview.settledCycleNames.length > 0
                      ? indivPreview.settledCycleNames.join(', ')
                      : 'Aucun (crédit élève)'}
                  </strong>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-[#202A55]/15 text-[#202A55]">
                  <span>Reste à payer</span>
                  <strong
                    className={`text-sm tabular-nums ${
                      indivPreview.remainingDueAfter === 0 ? 'text-[#0C7516]' : 'text-[#B84A00]'
                    }`}
                  >
                    {formatFCFA(indivPreview.remainingDueAfter)}
                  </strong>
                </div>
              </div>
            )}

            {payMode === 'individuel' &&
              indivPreview.allocatedTotal > indivPreview.totalEntered && (
                <BannerAlert tone="danger">
                  <strong>Affectation supérieure aux fonds :</strong> le total affecté ({formatFCFA(indivPreview.allocatedTotal)}) dépasse les fonds disponibles ({formatFCFA(indivPreview.totalEntered)}). Cliquez sur « Répartir automatiquement » ou ajustez les montants.
                </BannerAlert>
              )}

            {payMode === 'individuel' &&
              selectedStudentId &&
              indivPreview.surplusToCredit > 0 &&
              indivPreview.allocatedTotal <= indivPreview.totalEntered && (
                <div className="rounded-xl border border-[#F47214]/45 bg-[#FFF8F1] p-3.5 text-xs space-y-2.5">
                  <p className="font-semibold text-[#8A3B00]">
                    Reliquat non affecté : {formatFCFA(indivPreview.surplusToCredit)}
                  </p>
                  <p className="text-[#525B76]">
                    Aucun crédit élève n’est créé automatiquement. Choisissez comment traiter ce montant :
                  </p>
                  {nextUncheckedInvoice && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualAllocMode(false);
                        setSelectedInvoiceIds((prev) =>
                          prev.includes(nextUncheckedInvoice.id)
                            ? prev
                            : [...prev, nextUncheckedInvoice.id]
                        );
                      }}
                      className="cs-btn-secondary w-full min-h-[42px] px-3 text-xs font-semibold"
                    >
                      Affecter à l’échéance suivante ({formatDateFr(nextUncheckedInvoice.cycleStartDate)} → {formatDateFr(nextUncheckedInvoice.cycleEndDate)})
                    </button>
                  )}
                  <label className="flex items-start gap-2.5 text-[#202A55] font-semibold cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={surplusCreditConfirmed}
                      onChange={(e) => setSurplusCreditConfirmed(e.target.checked)}
                      className="w-4 h-4 mt-0.5 accent-[#202A55] shrink-0"
                    />
                    <span>
                      Je confirme conserver {formatFCFA(indivPreview.surplusToCredit)} en crédit élève pour de futurs cycles.
                    </span>
                  </label>
                </div>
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

      {/* TAB 5a: Historique et rapports (Opérations, exports CSV & clôtures archivées) */}
      {tab === 'historique' && (
        <div className="space-y-4">
          <div className="cs-panel p-4 sm:p-5 space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#202A55]">Historique et rapports</h2>
                <p className="text-[#525B76] mt-0.5">
                  Consultez, filtrez et exportez toutes les opérations financières réelles.
                </p>
              </div>
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setExportsMenuOpen((v) => !v)}
                  aria-expanded={exportsMenuOpen}
                  className="cs-btn-secondary min-h-[42px] px-3.5 text-xs font-semibold flex items-center gap-2"
                >
                  <Download className="w-4 h-4 text-[#202A55]" />
                  Exporter
                  <ChevronDown
                    className={`w-4 h-4 text-[#525B76] transition-transform ${
                      exportsMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {exportsMenuOpen && (
                  <div className="sm:absolute sm:right-0 mt-2 w-full sm:w-64 rounded-xl border border-[#DFE0E1] bg-white shadow-[0_8px_24px_rgba(32,42,85,0.12)] p-1.5 z-20 space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        const csv = toCsvString(
                          ['Date réelle', 'Cycle(s) scolaire(s)', 'Référence', 'Nature', 'Libellé', 'Canal', 'Sens', 'Montant (FCFA)'],
                          filteredHistoryEntries.map((entry) => {
                            const cycleLabel =
                              entry.kind === 'encaissement_eleve'
                                ? (settledCyclesByPaymentId.get(entry.id.replace(/^pay_/, '')) || []).join(' + ') ||
                                  'Trop-perçu / non affecté'
                                : entry.date && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
                                  ? getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(entry.date))
                                  : '';
                            return [
                              entry.date,
                              cycleLabel,
                              entry.reference,
                              entry.kind,
                              entry.label,
                              PAYMENT_METHOD_LABELS[entry.method],
                              entry.direction === 'entree' ? 'Entrée' : 'Sortie',
                              entry.direction === 'entree' ? entry.amount : -entry.amount,
                            ];
                          })
                        );
                        triggerFileDownload(
                          `cap_savoir_operations_${histStartDate}_${histEndDate}.csv`,
                          csv,
                          'text/csv;charset=utf-8;'
                        );
                        setBillingSyncMsg(
                          `Export CSV téléchargé (${filteredHistoryEntries.length} opération(s)).`
                        );
                        setExportsMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] px-3 rounded-lg text-left text-xs font-semibold text-[#202A55] hover:bg-[#F5F6F9] flex items-center gap-2 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-[#0C7516] shrink-0" />
                      Opérations filtrées (CSV)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const rows = payments
                          .filter((p) => p.paymentDate >= histStartDate && p.paymentDate <= histEndDate)
                          .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
                        const csv = toCsvString(
                          [
                            'Date encaissement',
                            'Reçu',
                            'Élève',
                            'Cycle(s) réglé(s)',
                            'Mode',
                            'Espèces/Reçu (FCFA)',
                            'Crédit appliqué (FCFA)',
                            'Remboursé (FCFA)',
                            'Statut',
                          ],
                          rows.map((p) => {
                            const stu = studentById.get(p.studentId);
                            return [
                              p.paymentDate,
                              p.receiptNumber,
                              stu ? `${stu.lastName} ${stu.firstName}` : p.studentId,
                              (settledCyclesByPaymentId.get(p.id) || []).join(', '),
                              PAYMENT_METHOD_LABELS[p.method],
                              p.amountCashReceived,
                              p.creditApplied,
                              p.refundedAmount,
                              p.status,
                            ];
                          })
                        );
                        triggerFileDownload(
                          `cap_savoir_paiements_${histStartDate}_${histEndDate}.csv`,
                          csv,
                          'text/csv;charset=utf-8;'
                        );
                        setBillingSyncMsg(`Export paiements téléchargé (${rows.length} reçu(s)).`);
                        setExportsMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] px-3 rounded-lg text-left text-xs font-semibold text-[#202A55] hover:bg-[#F5F6F9] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-[#202A55] shrink-0" />
                      Paiements & reçus (CSV)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const csv = toCsvString(
                          ['Matricule', 'Élève', 'Parent / Tuteur', 'Téléphone', 'Échéances dues', 'Total dû (FCFA)', 'Statut'],
                          allUnpaidStudents.map(({ student, standing }) => [
                            student.matricule,
                            `${student.lastName} ${student.firstName}`,
                            student.guardianName,
                            student.guardianPhone,
                            standing.unpaidInvoices.length,
                            standing.totalBalanceDue,
                            standing.shouldBeSuspended
                              ? 'Suspension'
                              : standing.isLate
                                ? 'En retard'
                                : 'À régler',
                          ])
                        );
                        triggerFileDownload(
                          `cap_savoir_impayes_${today}.csv`,
                          csv,
                          'text/csv;charset=utf-8;'
                        );
                        setBillingSyncMsg(
                          `Export impayés téléchargé (${allUnpaidStudents.length} élève(s)).`
                        );
                        setExportsMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] px-3 rounded-lg text-left text-xs font-semibold text-[#202A55] hover:bg-[#F5F6F9] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-[#B84A00] shrink-0" />
                      Impayés actuels (CSV)
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setHistStartDate(currentTreasuryPeriod.startDate);
                  setHistEndDate(currentTreasuryPeriod.endDate);
                }}
                className="cs-btn-secondary min-h-[40px] px-3 text-xs"
              >
                Cycle en cours
              </button>
              <button
                type="button"
                onClick={() => {
                  setHistStartDate(currentSchoolYear.startDate);
                  setHistEndDate(currentSchoolYear.endDate);
                }}
                className="cs-btn-secondary min-h-[40px] px-3 text-xs"
              >
                Année scolaire {currentSchoolYear.label}
              </button>
              {(histTypeFilter !== 'tous' ||
                histStudentFilter !== 'ALL' ||
                histCycleFilter !== 'ALL' ||
                histMethodFilter !== 'ALL' ||
                histSearch.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setHistTypeFilter('tous');
                    setHistStudentFilter('ALL');
                    setHistCycleFilter('ALL');
                    setHistMethodFilter('ALL');
                    setHistSearch('');
                  }}
                  className="min-h-[40px] px-2.5 text-xs font-semibold text-[#063199] hover:underline cursor-pointer"
                >
                  Réinitialiser les filtres
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="date"
                value={histStartDate}
                onChange={(e) => setHistStartDate(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
                aria-label="Date de début"
              />
              <input
                type="date"
                value={histEndDate}
                onChange={(e) => setHistEndDate(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
                aria-label="Date de fin"
              />
              <select
                value={histTypeFilter}
                onChange={(e) =>
                  setHistTypeFilter(
                    e.target.value as
                      | 'tous'
                      | 'encaissement_eleve'
                      | 'autre_recette'
                      | 'depense'
                      | 'remboursement'
                  )
                }
                className="cs-input min-h-[44px] px-3 font-medium"
                aria-label="Filtrer par type d’opération"
              >
                <option value="tous">Toutes les opérations</option>
                <option value="encaissement_eleve">Encaissements élèves</option>
                <option value="autre_recette">Autres recettes</option>
                <option value="depense">Dépenses</option>
                <option value="remboursement">Remboursements</option>
              </select>
              <select
                value={histMethodFilter}
                onChange={(e) => setHistMethodFilter(e.target.value as PaymentMethod | 'ALL')}
                className="cs-input min-h-[44px] px-3 font-medium"
                aria-label="Filtrer par mode de paiement"
              >
                <option value="ALL">Tous modes</option>
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
              <select
                value={histStudentFilter}
                onChange={(e) => setHistStudentFilter(e.target.value)}
                className="cs-input min-h-[44px] px-3 font-medium"
                aria-label="Filtrer par élève"
              >
                <option value="ALL">Tous les élèves</option>
                {[...students]
                  .sort((a, b) => a.lastName.localeCompare(b.lastName))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.lastName.toUpperCase()} {s.firstName} ({s.matricule})
                    </option>
                  ))}
              </select>
              <select
                value={histCycleFilter}
                onChange={(e) => setHistCycleFilter(e.target.value)}
                className="cs-input min-h-[44px] px-3 font-medium"
                aria-label="Filtrer par cycle d’échéance"
              >
                <option value="ALL">Tous les cycles</option>
                {schoolCycles.map((p) => (
                  <option key={p.key} value={p.key}>
                    {getShortSchoolCycleLabel(p)} ({formatDateFr(p.startDate)} → {formatDateFr(p.endDate)})
                  </option>
                ))}
              </select>
              <div className="relative sm:col-span-2">
                <Search className="w-4 h-4 text-[#525B76]/60 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={histSearch}
                  onChange={(e) => setHistSearch(e.target.value)}
                  placeholder="Reçu, élève, libellé, référence..."
                  className="cs-input w-full min-h-[44px] pl-9 pr-3 text-xs"
                />
              </div>
            </div>
          </div>

          <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <StatCard
              label="Entrées filtrées"
              value={`+${formatFCFA(filteredHistoryTotals.inflows)}`}
              icon={<Wallet className="w-5 h-5" />}
              tone="teal"
            />
            <StatCard
              label="Sorties filtrées"
              value={`−${formatFCFA(filteredHistoryTotals.outflows)}`}
              icon={<ArrowDownRight className="w-5 h-5" />}
              tone={filteredHistoryTotals.outflows > 0 ? 'orange' : 'navy'}
            />
            <StatCard
              label="Solde net filtré"
              value={formatFCFA(filteredHistoryTotals.net)}
              icon={<TrendingUp className="w-5 h-5" />}
              tone={filteredHistoryTotals.net >= 0 ? 'navy' : 'danger'}
            />
          </section>

          <SectionCard
            title={`Opérations (${filteredHistoryEntries.length})`}
            subtitle={`Du ${formatDateFr(histStartDate)} au ${formatDateFr(histEndDate)}`}
            icon={<History className="w-4 h-4" />}
          >
            {filteredHistoryEntries.length === 0 ? (
              <EmptyState
                icon={<Receipt className="w-5 h-5" />}
                title="Aucune opération trouvée"
                description="Ajustez la période, le type ou la recherche."
              />
            ) : (
              <div className="divide-y divide-[#DFE0E1]/70 max-h-[520px] overflow-y-auto text-xs">
                {filteredHistoryEntries.map((entry) => {
                  const stu = entry.studentId ? studentById.get(entry.studentId) : undefined;
                  const payDoc =
                    entry.kind === 'encaissement_eleve'
                      ? paymentById.get(entry.id.replace(/^pay_/, ''))
                      : undefined;
                  const settledCycles = payDoc ? settledCyclesByPaymentId.get(payDoc.id) || [] : [];
                  return (
                    <div
                      key={entry.id}
                      className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#202A55] truncate">
                          {stu ? `${stu.lastName.toUpperCase()} ${stu.firstName} · ` : ''}
                          {entry.label}
                        </p>
                        <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                          {formatDateFr(entry.date)} · {PAYMENT_METHOD_LABELS[entry.method]} ·{' '}
                          <span className="font-mono">{entry.reference}</span>
                          {settledCycles.length > 0
                            ? ` · Cycle : ${settledCycles.join(', ')}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            entry.direction === 'entree' ? 'text-[#0C7516]' : 'text-rose-700'
                          }`}
                        >
                          {entry.direction === 'entree' ? '+' : '−'}
                          {formatFCFA(entry.amount)}
                        </span>
                        {payDoc && (
                          <button
                            type="button"
                            onClick={() => {
                              setReceiptRefund(null);
                              setReceiptFamilyBatch([]);
                              setReceiptPayment(payDoc);
                              setReceiptReprint(true);
                            }}
                            className="cs-btn-secondary min-h-[36px] px-2.5 text-[11px]"
                          >
                            <Printer className="w-3.5 h-3.5" /> Reçu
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

      {/* TAB 5b: Échéances, Retards & Suspensions */}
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
                <label className="block font-semibold text-[#202A55] mb-1">Mode de paiement</label>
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
                <label className="block font-semibold text-[#202A55] mb-1">Date réelle de paiement</label>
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
                  Référence externe (facultatif)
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
            title={`Dépenses (${expenses.length}) & autres recettes (${otherRevenues.length})`}
            subtitle="Filtrez par cycle scolaire pour suivre exactement les entrées et sorties effectuées"
            icon={<Receipt className="w-4 h-4" />}
            action={
              <button
                type="button"
                onClick={() => setTab('historique')}
                className="min-h-[44px] px-2.5 text-xs font-semibold text-[#063199] hover:underline flex items-center gap-1 cursor-pointer"
              >
                Historique complet <ArrowRight className="w-3.5 h-3.5" />
              </button>
            }
            bodyClassName="space-y-3"
          >
            {(expenses.length > 0 || otherRevenues.length > 0) && (
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    aria-label="Filtrer dépenses et autres recettes par cycle"
                    value={expenseCycleFilter}
                    onChange={(e) => setExpenseCycleFilter(e.target.value)}
                    className="cs-input min-h-[44px] px-3 text-xs font-semibold text-[#202A55] sm:w-64 shrink-0"
                  >
                    <option value="tous">Tous les cycles</option>
                    {cycleCashFlowsDesc.map((cf) => (
                      <option key={cf.period.key} value={cf.period.key}>
                        {cf.shortLabel} ({formatDateFr(cf.period.startDate)} → {formatDateFr(cf.period.endDate)})
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 text-xs font-semibold">
                    {(
                      [
                        { id: 'tous', label: 'Toutes' },
                        { id: 'depense', label: 'Dépenses' },
                        { id: 'recette', label: 'Autres recettes' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setExpenseKindFilter(item.id)}
                        className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          expenseKindFilter === item.id
                            ? 'bg-white text-[#202A55] shadow-xs'
                            : 'text-[#525B76] hover:text-[#202A55]'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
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
                  {(expenseSearch || expenseCycleFilter !== 'tous' || expenseKindFilter !== 'tous') && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpenseSearch('');
                        setExpenseCycleFilter('tous');
                        setExpenseKindFilter('tous');
                      }}
                      className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0"
                      aria-label="Réinitialiser les filtres"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
            {(() => {
              const q = expenseSearch.trim().toLowerCase();
              const combinedRows = [
                ...expenses.map((e) => ({ ...e, kind: 'depense' as const, date: e.expenseDate })),
                ...otherRevenues.map((r) => ({ ...r, kind: 'recette' as const, date: r.revenueDate })),
              ]
                .map((row) => {
                  const rowCycle =
                    row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
                      ? resolveTreasuryPeriodForDate(row.date)
                      : null;
                  return { ...row, cycleKey: rowCycle?.key || '', cycleLabel: rowCycle ? getShortSchoolCycleLabel(rowCycle) : '' };
                })
                .filter((row) => {
                  if (expenseKindFilter !== 'tous' && row.kind !== expenseKindFilter) return false;
                  if (expenseCycleFilter !== 'tous' && row.cycleKey !== expenseCycleFilter) return false;
                  if (!q) return true;
                  return `${row.reference} ${row.category} ${row.description} ${row.externalRef || ''} ${row.cycleLabel}`
                    .toLowerCase()
                    .includes(q);
                })
                .sort((a, b) => b.date.localeCompare(a.date));

              let validExpensesTotal = 0;
              let validRevenuesTotal = 0;
              for (const row of combinedRows) {
                if (row.status !== 'validee') continue;
                if (row.kind === 'depense') validExpensesTotal += row.amount;
                else validRevenuesTotal += row.amount;
              }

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
                <div className="space-y-3">
                  <div className="grid grid-cols-3 divide-x divide-[#DFE0E1]/80 rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/70 px-3 py-2.5 text-xs">
                    <div className="pr-2 min-w-0">
                      <p className="text-[11px] text-[#525B76]">Dépenses</p>
                      <p className="font-bold tabular-nums text-rose-700 mt-0.5 truncate">
                        −{formatFCFA(validExpensesTotal)}
                      </p>
                    </div>
                    <div className="px-2 min-w-0">
                      <p className="text-[11px] text-[#525B76]">Autres recettes</p>
                      <p className="font-bold tabular-nums text-[#0C7516] mt-0.5 truncate">
                        +{formatFCFA(validRevenuesTotal)}
                      </p>
                    </div>
                    <div className="pl-2 min-w-0">
                      <p className="text-[11px] text-[#525B76]">Solde net</p>
                      <p
                        className={`font-bold tabular-nums mt-0.5 truncate ${
                          validRevenuesTotal - validExpensesTotal >= 0
                            ? 'text-[#202A55]'
                            : 'text-rose-700'
                        }`}
                      >
                        {validRevenuesTotal - validExpensesTotal >= 0 ? '+' : '−'}
                        {formatFCFA(Math.abs(validRevenuesTotal - validExpensesTotal))}
                      </p>
                    </div>
                  </div>
                  <div className="divide-y divide-[#DFE0E1]/70 text-xs">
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
                            {row.cycleLabel ? ` · Cycle ${row.cycleLabel}` : ''}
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
                              className="min-h-[44px] px-2.5 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                            >
                              Corriger
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </SectionCard>
        </div>
      )}

      {/* TAB 2: Suivi financier par cycle scolaire (échéances & affectations — PAS une caisse) */}
      {tab === 'caisse' && (
        <div className="space-y-4">
          <div className="cs-panel p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
              <div>
                <h2 className="text-base font-bold text-[#202A55]">Suivi financier par cycle</h2>
                <p className="text-xs text-[#525B76] mt-0.5">
                  Règle unifiée : recettes scolaires rattachées à la fin du cycle individuel de l’élève (cycleEndDate) · dépenses rattachées à la période scolaire de leur date de réalisation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('coherence')}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Audit de concordance
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#202A55] mb-1">
                Cycle (1er–20 sept. 2026 puis du 21 au 20)
              </label>
              <select
                value={selectedSchoolCycle.key}
                onChange={(e) => setSelectedSchoolCycleKey(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm font-semibold text-[#202A55]"
              >
                {schoolCycles.map((p) => {
                  const isCurrent = p.key === currentTreasuryPeriod.key;
                  const statusLabel =
                    p.endDate < today ? 'Passé' : isCurrent ? 'En cours' : 'À venir';
                  return (
                    <option key={p.key} value={p.key}>
                      {getShortSchoolCycleLabel(p)} ({formatDateFr(p.startDate)} → {formatDateFr(p.endDate)}) · {statusLabel}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* Hiérarchie visuelle unifiée : Montant réglé en chiffre principal + décomposition cohérente */}
          {(() => {
            const emittedRem = schoolCycleSummary.invoiceRows.reduce(
              (acc, r) => acc + r.remainingDue,
              0
            );
            const lateRem = schoolCycleSummary.invoiceRows
              .filter((r) => r.isLate)
              .reduce((acc, r) => acc + r.remainingDue, 0);
            const totalExp = schoolCycleSummary.totalExpected;
            const settledPct =
              totalExp > 0 ? Math.min(100, (schoolCycleSummary.netSettled / totalExp) * 100) : 0;
            const emittedPct =
              totalExp > 0 ? Math.min(100 - settledPct, (emittedRem / totalExp) * 100) : 0;
            const projPct =
              totalExp > 0
                ? Math.min(
                    Math.max(0, 100 - settledPct - emittedPct),
                    (schoolCycleSummary.projectedExpected / totalExp) * 100
                  )
                : 0;
            const coherenceDelta =
              totalExp -
              (schoolCycleSummary.netSettled + emittedRem + schoolCycleSummary.projectedExpected);
            const cycleStatusLabel =
              selectedSchoolCycle.key === currentTreasuryPeriod.key
                ? 'En cours'
                : selectedSchoolCycle.endDate < today
                  ? 'Passé'
                  : 'À venir';
            const emittedUnpaidCount =
              schoolCycleSummary.lateInvoicesCount +
              schoolCycleSummary.partialCount +
              schoolCycleSummary.dueNowCount;
            return (
              <section className="rounded-2xl bg-[#202A55] text-white p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-bold text-white">
                    Suivi du cycle · {schoolCycleSummary.shortLabel}
                  </p>
                  <p className="text-xs text-white/75 tabular-nums">
                    {formatDateFr(selectedSchoolCycle.startDate)} → {formatDateFr(selectedSchoolCycle.endDate)} · {cycleStatusLabel}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-semibold text-white/75">Montant réglé</p>
                  <p className="text-[32px] sm:text-[38px] font-extrabold tracking-tight text-[#6EE7B7] tabular-nums leading-[1.06] mt-0.5 break-words">
                    {formatFCFA(schoolCycleSummary.netSettled)}
                  </p>
                  <p className="text-xs text-white/75 mt-1 tabular-nums">
                    {schoolCycleSummary.settlementRatePercent === null
                      ? 'Aucune échéance sur ce cycle'
                      : `${schoolCycleSummary.settlementRatePercent} % recouvré sur ${formatFCFA(totalExp)}`}
                    {schoolCycleSummary.advanceSettledAmount > 0
                      ? ` · dont ${formatFCFA(schoolCycleSummary.advanceSettledAmount)} anticipé(s)`
                      : ''}
                  </p>
                </div>

                <div
                  className="h-4 w-full rounded-full bg-white/15 overflow-hidden flex text-[11px] font-bold tabular-nums"
                  role="img"
                  aria-label={`Répartition : ${formatFCFA(schoolCycleSummary.netSettled)} réglés, ${formatFCFA(emittedRem)} émis restant dû, ${formatFCFA(schoolCycleSummary.projectedExpected)} à venir`}
                >
                  {settledPct > 0 && (
                    <div
                      className="h-full bg-[#34D399] text-[#052E16] flex items-center justify-center transition-all overflow-hidden"
                      style={{ width: `${settledPct}%` }}
                    >
                      {settledPct >= 18 ? `${Math.round(settledPct)}%` : ''}
                    </div>
                  )}
                  {emittedPct > 0 && (
                    <div
                      className="h-full bg-[#F59E0B] text-[#202A55] flex items-center justify-center transition-all overflow-hidden"
                      style={{ width: `${emittedPct}%` }}
                    >
                      {emittedPct >= 18 ? `${Math.round(emittedPct)}%` : ''}
                    </div>
                  )}
                  {projPct > 0 && (
                    <div
                      className="h-full bg-[#93C5FD] text-[#172554] flex items-center justify-center transition-all overflow-hidden"
                      style={{ width: `${projPct}%` }}
                    >
                      {projPct >= 18 ? `${Math.round(projPct)}%` : ''}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 divide-x divide-white/15 border-t border-white/12 pt-3">
                  <div className="pr-3 min-w-0">
                    <p className="text-[11px] text-white/75">Total attendu</p>
                    <p className="text-base sm:text-lg font-extrabold tabular-nums text-white mt-0.5 break-words">
                      {formatFCFA(totalExp)}
                    </p>
                    <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                      {schoolCycleSummary.totalInstallmentsCount} échéance{schoolCycleSummary.totalInstallmentsCount > 1 ? 's' : ''} · {schoolCycleSummary.emittedInvoicesCount} émise{schoolCycleSummary.emittedInvoicesCount > 1 ? 's' : ''} · {schoolCycleSummary.projectedInvoicesCount} à venir
                    </p>
                  </div>
                  <div className="pl-3 min-w-0">
                    <p className="text-[11px] text-white/75">Reste à payer</p>
                    <p className="text-base sm:text-lg font-extrabold tabular-nums text-[#FCD34D] mt-0.5 break-words">
                      {formatFCFA(schoolCycleSummary.remainingDue)}
                    </p>
                    <p className="text-[11px] text-white/70 mt-0.5">
                      Attendu − réglé et affecté
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 divide-x divide-white/12 border-t border-white/12 pt-3">
                  <div className="pr-2 sm:pr-3 min-w-0">
                    <p className="text-[11px] text-white/75">Émis restant dû</p>
                    <p className="text-sm sm:text-base font-extrabold tabular-nums text-[#FCD34D] mt-0.5 break-words">
                      {formatFCFA(emittedRem)}
                    </p>
                    <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                      {emittedUnpaidCount} émise{emittedUnpaidCount > 1 ? 's' : ''}
                    </p>
                  </div>
                  <div className="px-2 sm:px-3 min-w-0">
                    <p className="text-[11px] text-white/75">À venir</p>
                    <p className="text-sm sm:text-base font-extrabold tabular-nums text-[#BFDBFE] mt-0.5 break-words">
                      {formatFCFA(schoolCycleSummary.projectedExpected)}
                    </p>
                    <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                      {schoolCycleSummary.projectedInvoicesCount} non émise{schoolCycleSummary.projectedInvoicesCount > 1 ? 's' : ''}
                    </p>
                  </div>
                  <div className="pl-2 sm:pl-3 min-w-0">
                    <p className="text-[11px] text-white/75">Impayés en retard</p>
                    <p className="text-sm sm:text-base font-extrabold tabular-nums text-[#FCA5A5] mt-0.5 break-words">
                      {formatFCFA(lateRem)}
                    </p>
                    <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                      {schoolCycleSummary.lateInvoicesCount} · inclus émis dû
                    </p>
                  </div>
                </div>

                {(coherenceDelta !== 0 || lateRem > emittedRem) && (
                  <p className="text-xs font-semibold text-[#FCA5A5] border-t border-white/15 pt-2.5 tabular-nums">
                    Écart de cohérence : {formatFCFA(coherenceDelta)} entre total attendu et somme (réglé + émis dû + à venir).
                  </p>
                )}

                <p className="text-[11px] text-white/75 leading-snug tabular-nums">
                  Recettes rattachées à la fin du cycle individuel (cycleEndDate) · distinct de la trésorerie réelle.
                </p>
              </section>
            );
          })()}

          {(schoolCycleSummary.refundedOnCycle > 0 ||
            schoolCycleSummary.cancelledAllocationsCount > 0 ||
            schoolCycleSummary.lateInvoicesCount > 0) && (
            <div className="space-y-2">
              {schoolCycleSummary.refundedOnCycle > 0 && (
                <BannerAlert tone="warning">
                  <strong>Remboursements affectant ce cycle :</strong> −
                  {formatFCFA(schoolCycleSummary.refundedOnCycle)} déduits du montant réglé (historique conservé).
                </BannerAlert>
              )}
              {schoolCycleSummary.cancelledAllocationsCount > 0 && (
                <BannerAlert tone="info">
                  <strong>Paiements annulés exclus :</strong> {schoolCycleSummary.cancelledAllocationsCount}{' '}
                  affectation(s) annulée(s) ({formatFCFA(schoolCycleSummary.cancelledAllocationsAmount)}) non comptées dans le montant réglé.
                </BannerAlert>
              )}
              {schoolCycleSummary.lateInvoicesCount > 0 && (
                <BannerAlert tone="danger">
                  <strong>Retards de règlement :</strong> {schoolCycleSummary.lateInvoicesCount}{' '}
                  échéance(s) de ce cycle non soldée(s) après le {formatDateFr(selectedSchoolCycle.endDate)}.
                </BannerAlert>
              )}
            </div>
          )}

          {selectedCycleCashFlow && (() => {
            const cycleAccountingRevenue =
              schoolCycleSummary.netSettled + selectedCycleCashFlow.otherRevenueInflows;
            const cycleAccountingExpenses = selectedCycleCashFlow.expenseOutflows;
            const cycleAccountingNet = cycleAccountingRevenue - cycleAccountingExpenses;
            return (
              <SectionCard
                title={`Résultat comptable du cycle (${schoolCycleSummary.shortLabel})`}
                subtitle={`Recettes scolaires par fin de cycle individuel (cycleEndDate) et autres recettes / dépenses par date de réalisation (${formatDateFr(selectedSchoolCycle.startDate)} → ${formatDateFr(selectedSchoolCycle.endDate)})`}
                icon={<TrendingUp className="w-4 h-4" />}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#DFE0E1]/80 rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/70 px-3.5 py-3 text-xs">
                  <div className="pb-2.5 sm:pb-0 sm:pr-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Recettes rattachées au cycle</p>
                    <p className="text-base font-bold tabular-nums text-[#0C7516] mt-0.5">
                      +{formatFCFA(cycleAccountingRevenue)}
                    </p>
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      Écolages (cycleEndDate) {formatFCFA(schoolCycleSummary.netSettled)}
                      {selectedCycleCashFlow.otherRevenueInflows > 0
                        ? ` · Autres ${formatFCFA(selectedCycleCashFlow.otherRevenueInflows)}`
                        : ''}
                    </p>
                  </div>
                  <div className="py-2.5 sm:py-0 sm:px-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Dépenses validées du cycle</p>
                    <p className="text-base font-bold tabular-nums text-rose-700 mt-0.5">
                      −{formatFCFA(cycleAccountingExpenses)}
                    </p>
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      {selectedCycleCashFlow.expensesCount} dépense{selectedCycleCashFlow.expensesCount > 1 ? 's' : ''} sur la période
                    </p>
                  </div>
                  <div className="pt-2.5 sm:pt-0 sm:pl-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Résultat net du cycle</p>
                    <p
                      className={`text-base font-bold tabular-nums mt-0.5 ${
                        cycleAccountingNet >= 0 ? 'text-[#202A55]' : 'text-rose-700'
                      }`}
                    >
                      {cycleAccountingNet >= 0 ? '+' : '−'}
                      {formatFCFA(Math.abs(cycleAccountingNet))}
                    </p>
                    <p className="text-[11px] text-[#525B76] mt-0.5">
                      Recettes du cycle − dépenses de la période
                    </p>
                  </div>
                </div>
              </SectionCard>
            );
          })()}

          {selectedCycleCashFlow && (
            <SectionCard
              title={`Traçabilité de caisse sur la période (${selectedCycleCashFlow.entries.length})`}
              subtitle={`Du ${formatDateFr(selectedSchoolCycle.startDate)} au ${formatDateFr(selectedSchoolCycle.endDate)} · Dates effectives de paiement et décaissement (clôtures et contrôle physique uniquement — le classement scolaire des écolages suit cycleEndDate ci-dessus)`}
              icon={<Wallet className="w-4 h-4" />}
              action={
                <button
                  type="button"
                  onClick={() => {
                    setExpenseCycleFilter(selectedSchoolCycle.key);
                    setExpenseKindFilter('tous');
                    const defaultDate =
                      today >= selectedSchoolCycle.startDate && today <= selectedSchoolCycle.endDate
                        ? today
                        : selectedSchoolCycle.endDate <= today
                          ? selectedSchoolCycle.endDate
                          : today;
                    setEntryDate(defaultDate);
                    setTab('depenses');
                  }}
                  className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Saisir sur ce cycle
                </button>
              }
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#DFE0E1]/80 rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/70 px-3.5 py-3 text-xs">
                  <div className="pb-2.5 sm:pb-0 sm:pr-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Entrées réelles du cycle</p>
                    <p className="text-base font-bold tabular-nums text-[#0C7516] mt-0.5">
                      +{formatFCFA(selectedCycleCashFlow.totalInflows)}
                    </p>
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      Écolages {formatFCFA(selectedCycleCashFlow.tuitionInflows)}
                      {selectedCycleCashFlow.otherRevenueInflows > 0
                        ? ` · Autres ${formatFCFA(selectedCycleCashFlow.otherRevenueInflows)}`
                        : ''}
                    </p>
                  </div>
                  <div className="py-2.5 sm:py-0 sm:px-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Dépenses & remb. du cycle</p>
                    <p className="text-base font-bold tabular-nums text-rose-700 mt-0.5">
                      −{formatFCFA(selectedCycleCashFlow.totalOutflows)}
                    </p>
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      Dépenses {formatFCFA(selectedCycleCashFlow.expenseOutflows)}
                      {selectedCycleCashFlow.refundOutflows > 0
                        ? ` · Remb. ${formatFCFA(selectedCycleCashFlow.refundOutflows)}`
                        : ''}
                    </p>
                  </div>
                  <div className="pt-2.5 sm:pt-0 sm:pl-3 min-w-0">
                    <p className="text-[11px] text-[#525B76]">Solde net sur le cycle</p>
                    <p
                      className={`text-base font-bold tabular-nums mt-0.5 ${
                        selectedCycleCashFlow.netCashFlow >= 0 ? 'text-[#202A55]' : 'text-rose-700'
                      }`}
                    >
                      {selectedCycleCashFlow.netCashFlow >= 0 ? '+' : '−'}
                      {formatFCFA(Math.abs(selectedCycleCashFlow.netCashFlow))}
                    </p>
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      {selectedCycleCashFlow.inflowsCount} entrée{selectedCycleCashFlow.inflowsCount > 1 ? 's' : ''} · {selectedCycleCashFlow.outflowsCount} sortie{selectedCycleCashFlow.outflowsCount > 1 ? 's' : ''}
                    </p>
                  </div>
                </div>

                {selectedCycleCashFlow.expenseByCategory.length > 0 && (
                  <p className="text-[11px] text-[#525B76] tabular-nums">
                    <strong className="text-[#202A55]">Dépenses par catégorie :</strong>{' '}
                    {selectedCycleCashFlow.expenseByCategory
                      .map((c) => `${c.category} (${formatFCFA(c.amount)})`)
                      .join(' · ')}
                  </p>
                )}

                <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 text-xs font-semibold">
                  {(
                    [
                      { id: 'toutes', label: `Toutes (${selectedCycleCashFlow.entries.length})` },
                      { id: 'entrees', label: `Entrées (${selectedCycleCashFlow.inflowsCount})` },
                      { id: 'sorties', label: `Dépenses & sorties (${selectedCycleCashFlow.outflowsCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setCycleCashFlowFilter(f.id)}
                      className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                        cycleCashFlowFilter === f.id
                          ? 'bg-white text-[#202A55] shadow-xs'
                          : 'text-[#525B76] hover:text-[#202A55]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {(() => {
                  const rows =
                    cycleCashFlowFilter === 'entrees'
                      ? selectedCycleCashFlow.inflowEntries
                      : cycleCashFlowFilter === 'sorties'
                        ? selectedCycleCashFlow.outflowEntries
                        : selectedCycleCashFlow.entries;

                  if (rows.length === 0) {
                    return (
                      <p className="text-sm text-[#525B76] py-2">
                        {cycleCashFlowFilter === 'entrees'
                          ? 'Aucune entrée réelle enregistrée sur les dates de ce cycle.'
                          : cycleCashFlowFilter === 'sorties'
                            ? 'Aucune dépense ni remboursement effectué sur les dates de ce cycle.'
                            : 'Aucun mouvement de caisse enregistré sur les dates de ce cycle.'}
                      </p>
                    );
                  }

                  return (
                    <div className="divide-y divide-[#DFE0E1]/70 text-xs">
                      {rows.map((entry) => {
                        const stu = entry.studentId ? studentById.get(entry.studentId) : undefined;
                        return (
                          <div
                            key={entry.id}
                            className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#202A55] break-words">
                                {entry.label}
                                {stu ? ` · ${stu.lastName.toUpperCase()} ${stu.firstName}` : ''}
                              </p>
                              <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                                {formatDateFr(entry.date)} · {PAYMENT_METHOD_LABELS[entry.method]} ·{' '}
                                <span className="font-mono">{entry.reference}</span>
                              </p>
                            </div>
                            <span
                              className={`text-sm font-bold tabular-nums shrink-0 ${
                                entry.direction === 'entree' ? 'text-[#0C7516]' : 'text-rose-700'
                              }`}
                            >
                              {entry.direction === 'entree' ? '+' : '−'}
                              {formatFCFA(entry.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </SectionCard>
          )}

          <SectionCard
            title={`Échéances du cycle (${schoolCycleSummary.totalInstallmentsCount})`}
            subtitle={`${schoolCycleSummary.studentsCount} élève(s) concerné(s) · Attendu ${formatFCFA(schoolCycleSummary.totalExpected)} (${formatFCFA(schoolCycleSummary.emittedExpected)} émises + ${formatFCFA(schoolCycleSummary.projectedExpected)} à venir)`}
            icon={<Users className="w-4 h-4" />}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { id: 'toutes', label: `Toutes (${cycleCombinedInstallments.length})` },
                    { id: 'en_retard', label: `En retard (${schoolCycleSummary.lateInvoicesCount})` },
                    { id: 'exigible', label: `Exigibles (${schoolCycleSummary.dueNowCount})` },
                    { id: 'partielle', label: `Partielles (${schoolCycleSummary.partialCount})` },
                    { id: 'a_venir', label: `À venir (${schoolCycleSummary.upcomingCount})` },
                    { id: 'payee', label: `Soldées (${schoolCycleSummary.paidCount})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCycleInstallmentFilter(f.id)}
                    className={`min-h-[44px] px-3 rounded-lg border font-semibold tabular-nums cursor-pointer transition-colors ${
                      cycleInstallmentFilter === f.id
                        ? 'bg-[#202A55] text-white border-[#202A55]'
                        : 'bg-white text-[#525B76] border-[#DFE0E1] hover:bg-[#F5F6F9]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredCycleInstallments.length === 0 ? (
                <p className="text-sm text-[#525B76] py-3">
                  Aucune échéance dans cette catégorie pour ce cycle.
                </p>
              ) : (
                <div className="divide-y divide-[#DFE0E1]/70">
                  {filteredCycleInstallments.map((item) => {
                    const stu = studentById.get(item.studentId);
                    const statusLabel =
                      item.status === 'payee'
                        ? 'Soldée'
                        : item.status === 'en_retard'
                          ? 'En retard'
                          : item.status === 'partielle'
                            ? 'Partielle'
                            : item.status === 'exigible'
                              ? 'Exigible'
                              : 'À venir';
                    const statusClass =
                      item.status === 'payee'
                        ? 'text-[#0C7516]'
                        : item.status === 'en_retard'
                          ? 'text-rose-700'
                          : item.status === 'partielle'
                            ? 'text-[#B84A00]'
                            : item.status === 'exigible'
                              ? 'text-[#063199]'
                              : 'text-[#525B76]';
                    const isExpanded = expandedCycleInstallmentId === item.id;
                    const hasPayments = !item.isProjected && item.payments.length > 0;
                    return (
                      <div key={item.id} className="py-3 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <p className="text-sm font-semibold text-[#202A55] break-words">
                                {stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : item.studentId}
                              </p>
                              <span className={`text-[11px] font-bold ${statusClass}`}>
                                · {statusLabel}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                              {stu ? `${stu.matricule} · ${stu.level}` : ''} · {formatDateFr(item.cycleStartDate)} → {formatDateFr(item.cycleEndDate)}
                            </p>
                            <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                              Exigibilité : <strong>{formatDateFr(item.cycleEndDate)}</strong> ·{' '}
                              {item.isProjected
                                ? `Prévisionnelle (déclench. le ${formatDateFr(item.triggerDate)})`
                                : `Émise${item.invoiceNumber ? ` (${item.invoiceNumber})` : ''}`}
                              {item.hasDiscount ? ' · Remise active' : ''}
                              {item.refunded > 0 ? ` · Remb. −${formatFCFA(item.refunded)}` : ''}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                            <div className="text-left sm:text-right tabular-nums text-xs mr-1">
                              <p className="text-sm font-bold text-[#202A55]">
                                {formatFCFA(item.expected)}
                              </p>
                              <p className="text-[11px] text-[#525B76]">
                                <span className="text-[#0C7516] font-semibold">
                                  Réglé {formatFCFA(item.settled)}
                                </span>
                                {' · '}
                                <span className="font-semibold text-[#202A55]">
                                  Reste {formatFCFA(item.remaining)}
                                </span>
                              </p>
                            </div>
                            {hasPayments && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCycleInstallmentId(isExpanded ? null : item.id)
                                }
                                aria-expanded={isExpanded}
                                className="min-h-[44px] px-3 rounded-lg border border-[#DFE0E1] bg-[#F5F6F9] text-xs font-semibold text-[#063199] hover:bg-[#F0F4FD] cursor-pointer inline-flex items-center gap-1"
                              >
                                {item.payments.length} paie.
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform ${
                                    isExpanded ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>
                            )}
                            {!item.isProjected && item.remaining > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayMode('individuel');
                                  setSelectedStudentId(item.studentId);
                                  setPayError(null);
                                  setPaySuccess(null);
                                  setCreditToUse(0);
                                  setManualAllocMode(false);
                                  setSelectedInvoiceIds([]);
                                  setCashReceived(0);
                                  setAllocInputs({});
                                  setTab('encaissements');
                                }}
                                className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                              >
                                Encaisser
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && hasPayments && (
                          <div className="rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/80 px-3 py-2 space-y-1.5 text-xs">
                            {item.payments.map((pay) => (
                              <div
                                key={pay.allocationId}
                                className="flex flex-wrap items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-[#202A55] tabular-nums">
                                    {formatDateFr(pay.paymentDate)}
                                  </span>
                                  <span className="text-[#525B76] tabular-nums">
                                    {' · '}
                                    <span className="font-mono">{pay.receiptNumber}</span>
                                    {' · '}
                                    {PAYMENT_METHOD_LABELS[pay.method]}
                                    {pay.isAdvancePayment ? ' · Avance' : ''}
                                    {pay.isCreditOnly ? ' · Crédit élève' : ''}
                                    {pay.isDifferentCashCycle ? ' · Encaissé hors cycle' : ''}
                                  </span>
                                  {pay.refundedPortion > 0 && (
                                    <span className="text-[#B84A00] font-semibold tabular-nums">
                                      {' · '}Remb. −{formatFCFA(pay.refundedPortion)}
                                    </span>
                                  )}
                                </div>
                                <strong className="text-[#0C7516] tabular-nums shrink-0">
                                  {formatFCFA(pay.netAllocated)}
                                </strong>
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
          </SectionCard>

          <SectionCard
            title={`Historique des règlements (${schoolCycleSummary.allocatedPaymentRows.length})`}
            subtitle="Les paiements sont rattachés au cycle concerné, même lorsqu’ils sont encaissés par avance ou après sa date de fin."
            icon={<History className="w-4 h-4" />}
          >
            {schoolCycleSummary.allocatedPaymentRows.length === 0 ? (
              <p className="text-sm text-[#525B76]">
                Aucun paiement n’est encore rattaché à ce cycle.
              </p>
            ) : (
              <div className="divide-y divide-[#DFE0E1]/70 max-h-80 overflow-y-auto text-xs">
                {schoolCycleSummary.allocatedPaymentRows.map((row) => {
                  const stu = studentById.get(row.studentId);
                  return (
                    <div
                      key={row.allocationId}
                      className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#202A55]">
                          {formatDateFr(row.paymentDate)} : paiement de {formatFCFA(row.netAllocated)} pour ce cycle
                        </p>
                        <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                          {stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : row.studentId} ·{' '}
                          <span className="font-mono">{row.receiptNumber}</span> · {PAYMENT_METHOD_LABELS[row.method]}
                          {row.isAdvancePayment ? ' · Avance / anticipé' : ''}
                          {row.isCreditOnly ? ' · Crédit élève utilisé' : ''}
                          {row.isDifferentCashCycle ? ' · Encaissé hors cycle' : ''}
                        </p>
                        {row.refundedPortion > 0 && (
                          <p className="text-[11px] font-semibold text-[#B84A00] mt-0.5 tabular-nums">
                            Remboursement imputé : −{formatFCFA(row.refundedPortion)}
                          </p>
                        )}
                      </div>
                      <span className="text-sm font-bold tabular-nums text-[#0C7516] shrink-0">
                        {formatFCFA(row.netAllocated)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* TAB 1: Trésorerie globale (situation réelle de la caisse et synthèse unique par cycles scolaires) */}
      {tab === 'synthese' && (() => {
        const isCurrentCycleFilter =
          !summaryAllCyclesMode &&
          summaryStartDate === currentTreasuryPeriod.startDate &&
          summaryEndDate === currentTreasuryPeriod.endDate;
        const isSchoolYearFilter =
          !summaryAllCyclesMode &&
          !isCurrentCycleFilter &&
          summaryStartDate === currentSchoolYear.startDate &&
          summaryEndDate === currentSchoolYear.endDate;
        const activePeriodDescription = summaryAllCyclesMode
          ? 'Tous les cycles scolaires · cumul global (dates effectives conservées pour la caisse)'
          : isCurrentCycleFilter
            ? `Cycle scolaire ${getShortSchoolCycleLabel(currentTreasuryPeriod)} · ${formatDateFr(summaryStartDate)} → ${formatDateFr(summaryEndDate)}`
            : isSchoolYearFilter
              ? `Année scolaire ${currentSchoolYear.label} · ${formatDateFr(summaryStartDate)} → ${formatDateFr(summaryEndDate)}`
              : `Plage personnalisée · ${formatDateFr(summaryStartDate)} → ${formatDateFr(summaryEndDate)}`;
        const studentCreditsAuditCat = concordanceReport.categories.find(
          (c) => c.key === 'student_credits'
        );
        const hasStudentCreditsMismatch = Boolean(
          studentCreditsAuditCat && !studentCreditsAuditCat.isConcordant
        );
        const totalFlowSum = treasuryOverview.totalInflows + treasuryOverview.totalOutflows;
        const inflowSharePct =
          totalFlowSum > 0 ? Math.round((treasuryOverview.totalInflows / totalFlowSum) * 100) : 0;
        const outflowSharePct = totalFlowSum > 0 ? 100 - inflowSharePct : 0;
        const visibleCycleRows = isSchoolYearFilter
          ? unifiedCycleSummary.rows.filter(
              (r) =>
                r.period.endDate >= currentSchoolYear.startDate &&
                r.period.startDate <= currentSchoolYear.endDate
            )
          : unifiedCycleSummary.rows;
        const maxCycleFlow = Math.max(
          1,
          ...visibleCycleRows.map((r) => Math.max(r.totalInflows, r.totalOutflows))
        );
        const isBalanceNegative = treasuryOverview.availableBalance < 0;
        const filterBtnClass = (active: boolean) =>
          `min-h-[44px] px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
            active
              ? 'border-[#202A55] bg-[#202A55] text-white'
              : 'border-[#DFE0E1] bg-white text-[#202A55] hover:bg-[#F7F8FA]'
          }`;

        return (
          <div className="space-y-4">
            {/* Filtres par cycles scolaires */}
            <div className="cs-panel p-3.5 sm:p-4 space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSummaryAllCyclesMode(true)}
                  className={filterBtnClass(summaryAllCyclesMode)}
                  aria-pressed={summaryAllCyclesMode}
                >
                  Tous les cycles
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSummaryAllCyclesMode(false);
                    setSummaryStartDate(currentTreasuryPeriod.startDate);
                    setSummaryEndDate(currentTreasuryPeriod.endDate);
                  }}
                  className={filterBtnClass(isCurrentCycleFilter)}
                  aria-pressed={isCurrentCycleFilter}
                >
                  Cycle en cours
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSummaryAllCyclesMode(false);
                    setSummaryStartDate(currentSchoolYear.startDate);
                    setSummaryEndDate(currentSchoolYear.endDate);
                  }}
                  className={filterBtnClass(isSchoolYearFilter)}
                  aria-pressed={isSchoolYearFilter}
                >
                  Année scolaire {currentSchoolYear.label}
                </button>
              </div>
              <p className="text-[11px] text-[#525B76] px-0.5">
                Période : <strong className="text-[#202A55]">{activePeriodDescription}</strong>
              </p>
              {!summaryAllCyclesMode && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <input
                    type="date"
                    value={summaryStartDate}
                    onChange={(e) => {
                      setSummaryAllCyclesMode(false);
                      setSummaryStartDate(e.target.value);
                    }}
                    className="cs-input min-h-[44px] px-2.5 tabular-nums flex-1 min-w-[140px]"
                    aria-label="Date de début de la période filtrée"
                  />
                  <span className="text-[#525B76]">→</span>
                  <input
                    type="date"
                    value={summaryEndDate}
                    onChange={(e) => {
                      setSummaryAllCyclesMode(false);
                      setSummaryEndDate(e.target.value);
                    }}
                    className="cs-input min-h-[44px] px-2.5 tabular-nums flex-1 min-w-[140px]"
                    aria-label="Date de fin de la période filtrée"
                  />
                </div>
              )}
            </div>

            {/* A. TRÉSORERIE GLOBALE — réponse immédiate au 1er coup d'œil */}
            <section
              aria-label="Trésorerie globale"
              className="rounded-2xl bg-[#202A55] text-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-white/70">
                      A · Trésorerie globale
                    </p>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        isBalanceNegative
                          ? 'bg-rose-400/20 text-rose-200 border border-rose-300/30'
                          : 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/30'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isBalanceNegative ? 'bg-rose-300' : 'bg-emerald-300'
                        }`}
                      />
                      {isBalanceNegative ? 'Déficit' : 'Excédent'}
                    </span>
                  </div>
                  <p className="text-xs text-white/80 mt-2">
                    {summaryAllCyclesMode
                      ? 'Solde disponible réel'
                      : 'Solde net de la période (hors solde antérieur)'}
                  </p>
                  <p
                    className={`text-[34px] sm:text-[40px] font-extrabold tabular-nums tracking-tight mt-0.5 leading-[1.06] break-words ${
                      isBalanceNegative ? 'text-[#FECACA]' : 'text-white'
                    }`}
                  >
                    {formatFCFA(treasuryOverview.availableBalance)}
                  </p>
                </div>
                <Wallet className="w-6 h-6 text-white/75 shrink-0 mt-0.5" />
              </div>

              {/* Entrées vs Sorties + barre proportionnelle instantanée */}
              <div className="space-y-2.5 pt-3 border-t border-white/15">
                <div className="grid grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] text-white/75">Encaissements</p>
                    <p className="text-lg sm:text-xl font-extrabold tabular-nums text-[#6EE7B7] mt-0.5 break-words">
                      +{formatFCFA(treasuryOverview.totalInflows)}
                    </p>
                  </div>
                  <div className="min-w-0 text-right">
                    <p className="text-[11px] text-white/75">Décaissements</p>
                    <p className="text-lg sm:text-xl font-extrabold tabular-nums text-[#FCA5A5] mt-0.5 break-words">
                      −{formatFCFA(treasuryOverview.totalOutflows)}
                    </p>
                  </div>
                </div>
                {totalFlowSum > 0 && (
                  <div
                    className="h-2 w-full rounded-full bg-white/10 overflow-hidden flex gap-0.5"
                    aria-label={`Répartition : ${inflowSharePct}% entrées, ${outflowSharePct}% sorties`}
                  >
                    <div
                      className="h-full bg-[#34D399] rounded-l-full transition-all"
                      style={{ width: `${inflowSharePct}%` }}
                    />
                    <div
                      className="h-full bg-[#F87171] rounded-r-full transition-all"
                      style={{ width: `${outflowSharePct}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="pt-2.5 border-t border-white/15 space-y-2">
                <p className="text-[11px] text-white/80 tabular-nums">
                  Crédits élèves non affectés :{' '}
                  <strong className="text-white">{formatFCFA(unallocatedStudentCredit)}</strong> · déjà inclus dans les encaissements
                </p>
                {hasStudentCreditsMismatch && studentCreditsAuditCat && (
                  <button
                    type="button"
                    onClick={() => {
                      setConcordanceFilter('anomalies');
                      setTab('coherence');
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-amber-400/15 border border-amber-300/40 px-3 py-2 text-left text-[11px] text-amber-100 hover:bg-amber-400/20 transition-colors cursor-pointer flex items-center justify-between gap-2"
                  >
                    <span className="tabular-nums">
                      Écart détecté : crédits disponibles ({formatFCFA(studentCreditsAuditCat.unassignedTotal)}) ≠ trop-perçus nets valides ({formatFCFA(studentCreditsAuditCat.historyTotal)}). Voir Contrôle de cohérence.
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0 text-amber-200" />
                  </button>
                )}
              </div>
            </section>

            {/* B. SYNTHÈSE PAR CYCLE SCOLAIRE — règle unique (écolages par cycleEndDate, dépenses par expenseDate) */}
            <SectionCard
              title="B · Synthèse par cycle scolaire"
              subtitle="Écolages rattachés à la fin du cycle individuel (cycleEndDate), dépenses et autres recettes à leur date de réalisation — règle unique identique partout."
              icon={<Receipt className="w-4 h-4" />}
            >
              {visibleCycleRows.length === 0 ? (
                <p className="text-sm text-[#525B76]">Aucun cycle disponible.</p>
              ) : (
                <div className="divide-y divide-[#DFE0E1]/70 text-xs">
                  {visibleCycleRows.map((row) => {
                    const isCurrent = row.period.key === currentTreasuryPeriod.key;
                    const rec = schoolCycleRecoveryByKey.get(row.period.key);
                    const isEmpty =
                      row.totalInflows === 0 &&
                      row.totalOutflows === 0 &&
                      (!rec || rec.totalExpected === 0);
                    const statusLabel =
                      row.period.endDate < today ? 'Passé' : isCurrent ? 'En cours' : 'À venir';
                    const inPct = Math.round((row.totalInflows / maxCycleFlow) * 100);
                    const outPct = Math.round((row.totalOutflows / maxCycleFlow) * 100);
                    return (
                      <button
                        key={row.period.key}
                        type="button"
                        onClick={() => {
                          setSelectedSchoolCycleKey(row.period.key);
                          setCycleCashFlowFilter('toutes');
                          setTab('caisse');
                        }}
                        className={`w-full min-h-[56px] py-3.5 first:pt-0 last:pb-0 flex flex-col gap-2 text-left hover:bg-[#F5F6F9]/80 transition-colors cursor-pointer rounded-lg px-2 -mx-2 ${
                          isEmpty ? 'opacity-65' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#202A55] flex items-center gap-2 flex-wrap">
                              <span>Cycle {row.shortLabel}</span>
                              <span
                                className={`text-[11px] font-semibold ${
                                  isCurrent ? 'text-[#063199]' : 'text-[#525B76]'
                                }`}
                              >
                                · {statusLabel}
                              </span>
                            </p>
                            <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                              {formatDateFr(row.period.startDate)} → {formatDateFr(row.period.endDate)} ·{' '}
                              {row.inflowsCount} recette{row.inflowsCount > 1 ? 's' : ''} · {row.expensesCount} dépense{row.expensesCount > 1 ? 's' : ''}
                              {row.otherRevenueInflows > 0
                                ? ` · Autres +${formatFCFA(row.otherRevenueInflows)}`
                                : ''}
                              {row.tuitionRefundsOnCycle > 0
                                ? ` · Remb. rattachés −${formatFCFA(row.tuitionRefundsOnCycle)}`
                                : ''}
                            </p>
                            {rec && rec.totalExpected > 0 && (
                              <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                                Attendu {formatFCFA(rec.totalExpected)} · Affecté {formatFCFA(rec.netSettled)} ·{' '}
                                <span className={rec.remainingDue > 0 ? 'font-semibold text-[#B84A00]' : 'font-semibold text-[#0C7516]'}>
                                  Reste dû {formatFCFA(rec.remainingDue)}
                                </span>
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0 tabular-nums flex items-center gap-1.5">
                            <div>
                              <p className="text-[11px] text-[#525B76]">Résultat net</p>
                              <p
                                className={`text-sm font-extrabold ${
                                  row.netCycleResult > 0
                                    ? 'text-[#0C7516]'
                                    : row.netCycleResult < 0
                                      ? 'text-rose-700'
                                      : 'text-[#525B76]'
                                }`}
                              >
                                {row.netCycleResult >= 0 ? '+' : '−'}
                                {formatFCFA(Math.abs(row.netCycleResult))}
                              </p>
                            </div>
                            <ArrowRight className="w-4 h-4 text-[#063199] hidden sm:block shrink-0" />
                          </div>
                        </div>

                        {/* Barres visuelles Recettes (cycleEndDate) / Sorties */}
                        {!isEmpty && (
                          <div className="grid grid-cols-2 gap-3 tabular-nums pt-0.5">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center justify-between gap-1 text-[11px]">
                                <span className="text-[#525B76]">Recettes</span>
                                <span className="font-bold text-[#0C7516]">+{formatFCFA(row.totalInflows)}</span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-[#F1F3F6] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#0C7516]"
                                  style={{ width: `${inPct}%` }}
                                />
                              </div>
                            </div>
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center justify-between gap-1 text-[11px]">
                                <span className="text-[#525B76]">Sorties</span>
                                <span className="font-bold text-rose-700">−{formatFCFA(row.totalOutflows)}</span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-[#F1F3F6] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-rose-600"
                                  style={{ width: `${outPct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </button>
                    );
                  })}
                  {(unifiedCycleSummary.unallocatedOverpaymentTotal > 0 ||
                    unifiedCycleSummary.unlinkedTuitionTotal > 0) && (
                    <div className="pt-3 mt-1 space-y-1.5 text-xs tabular-nums">
                      {unifiedCycleSummary.unallocatedOverpaymentTotal > 0 && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[#525B76]">
                            Trop-perçus non affectés (déjà inclus dans les encaissements)
                          </span>
                          <span className="font-bold text-[#202A55] shrink-0">
                            +{formatFCFA(unifiedCycleSummary.unallocatedOverpaymentTotal)}
                          </span>
                        </div>
                      )}
                      {unifiedCycleSummary.unlinkedTuitionTotal > 0 && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-[#525B76]">Paiements non affectés</span>
                          <span className="font-bold text-[#202A55] shrink-0">
                            +{formatFCFA(unifiedCycleSummary.unlinkedTuitionTotal)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </SectionCard>

            {/* Détails secondaires repliables (fermés par défaut) */}
            <div className="space-y-2.5">
              <Disclosure
                title="Nature des mouvements"
                subtitle={`Écolages +${formatFCFA(treasuryOverview.tuitionInflows)} · Dépenses −${formatFCFA(treasuryOverview.expenseOutflows)}`}
                icon={<TrendingUp className="w-4 h-4" />}
              >
                <div className="divide-y divide-[#DFE0E1]/70 text-sm">
                  <div className="py-2.5 first:pt-0 flex items-center justify-between gap-3">
                    <span className="text-[#525B76]">Solde initial</span>
                    <span className="font-semibold tabular-nums text-[#202A55]">
                      {formatFCFA(treasuryOverview.initialBalance)}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[#525B76]">Encaissements élèves</span>
                    <span className="font-bold tabular-nums text-[#0C7516]">
                      +{formatFCFA(treasuryOverview.tuitionInflows)}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[#525B76]">Autres recettes</span>
                    <span className="font-bold tabular-nums text-[#0C7516]">
                      +{formatFCFA(treasuryOverview.otherRevenueInflows)}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[#525B76]">Dépenses payées</span>
                    <span className="font-bold tabular-nums text-rose-700">
                      −{formatFCFA(treasuryOverview.expenseOutflows)}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-[#525B76]">Remboursements</span>
                    <span className="font-bold tabular-nums text-rose-700">
                      −{formatFCFA(treasuryOverview.refundOutflows)}
                    </span>
                  </div>
                  <div className="pt-3 flex items-center justify-between gap-3">
                    <span className="font-bold text-[#202A55]">
                      {summaryAllCyclesMode ? 'Solde disponible réel' : 'Solde net de la période'}
                    </span>
                    <span className="text-base font-bold tabular-nums text-[#202A55]">
                      {formatFCFA(treasuryOverview.availableBalance)}
                    </span>
                  </div>
                </div>
              </Disclosure>

              <Disclosure
                title="Sorties par catégorie"
                subtitle={`Total : −${formatFCFA(treasuryOverview.totalOutflows)} · dates réelles de décaissement`}
                icon={<ArrowDownRight className="w-4 h-4" />}
              >
                {treasuryOverview.outflowBreakdownByCategory.length === 0 ? (
                  <p className="text-sm text-[#525B76]">Aucune dépense ni remboursement enregistré.</p>
                ) : (
                  <div className="divide-y divide-[#DFE0E1]/70 text-sm">
                    {treasuryOverview.outflowBreakdownByCategory.map((row) => (
                      <div key={row.key} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                        <span className="text-[#202A55]">{row.label}</span>
                        <span className="font-bold tabular-nums text-rose-700">
                          {formatFCFA(row.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Disclosure>

              <Disclosure
                title="Canaux de paiement"
                subtitle="Espèces, Mobile Money et Banque"
                icon={<Wallet className="w-4 h-4" />}
              >
                <div className="divide-y divide-[#DFE0E1]/70 text-xs">
                  {[
                    { key: 'especes', label: 'Espèces', data: treasuryOverview.channelTotals.especes },
                    { key: 'mobile', label: 'Mobile Money (Wave, OM, MTN, Moov)', data: treasuryOverview.channelTotals.mobileMoney },
                    { key: 'banque', label: 'Banque (Virement / Chèque)', data: treasuryOverview.channelTotals.banque },
                  ].map((row) => (
                    <div key={row.key} className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#202A55]">{row.label}</p>
                        <p className="text-[11px] text-[#525B76] tabular-nums">
                          Entrées +{formatFCFA(row.data.inflows)} · Sorties −{formatFCFA(row.data.outflows)}
                        </p>
                      </div>
                      <strong className={`text-sm tabular-nums ${row.data.net >= 0 ? 'text-[#202A55]' : 'text-rose-700'}`}>
                        {formatFCFA(row.data.net)}
                      </strong>
                    </div>
                  ))}
                </div>
              </Disclosure>

              <Disclosure
                title={`Historique complet des mouvements (${treasuryOverview.entries.length})`}
                subtitle={activePeriodDescription}
                icon={<Receipt className="w-4 h-4" />}
              >
                {treasuryOverview.entries.length === 0 ? (
                  <p className="text-sm text-[#525B76]">
                    Aucun mouvement réel d’argent sur cette période.
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div className="divide-y divide-[#DFE0E1]/70 max-h-80 overflow-y-auto text-xs">
                      {treasuryOverview.entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#202A55] truncate">
                              {entry.label}
                            </p>
                            <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                              {formatDateFr(entry.date)} · {PAYMENT_METHOD_LABELS[entry.method]} ·{' '}
                              <span className="font-mono">{entry.reference}</span>
                            </p>
                          </div>
                          <span
                            className={`text-sm font-bold tabular-nums shrink-0 ${
                              entry.direction === 'entree' ? 'text-[#0C7516]' : 'text-rose-700'
                            }`}
                          >
                            {entry.direction === 'entree' ? '+' : '−'}
                            {formatFCFA(entry.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('historique')}
                      className="cs-btn-secondary w-full min-h-[44px] px-3 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      Ouvrir l’historique central & les exports <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </Disclosure>
            </div>

            <button
              type="button"
              onClick={() => setTab('caisse')}
              className="cs-panel w-full min-h-[44px] p-4 flex items-center justify-between gap-3 text-left hover:border-[#202A55]/40 hover:bg-[#F7F8FA] transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#202A55]">
                  Suivi financier par cycle & recouvrement
                </p>
                <p className="text-xs text-[#525B76] mt-0.5">
                  Échéances attendues, réglées, restes à payer et impayés élèves (distincts de la trésorerie réelle).
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-[#063199] shrink-0" />
            </button>
          </div>
        );
      })()}

      {/* TAB 6: Contrôle de cohérence (lecture seule) */}
      {tab === 'coherence' && (
        <div className="space-y-5">
          <BannerAlert tone="info">
            <strong>Contrôle automatique en lecture seule :</strong> aucune donnée Firestore n’est modifiée. Recettes scolaires rattachées à la fin du cycle individuel (cycleEndDate), dépenses et autres recettes rattachées à leur date de réalisation (01/09–20/09/2026 puis 21→20), trésorerie réelle inchangée.
          </BannerAlert>

          <section className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <StatCard
              label="Concordance globale"
              value={concordanceReport.isFullyConcordant ? 'OK' : 'À vérifier'}
              icon={<ShieldCheck className="w-5 h-5" />}
              tone={concordanceReport.isFullyConcordant ? 'teal' : 'orange'}
            />
            <StatCard
              label="Erreurs rattachement"
              value={concordanceReport.errorCount}
              icon={<AlertTriangle className="w-5 h-5" />}
              tone={concordanceReport.errorCount > 0 ? 'danger' : 'teal'}
            />
            <StatCard
              label="Avertissements / écarts"
              value={concordanceReport.warningCount}
              icon={<BellRing className="w-5 h-5" />}
              tone={concordanceReport.warningCount > 0 ? 'orange' : 'navy'}
            />
            <StatCard
              label="Opérations auditées"
              value={concordanceReport.totalOperations}
              icon={<History className="w-5 h-5" />}
              tone="navy"
            />
          </section>

          <SectionCard
            title="Concordance historique vs somme des cycles"
            subtitle="Vérification exacte par catégorie (écart attendu : 0 FCFA)"
            icon={<FileSpreadsheet className="w-4 h-4" />}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DFE0E1] text-[11px] font-semibold text-[#525B76]">
                    <th className="py-2 pr-3">Catégorie</th>
                    <th className="py-2 px-3 text-right">Total historique</th>
                    <th className="py-2 px-3 text-right">Somme cycles</th>
                    <th className="py-2 px-3 text-right">Hors cycles / pré-cycle</th>
                    <th className="py-2 pl-3 text-right">Écart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DFE0E1]/70 tabular-nums">
                  {concordanceReport.categories.map((cat) => (
                    <tr key={cat.key}>
                      <td className="py-2.5 pr-3 font-semibold text-[#202A55]">{cat.label}</td>
                      <td className="py-2.5 px-3 text-right text-[#202A55]">{formatFCFA(cat.historyTotal)}</td>
                      <td className="py-2.5 px-3 text-right text-[#0C7516] font-semibold">{formatFCFA(cat.cyclesSum)}</td>
                      <td className="py-2.5 px-3 text-right text-[#525B76]">{formatFCFA(cat.unassignedTotal)}</td>
                      <td
                        className={`py-2.5 pl-3 text-right font-bold ${
                          cat.delta === 0 ? 'text-[#0C7516]' : 'text-rose-700'
                        }`}
                      >
                        {cat.delta === 0 ? '0 FCFA' : formatFCFA(cat.delta)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-[#F5F6F9]/70">
                    <td className="py-2.5 pr-3 font-bold text-[#202A55]">
                      Encaissements réels (trésorerie vs ventilation)
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#202A55]">
                      {formatFCFA(concordanceReport.cashInflowsHistory)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-[#0C7516]">
                      {formatFCFA(concordanceReport.cashInflowsAllocatedToCycles)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#525B76]">
                      {formatFCFA(concordanceReport.cashInflowsUnallocated)}
                    </td>
                    <td
                      className={`py-2.5 pl-3 text-right font-bold ${
                        concordanceReport.cashInflowsDelta === 0 ? 'text-[#0C7516]' : 'text-rose-700'
                      }`}
                    >
                      {concordanceReport.cashInflowsDelta === 0
                        ? '0 FCFA'
                        : formatFCFA(concordanceReport.cashInflowsDelta)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </SectionCard>

          {concordanceReport.byCycle.length > 0 && (
            <SectionCard
              title="Synthèse harmonisée par cycle scolaire"
              subtitle="Recettes scolaires par cycleEndDate · autres recettes et dépenses par date de réalisation"
              icon={<TrendingUp className="w-4 h-4" />}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#DFE0E1] text-[11px] font-semibold text-[#525B76]">
                      <th className="py-2 pr-3">Cycle</th>
                      <th className="py-2 px-3 text-right">Attendu</th>
                      <th className="py-2 px-3 text-right">Écolages nets</th>
                      <th className="py-2 px-3 text-right">Autres rec.</th>
                      <th className="py-2 px-3 text-right">Dépenses</th>
                      <th className="py-2 pl-3 text-right">Résultat net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DFE0E1]/70 tabular-nums">
                    {concordanceReport.byCycle.map((c) => (
                      <tr key={c.period.key}>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-[#202A55]">{c.shortLabel}</p>
                          <p className="text-[11px] text-[#525B76]">
                            {formatDateFr(c.period.startDate)} → {formatDateFr(c.period.endDate)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#202A55]">{formatFCFA(c.expectedTuition)}</td>
                        <td className="py-2.5 px-3 text-right font-semibold text-[#0C7516]">
                          {formatFCFA(c.settledTuitionNet)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#0C7516]">{formatFCFA(c.otherRevenues)}</td>
                        <td className="py-2.5 px-3 text-right text-rose-700 font-semibold">
                          {formatFCFA(c.expenses)}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-bold ${
                            c.netAccountingResult >= 0 ? 'text-[#202A55]' : 'text-rose-700'
                          }`}
                        >
                          {c.netAccountingResult >= 0 ? '+' : '−'}
                          {formatFCFA(Math.abs(c.netAccountingResult))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}

          <SectionCard
            title={`Audit détaillé des opérations (${concordanceReport.rows.length})`}
            subtitle="Opération, montant, date, cycle actuellement attribué (ancien), cycle correct attendu, anomalie et justification"
            icon={<Receipt className="w-4 h-4" />}
            action={
              <button
                type="button"
                onClick={handleExportConcordanceCsv}
                disabled={concordanceReport.rows.length === 0}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Exporter CSV
              </button>
            }
          >
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { id: 'toutes', label: `Toutes (${concordanceReport.rows.length})` },
                    {
                      id: 'anomalies',
                      label: `Anomalies (${concordanceReport.errorCount + concordanceReport.warningCount})`,
                    },
                    {
                      id: 'recettes',
                      label: `Recettes (${concordanceReport.rows.filter((r) => r.category === 'recette_scolaire' || r.category === 'autre_recette' || r.category === 'credit_trop_percu' || r.category === 'paiement_annule').length})`,
                    },
                    {
                      id: 'depenses',
                      label: `Dépenses (${concordanceReport.rows.filter((r) => r.category === 'depense').length})`,
                    },
                    {
                      id: 'remboursements',
                      label: `Remb. (${concordanceReport.rows.filter((r) => r.category === 'remboursement').length})`,
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setConcordanceFilter(f.id)}
                    className={`min-h-[44px] px-3 rounded-lg border font-semibold tabular-nums cursor-pointer transition-colors ${
                      concordanceFilter === f.id
                        ? 'bg-[#202A55] text-white border-[#202A55]'
                        : 'bg-white text-[#525B76] border-[#DFE0E1] hover:bg-[#F5F6F9]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {(() => {
                const filtered = concordanceReport.rows.filter((r) => {
                  if (concordanceFilter === 'anomalies') {
                    return r.severity === 'error' || r.severity === 'warning';
                  }
                  if (concordanceFilter === 'recettes') {
                    return (
                      r.category === 'recette_scolaire' ||
                      r.category === 'autre_recette' ||
                      r.category === 'credit_trop_percu' ||
                      r.category === 'paiement_annule'
                    );
                  }
                  if (concordanceFilter === 'depenses') return r.category === 'depense';
                  if (concordanceFilter === 'remboursements') return r.category === 'remboursement';
                  return true;
                });

                if (filtered.length === 0) {
                  return (
                    <EmptyState
                      tone="success"
                      icon={<CheckCircle2 className="w-6 h-6" />}
                      title="Aucune opération dans ce filtre"
                      description="Tous les rattachements filtrés sont conformes à la règle unifiée."
                    />
                  );
                }

                return (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse min-w-[760px]">
                      <thead>
                        <tr className="border-b border-[#DFE0E1] text-[11px] font-semibold text-[#525B76]">
                          <th className="py-2 pr-3">Opération</th>
                          <th className="py-2 px-3 text-right">Montant</th>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3">Cycle actuel (ancien)</th>
                          <th className="py-2 px-3">Cycle correct attendu</th>
                          <th className="py-2 px-3">Anomalie constatée</th>
                          <th className="py-2 pl-3">Justification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DFE0E1]/70">
                        {filtered.map((r) => (
                          <tr key={r.id} className="align-top">
                            <td className="py-2.5 pr-3 font-semibold text-[#202A55] max-w-[200px] break-words">
                              {r.operation}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap text-[#202A55]">
                              {formatFCFA(r.amount)}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-[#525B76]">
                              {r.date ? formatDateFr(r.date) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-[#525B76]">{r.currentCycleLabel}</td>
                            <td className="py-2.5 px-3 font-semibold text-[#202A55]">
                              {r.expectedCycleLabel}
                            </td>
                            <td
                              className={`py-2.5 px-3 font-semibold ${
                                r.severity === 'error'
                                  ? 'text-rose-700'
                                  : r.severity === 'warning'
                                    ? 'text-[#B84A00]'
                                    : r.severity === 'info'
                                      ? 'text-[#063199]'
                                      : 'text-[#0C7516]'
                              }`}
                            >
                              {r.anomaly}
                            </td>
                            <td className="py-2.5 pl-3 text-[#525B76] max-w-[260px] leading-snug">
                              {r.justification}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </div>
          </SectionCard>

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
                            else if (a.category === 'ecart_cloture') setTab('synthese');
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
