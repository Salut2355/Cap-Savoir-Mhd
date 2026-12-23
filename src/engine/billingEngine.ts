import type {
  AcademicLevel,
  DiscountType,
  Invoice,
  RateHistory,
  Student,
  StudentDiscount,
  TuitionRate,
} from '../types/domain';
import { addDaysToIsoDate, addMonthsWithAnchor, diffDaysIso, parseIsoDate } from './abidjanDate';

export const INITIAL_TUITION_RATES: Record<AcademicLevel, number> = {
  CP1: 5000,
  CP2: 5000,
  CE1: 5000,
  CE2: 5000,
  CM1: 5000,
  CM2: 5000,
  '6e': 10000,
  '5e': 10000,
  '4e': 10000,
};

export interface CycleDraft {
  cycleIndex: number;
  cycleStartDate: string;
  cycleEndDate: string;
  generatedDate: string;
  anchorDay: number;
  amountDue: number;
  levelAtGeneration: AcademicLevel;
}

function getRateHistoryTimestampMs(entry: RateHistory): number {
  const raw = (entry as RateHistory & { createdAt?: unknown }).createdAt;
  if (!raw) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof raw === 'object') {
    const obj = raw as { toMillis?: unknown; seconds?: unknown; nanoseconds?: unknown };
    if (typeof obj.toMillis === 'function') {
      const ms = Number((obj.toMillis as () => number)());
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const nanos = typeof obj.nanoseconds === 'number' && Number.isFinite(obj.nanoseconds)
        ? obj.nanoseconds
        : 0;
      return obj.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return 0;
}

/**
 * Résout le tarif mensuel applicable à un niveau donné à une date précise sans modifier les cycles antérieurs.
 */
export function resolveRateForDate(
  level: AcademicLevel,
  targetDate: string,
  currentRates: TuitionRate[],
  rateHistory: RateHistory[]
): number {
  const applicableHistory = rateHistory
    .filter((h) => h.level === level && h.effectiveFromDate <= targetDate)
    .sort((a, b) => {
      const dateCmp = b.effectiveFromDate.localeCompare(a.effectiveFromDate);
      if (dateCmp !== 0) return dateCmp;
      const tsCmp = getRateHistoryTimestampMs(b) - getRateHistoryTimestampMs(a);
      if (tsCmp !== 0) return tsCmp;
      return b.id.localeCompare(a.id);
    });

  if (applicableHistory.length > 0) {
    return applicableHistory[0].newAmount;
  }

  const rateObj = currentRates.find((r) => r.level === level);
  if (rateObj && rateObj.effectiveFromDate <= targetDate) {
    return rateObj.monthlyAmount;
  }

  return INITIAL_TUITION_RATES[level];
}

export const PRE_BILLING_LEAD_DAYS = 5;

export function normalizePreBillingLeadDays(leadDays?: number): number {
  if (typeof leadDays !== 'number' || !Number.isFinite(leadDays)) {
    return PRE_BILLING_LEAD_DAYS;
  }
  return Math.max(1, Math.min(15, Math.round(leadDays)));
}

export function getCycleTriggerDate(cycleEndDate: string, leadDays: number = PRE_BILLING_LEAD_DAYS): string {
  return addDaysToIsoDate(cycleEndDate, -normalizePreBillingLeadDays(leadDays));
}

export function validateStudentDiscountInput(input: {
  discountType: DiscountType;
  value: number;
  isActive?: boolean;
  effectiveFromDate: string;
  reason: string;
  referenceBaseAmount?: number;
}): {
  discountType: DiscountType;
  value: number;
  isActive: boolean;
  effectiveFromDate: string;
  reason: string;
} {
  const cleanDate = String(input.effectiveFromDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('La date d’effet de la remise est invalide (format AAAA-MM-JJ requis).');
  }
  const parsedDate = new Date(`${cleanDate}T00:00:00Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== cleanDate) {
    throw new Error('La date d’effet de la remise est invalide dans le calendrier.');
  }

  const cleanReason = String(input.reason || '').trim().slice(0, 240);
  if (cleanReason.length < 3) {
    throw new Error('Veuillez saisir un motif de remise d’au moins 3 caractères.');
  }

  const roundedVal = Math.round(Number(input.value));
  if (!Number.isFinite(roundedVal)) {
    throw new Error('La valeur de la remise est invalide.');
  }

  const enforcingActiveBounds = input.isActive !== false;

  if (input.discountType === 'pourcentage') {
    if (roundedVal < 1 || roundedVal > 95) {
      throw new Error('Une remise en pourcentage doit être comprise entre 1% et 95%.');
    }
  } else {
    if (roundedVal < 100 || roundedVal > 500000) {
      throw new Error('Une remise fixe doit être comprise entre 100 FCFA et 500 000 FCFA.');
    }
    if (
      enforcingActiveBounds &&
      typeof input.referenceBaseAmount === 'number' &&
      input.referenceBaseAmount > 100 &&
      roundedVal > input.referenceBaseAmount - 100
    ) {
      throw new Error(
        `La remise fixe ne peut pas dépasser ${input.referenceBaseAmount - 100} FCFA (montant net minimum : 100 FCFA).`
      );
    }
  }

  return {
    discountType: input.discountType,
    value: roundedVal,
    isActive: enforcingActiveBounds,
    effectiveFromDate: cleanDate,
    reason: cleanReason,
  };
}

/**
 * Retourne la remise active applicable à un cycle dont la date de début est >= effectiveFromDate.
 */
export function resolveActiveDiscountForDate(
  studentId: string,
  cycleStartDate: string,
  studentDiscounts: StudentDiscount[]
): StudentDiscount | null {
  const matches = studentDiscounts.filter(
    (d) =>
      d.studentId === studentId &&
      d.isActive &&
      d.effectiveFromDate <= cycleStartDate
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.effectiveFromDate.localeCompare(a.effectiveFromDate));
  return matches[0];
}

/**
 * Applique une remise sur un tarif de base sans jamais faire descendre le net dû sous 100 FCFA
 * (préserve la règle Firestore isPositiveNum(amountDue) >= 1).
 */
export function computeDiscountedTuitionAmount(
  baseAmount: number,
  discount: Pick<StudentDiscount, 'discountType' | 'value'> | null | undefined
): number {
  if (!discount) return baseAmount;
  if (baseAmount <= 100) return baseAmount;
  if (discount.discountType === 'pourcentage') {
    const clampedPct = Math.max(1, Math.min(95, Math.round(discount.value)));
    return Math.max(100, Math.round(baseAmount * (1 - clampedPct / 100)));
  }
  const fixedReduction = Math.max(0, Math.round(discount.value));
  return Math.max(100, baseAmount - fixedReduction);
}

/**
 * Calcule les cycles individuels à générer jusqu'à `currentAbidjanDate`.
 * - Ancrage sur `student.courseStartDate` (distinct de `enrollmentDate`).
 * - L'échéance est créée `leadDays` jours avant la fin du cycle (`cycleEndDate - leadDays`, défaut J-5) afin de signaler l'approche aux parents.
 * - Arrêt strict à `student.effectiveDepartureDate` : aucune échéance générée après le départ, aucun prorata.
 * - Règle stricte remises individuelles : s'applique UNIQUEMENT aux cycles non encore générés (`!existingStarts.has(cycleStartDate)`).
 */
export function computeMissingCyclesForStudent(
  student: Student,
  existingInvoices: Invoice[],
  currentRates: TuitionRate[],
  rateHistory: RateHistory[],
  currentAbidjanDate: string,
  leadDays: number = PRE_BILLING_LEAD_DAYS,
  studentDiscounts: StudentDiscount[] = []
): CycleDraft[] {
  if (student.status === 'preinscrit') {
    return [];
  }
  if (!student.courseStartDate) {
    return [];
  }

  const effectiveLeadDays = normalizePreBillingLeadDays(leadDays);
  const { year: startYear, month: startMonth, day: anchorDay } = parseIsoDate(student.courseStartDate);
  const existingStarts = new Set(
    existingInvoices
      .filter((inv) => inv.studentId === student.id && inv.status !== 'annulee')
      .map((inv) => inv.cycleStartDate)
  );

  // Date limite de génération : si l'élève est parti (ou a une date effective de départ), bloquer toute génération après cette date
  const departureLimit =
    student.effectiveDepartureDate && student.effectiveDepartureDate.length === 10
      ? student.effectiveDepartureDate
      : null;

  // Si l'élève est archivé sans date de départ explicite, ne plus générer de nouveaux cycles automatiquement
  if (student.status === 'archive' && !departureLimit) {
    return [];
  }
  if (student.status === 'en_pause') {
    return [];
  }

  const drafts: CycleDraft[] = [];
  let cycleIndex = 0;

  while (cycleIndex < 120) {
    const cycleStartDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex);
    const cycleEndDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex + 1);
    const triggerDate = getCycleTriggerDate(cycleEndDate, effectiveLeadDays);

    if (triggerDate > currentAbidjanDate) {
      break;
    }

    // Règle impérative §11.5 : aucune nouvelle échéance après la date effective de départ, aucun prorata
    if (departureLimit && triggerDate > departureLimit) {
      break;
    }

    if (!existingStarts.has(cycleStartDate)) {
      const baseAmount = resolveRateForDate(student.level, cycleStartDate, currentRates, rateHistory);
      const activeDiscount = resolveActiveDiscountForDate(
        student.id,
        cycleStartDate,
        studentDiscounts
      );
      const amountDue = computeDiscountedTuitionAmount(baseAmount, activeDiscount);
      drafts.push({
        cycleIndex,
        cycleStartDate,
        cycleEndDate,
        generatedDate: triggerDate,
        anchorDay,
        amountDue,
        levelAtGeneration: student.level,
      });
    }

    cycleIndex += 1;
  }

  return drafts;
}

export interface UpcomingCyclePreview {
  cycleStartDate: string;
  cycleEndDate: string;
  triggerDate: string;
  dueDate: string;
  amountDue: number;
  daysUntilTrigger: number;
  daysUntilDue: number;
}

/**
 * Calcule le prochain cycle dont l'échéance n'est pas encore créée (`triggerDate > currentAbidjanDate`).
 */
export function computeUpcomingCycleForStudent(
  student: Student,
  existingInvoices: Invoice[],
  currentRates: TuitionRate[],
  rateHistory: RateHistory[],
  currentAbidjanDate: string,
  leadDays: number = PRE_BILLING_LEAD_DAYS,
  studentDiscounts: StudentDiscount[] = []
): UpcomingCyclePreview | null {
  if (
    student.status === 'preinscrit' ||
    student.status === 'en_pause' ||
    student.status === 'parti' ||
    student.status === 'archive' ||
    !student.courseStartDate
  ) {
    return null;
  }

  const effectiveLeadDays = normalizePreBillingLeadDays(leadDays);
  const { year: startYear, month: startMonth, day: anchorDay } = parseIsoDate(student.courseStartDate);
  const existingStarts = new Set(
    existingInvoices
      .filter((inv) => inv.studentId === student.id && inv.status !== 'annulee')
      .map((inv) => inv.cycleStartDate)
  );
  const departureLimit =
    student.effectiveDepartureDate && student.effectiveDepartureDate.length === 10
      ? student.effectiveDepartureDate
      : null;

  for (let cycleIndex = 0; cycleIndex < 120; cycleIndex += 1) {
    const cycleStartDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex);
    const cycleEndDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex + 1);
    const triggerDate = getCycleTriggerDate(cycleEndDate, effectiveLeadDays);

    if (departureLimit && triggerDate > departureLimit) {
      return null;
    }

    if (triggerDate > currentAbidjanDate && !existingStarts.has(cycleStartDate)) {
      const baseAmount = resolveRateForDate(student.level, cycleStartDate, currentRates, rateHistory);
      const activeDiscount = resolveActiveDiscountForDate(
        student.id,
        cycleStartDate,
        studentDiscounts
      );
      const amountDue = computeDiscountedTuitionAmount(baseAmount, activeDiscount);
      return {
        cycleStartDate,
        cycleEndDate,
        triggerDate,
        dueDate: cycleEndDate,
        amountDue,
        daysUntilTrigger: diffDaysIso(currentAbidjanDate, triggerDate),
        daysUntilDue: diffDaysIso(currentAbidjanDate, cycleEndDate),
      };
    }
  }

  return null;
}

/**
 * Identifie les échéances non payées et non affectées à un paiement qui sont :
 * - prématurées (`getCycleTriggerDate(cycleEndDate, leadDays) > currentAbidjanDate`),
 * - mal datées (`generatedDate !== getCycleTriggerDate(cycleEndDate, leadDays)`),
 * - ou désalignées par rapport à `student.courseStartDate`.
 * Ne touche JAMAIS aux échéances déjà payées (totalement ou partiellement) ni affectées.
 */
export function findObsoleteUnpaidInvoicesForStudent(
  student: Student,
  existingInvoices: Invoice[],
  allocatedInvoiceIds: Set<string>,
  currentAbidjanDate: string,
  leadDays: number = PRE_BILLING_LEAD_DAYS
): Invoice[] {
  const studentInvoices = existingInvoices.filter(
    (inv) => inv.studentId === student.id && inv.status !== 'annulee'
  );
  if (studentInvoices.length === 0) return [];

  const effectiveLeadDays = normalizePreBillingLeadDays(leadDays);
  const expectedByStart = new Map<string, { cycleEndDate: string; triggerDate: string; anchorDay: number }>();
  if (student.status !== 'preinscrit' && student.courseStartDate) {
    const { year: startYear, month: startMonth, day: anchorDay } = parseIsoDate(student.courseStartDate);
    const departureLimit =
      student.effectiveDepartureDate && student.effectiveDepartureDate.length === 10
        ? student.effectiveDepartureDate
        : null;

    for (let cycleIndex = 0; cycleIndex < 120; cycleIndex += 1) {
      const cycleStartDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex);
      const cycleEndDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex + 1);
      const triggerDate = getCycleTriggerDate(cycleEndDate, effectiveLeadDays);
      if (triggerDate > currentAbidjanDate) break;
      if (departureLimit && triggerDate > departureLimit) break;
      expectedByStart.set(cycleStartDate, { cycleEndDate, triggerDate, anchorDay });
    }
  }

  const obsolete: Invoice[] = [];
  for (const inv of studentInvoices) {
    // Protection stricte : ne jamais toucher une échéance ayant reçu un paiement ou une allocation
    if (inv.amountPaid > 0 || inv.status !== 'non_payee' || allocatedInvoiceIds.has(inv.id)) {
      continue;
    }

    const expectedTrigger = getCycleTriggerDate(inv.cycleEndDate, effectiveLeadDays);
    const isPremature = expectedTrigger > currentAbidjanDate;
    const isMisdated = inv.generatedDate !== expectedTrigger;
    const expected = expectedByStart.get(inv.cycleStartDate);
    const isMisaligned =
      !expected ||
      expected.cycleEndDate !== inv.cycleEndDate ||
      expected.anchorDay !== inv.anchorDay;

    if (isPremature || isMisdated || isMisaligned) {
      obsolete.push(inv);
    }
  }

  return obsolete;
}

/**
 * Indique si une échéance impayée est actuellement dans sa fenêtre de pré-alerte (J-5 à J-1 avant fin de cycle).
 */
export function isInvoiceApproachingDue(invoice: Invoice, currentAbidjanDate: string): boolean {
  if (invoice.status === 'annulee' || invoice.remainingAmount <= 0 || invoice.status === 'payee') {
    return false;
  }
  return currentAbidjanDate >= invoice.generatedDate && currentAbidjanDate < invoice.cycleEndDate;
}

export interface InvoiceDelinquencyState {
  isPaid: boolean;
  isLate: boolean;
  isSuspensionTrigger: boolean;
  lateSinceDate: string;
  suspensionSinceDate: string;
  daysSinceGeneration: number;
}

/**
 * Règle confirmée : bascule à 00h00 Africa/Abidjan le jour J+lateDays (5j) et J+suspensionDays (15j)
 * calculés depuis la date de génération de l'échéance.
 * Un paiement partiel ne remet jamais les délais à zéro.
 */
export function evaluateInvoiceDelinquency(
  invoice: Invoice,
  currentAbidjanDate: string,
  lateDays: number = 5,
  suspensionDays: number = 15
): InvoiceDelinquencyState {
  const lateSinceDate = addDaysToIsoDate(invoice.generatedDate, lateDays);
  const suspensionSinceDate = addDaysToIsoDate(invoice.generatedDate, suspensionDays);
  const daysSinceGeneration = diffDaysIso(invoice.generatedDate, currentAbidjanDate);

  if (invoice.status === 'annulee' || invoice.remainingAmount <= 0 || invoice.status === 'payee') {
    return {
      isPaid: true,
      isLate: false,
      isSuspensionTrigger: false,
      lateSinceDate,
      suspensionSinceDate,
      daysSinceGeneration,
    };
  }

  return {
    isPaid: false,
    isLate: currentAbidjanDate >= lateSinceDate,
    isSuspensionTrigger: currentAbidjanDate >= suspensionSinceDate,
    lateSinceDate,
    suspensionSinceDate,
    daysSinceGeneration,
  };
}

export interface StudentDebtStanding {
  totalBalanceDue: number;
  unpaidInvoices: Invoice[];
  lateInvoices: Invoice[];
  suspensionTriggerInvoices: Invoice[];
  isLate: boolean;
  shouldBeSuspended: boolean;
}

/**
 * Règle §11.7 : Si plusieurs échéances justifient la suspension, toutes doivent être identifiées.
 * La suspension n'est levée que lorsque TOUTES les échéances déclenchant la suspension sont soldées.
 */
export function evaluateStudentDebtStanding(
  studentInvoices: Invoice[],
  currentAbidjanDate: string,
  lateDays: number = 5,
  suspensionDays: number = 15
): StudentDebtStanding {
  const unpaidInvoices = studentInvoices
    .filter((inv) => inv.status !== 'annulee' && inv.remainingAmount > 0)
    .sort((a, b) => a.generatedDate.localeCompare(b.generatedDate));

  const lateInvoices: Invoice[] = [];
  const suspensionTriggerInvoices: Invoice[] = [];
  let totalBalanceDue = 0;

  for (const inv of unpaidInvoices) {
    totalBalanceDue += inv.remainingAmount;
    const state = evaluateInvoiceDelinquency(inv, currentAbidjanDate, lateDays, suspensionDays);
    if (state.isLate) {
      lateInvoices.push(inv);
    }
    if (state.isSuspensionTrigger) {
      suspensionTriggerInvoices.push(inv);
    }
  }

  return {
    totalBalanceDue,
    unpaidInvoices,
    lateInvoices,
    suspensionTriggerInvoices,
    isLate: lateInvoices.length > 0,
    shouldBeSuspended: suspensionTriggerInvoices.length > 0,
  };
}

export function normalizeGuardianPhoneKey(phone?: string): string {
  const digits = (phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00225') && digits.length >= 13) {
    return digits.slice(5);
  }
  if (digits.startsWith('225') && digits.length >= 11) {
    return digits.slice(3);
  }
  return digits;
}

export function getStudentFamilyKey(student: Pick<Student, 'id' | 'familyCode' | 'guardianPhone'>): {
  key: string;
  label: string;
  isGroupedBySharedKey: boolean;
} {
  const explicitCode = (student.familyCode || '').trim().toUpperCase();
  if (explicitCode) {
    return {
      key: `code:${explicitCode}`,
      label: `Code ${explicitCode}`,
      isGroupedBySharedKey: true,
    };
  }
  const phoneKey = normalizeGuardianPhoneKey(student.guardianPhone);
  if (phoneKey.length >= 8) {
    return {
      key: `tel:${phoneKey}`,
      label: student.guardianPhone.trim(),
      isGroupedBySharedKey: true,
    };
  }
  return {
    key: `solo:${student.id}`,
    label: student.guardianPhone?.trim() || 'Famille individuelle',
    isGroupedBySharedKey: false,
  };
}

export interface FamilyGroup {
  familyKey: string;
  label: string;
  guardianName: string;
  guardianPhone: string;
  familyCode?: string;
  students: Student[];
}

/**
 * Regroupe les élèves appartenant à un même foyer (même code famille explicite ou même téléphone tuteur normalisé).
 */
export function groupStudentsByFamily(students: Student[]): FamilyGroup[] {
  const map = new Map<string, FamilyGroup>();

  for (const s of students) {
    const info = getStudentFamilyKey(s);
    const existing = map.get(info.key);
    if (existing) {
      existing.students.push(s);
      if (!existing.familyCode && s.familyCode) {
        existing.familyCode = s.familyCode.trim().toUpperCase();
      }
    } else {
      map.set(info.key, {
        familyKey: info.key,
        label: s.guardianName || info.label,
        guardianName: s.guardianName || '',
        guardianPhone: s.guardianPhone || '',
        familyCode: s.familyCode?.trim() ? s.familyCode.trim().toUpperCase() : undefined,
        students: [s],
      });
    }
  }

  return Array.from(map.values()).map((group) => ({
    ...group,
    students: [...group.students].sort((a, b) =>
      a.fullNameNormalized.localeCompare(b.fullNameNormalized, 'fr')
    ),
  }));
}

