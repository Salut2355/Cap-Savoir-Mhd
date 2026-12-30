import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  UserCheck,
  Archive,
  LogOut,
  Phone,
  MapPin,
  Calendar,
  Wallet,
  Edit3,
  Trash2,
  PauseCircle,
  PlayCircle,
  Copy,
  BellRing,
  MessageCircle,
  ArrowLeft,
  Users,
  CheckCircle2,
  Percent,
  Clock,
  ChevronRight,
  SlidersHorizontal,
  RotateCcw,
  X,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { diffDaysIso, formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  computeUpcomingCycleForStudent,
  evaluateInvoiceDelinquency,
  evaluateStudentDebtStanding,
  getStudentFamilyKey,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
  resolveActiveDiscountForDate,
  resolveRateForDate,
} from '../engine/billingEngine';
import {
  getEffectivePromiseStatus,
  PAYMENT_PROMISE_STATUS_LABELS,
} from '../engine/financeEngine';
import {
  getDisplayedGroupOccupancy,
  getEffectiveGroupCapacity,
  studentOccupiesGroupSeat,
  validateGroupPlacement,
} from '../engine/groupEngine';
import {
  classifyStudentFinancialOverview,
  computeStudentScopeCounts,
  filterStudentsList,
  type StudentFinancialFilter,
  type StudentScopeFilter,
} from '../engine/studentsFilterEngine';
import {
  buildStudentTimeline,
  type StudentTimelineCategory,
} from '../engine/timelineEngine';
import { buildTelUrl, buildWhatsAppUrl } from '../lib/whatsapp';
import {
  ACADEMIC_LEVELS,
  type AcademicLevel,
  type DiscountType,
  type Invoice,
  type PaymentPromiseStatus,
  type ReminderChannel,
  type ReminderKind,
  type Student,
  type StudentStatus,
} from '../types/domain';

import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs, UnderlineTabs } from '../components/ui/Tabs';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';

const STATUS_LABELS: Record<StudentStatus, string> = {
  preinscrit: 'Préinscrit',
  inscrit: 'Inscrit',
  actif: 'Actif',
  suspendu: 'Suspendu',
  en_pause: 'En pause',
  parti: 'Parti',
  archive: 'Archivé',
};

const STATUS_TEXT_TONE: Record<StudentStatus, string> = {
  preinscrit: 'text-[#525B76]',
  inscrit: 'text-[#202A55]',
  actif: 'text-[#0C7516]',
  suspendu: 'text-rose-700',
  en_pause: 'text-[#B84A00]',
  parti: 'text-[#525B76]/75',
  archive: 'text-[#525B76]/60',
};

const ATTENDANCE_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  present: { label: 'Présent', cls: 'text-[#0C7516]' },
  en_retard: { label: 'Retard', cls: 'text-[#B84A00]' },
  absent_justifie: { label: 'Abs. justifiée', cls: 'text-[#525B76]' },
  absent_non_justifie: { label: 'Abs. non justifiée', cls: 'text-rose-700' },
  non_pointe: { label: 'Non pointé', cls: 'text-[#525B76]/70' },
};

function getFinancialBadgeToneClass(badge: string, hasOverdue?: boolean): string {
  if (badge === 'impaye') return 'bg-[#FDECEC] text-[#A8201A]';
  if (badge === 'partielle') {
    return hasOverdue ? 'bg-[#FDECEC] text-[#A8201A]' : 'bg-[#FFF3E6] text-[#8A3700]';
  }
  if (badge === 'echeance_proche') return 'bg-[#FFF3E6] text-[#8A3700]';
  if (badge === 'a_regler') return 'bg-[#F0F4FD] text-[#063199]';
  return 'bg-[#EEF9EF] text-[#0C7A17]';
}

function getFinancialTextToneClass(badge: string, hasOverdue?: boolean): string {
  if (badge === 'impaye') return 'text-[#A8201A]';
  if (badge === 'partielle') return hasOverdue ? 'text-[#A8201A]' : 'text-[#8A3700]';
  if (badge === 'echeance_proche') return 'text-[#8A3700]';
  if (badge === 'a_regler') return 'text-[#063199]';
  return 'text-[#0C7A17]';
}

function getInvoiceDisplayState(
  inv: Invoice,
  today: string,
  lateDays: number,
  suspensionDays: number
): { label: string; toneClass: string; isApproaching: boolean; isPartial: boolean; isLate: boolean } {
  if (inv.status === 'annulee') {
    return { label: 'Annulée', toneClass: 'text-[#525B76]', isApproaching: false, isPartial: false, isLate: false };
  }
  if (inv.status === 'payee' || inv.remainingAmount <= 0) {
    return { label: 'Soldée', toneClass: 'text-[#0C7A17]', isApproaching: false, isPartial: false, isLate: false };
  }
  const delinq = evaluateInvoiceDelinquency(inv, today, lateDays, suspensionDays);
  const isPartial =
    inv.status === 'partielle' || (inv.amountPaid > 0 && inv.remainingAmount > 0);
  const isApproaching = isInvoiceApproachingDue(inv, today);
  if (isPartial) {
    return {
      label: delinq.isLate ? 'Partielle · Retard' : 'Partielle',
      toneClass: delinq.isLate ? 'text-[#A8201A]' : 'text-[#8A3700]',
      isApproaching,
      isPartial: true,
      isLate: delinq.isLate,
    };
  }
  if (delinq.isLate) {
    return { label: 'En retard', toneClass: 'text-[#A8201A]', isApproaching, isPartial: false, isLate: true };
  }
  if (isApproaching) {
    return { label: 'Échéance proche', toneClass: 'text-[#8A3700]', isApproaching: true, isPartial: false, isLate: false };
  }
  return { label: 'À régler', toneClass: 'text-[#063199]', isApproaching: false, isPartial: false, isLate: false };
}

function getInitials(firstName: string, lastName: string): string {
  const a = (firstName || '').trim().charAt(0).toUpperCase();
  const b = (lastName || '').trim().charAt(0).toUpperCase();
  return `${a}${b}` || 'CS';
}

export interface StudentsPreset {
  studentId?: string | null;
  search?: string;
  scope?: StudentScopeFilter;
  dossierTab?: 'infos' | 'finances' | 'presences' | 'chronologie';
  openCreate?: boolean;
  nonce: number;
}

interface StudentsViewProps {
  onOpenPaymentForStudent?: (studentId: string) => void;
  preset?: StudentsPreset | null;
  onConsumePreset?: () => void;
}

export const StudentsView: React.FC<StudentsViewProps> = ({
  onOpenPaymentForStudent,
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
    attendances,
    groupAssignments,
    refunds,
    parentReminders,
    paymentPromises,
    paymentPromiseHistory,
    studentDiscounts,
    studentDiscountHistory,
    tuitionRates,
    rateHistory,
    centerSettings,
    isOnline,
    createStudent,
    updateStudent,
    recordStudentDeparture,
    toggleStudentArchive,
    deleteTestStudentCascade,
    recordParentReminder,
    createPaymentPromise,
    updatePaymentPromise,
    saveStudentDiscount,
  } = useCapSavoir();

  const isPrimaryOwner = user?.email?.toLowerCase() === 'mb853724@gmail.com';
  const isOwner = userRole === 'owner';

  const today = getCurrentAbidjanDate();
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);

  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState<StudentScopeFilter>('tous');
  const [filterGroupId, setFilterGroupId] = useState<string>('ALL');
  const [filterLevel, setFilterLevel] = useState<AcademicLevel | 'ALL'>('ALL');
  const [filterFinancial, setFilterFinancial] = useState<StudentFinancialFilter>('ALL');
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [dossierTab, setDossierTab] = useState<'infos' | 'finances' | 'presences' | 'chronologie'>('infos');
  const [timelineFilter, setTimelineFilter] = useState<'tous' | StudentTimelineCategory>('tous');

  useEffect(() => {
    if (!preset) return;
    if (preset.scope) {
      setFilterScope(preset.scope);
    } else if (preset.studentId) {
      setFilterScope('tous');
    }
    if (typeof preset.search === 'string') {
      setSearch(preset.search);
    }
    if (preset.studentId) {
      setSelectedStudentId(preset.studentId);
      setDossierTab(preset.dossierTab || 'infos');
    } else if (preset.dossierTab) {
      setDossierTab(preset.dossierTab);
    }
    if (!preset.openCreate) {
      onConsumePreset?.();
    }
  }, [preset?.nonce]);

  // Form states
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [level, setLevel] = useState<AcademicLevel>('CP1');
  const [groupId, setGroupId] = useState('');
  const [status, setStatus] = useState<StudentStatus>('actif');
  const [enrollmentDate, setEnrollmentDate] = useState(today);
  const [courseStartDate, setCourseStartDate] = useState(today);
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianRelation, setGuardianRelation] = useState('Parent');
  const [familyCode, setFamilyCode] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [allowLevelOverride, setAllowLevelOverride] = useState(false);
  const [allowCapacityOverride, setAllowCapacityOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Departure & dossier action states
  const [departureModalStudent, setDepartureModalStudent] = useState<Student | null>(null);
  const [departureDate, setDepartureDate] = useState(today);
  const [departureReason, setDepartureReason] = useState('');
  const [departureError, setDepartureError] = useState<string | null>(null);
  const [departureSaving, setDepartureSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedReminder, setCopiedReminder] = useState(false);
  const [copiedFamilyReminder, setCopiedFamilyReminder] = useState(false);
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<string | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);

  // Reactivation modal states
  const [reactivateModalStudent, setReactivateModalStudent] = useState<Student | null>(null);
  const [reactivateGroupId, setReactivateGroupId] = useState('');
  const [reactivateLevelOverride, setReactivateLevelOverride] = useState(false);
  const [reactivateCapacityOverride, setReactivateCapacityOverride] = useState(false);
  const [reactivateOverrideReason, setReactivateOverrideReason] = useState('');
  const [reactivateError, setReactivateError] = useState<string | null>(null);
  const [reactivateSaving, setReactivateSaving] = useState(false);

  // Parent reminder inline log form
  const [remChannel, setRemChannel] = useState<ReminderChannel>('whatsapp');
  const [remKind, setRemKind] = useState<ReminderKind>('pre_echeance');
  const [remSummary, setRemSummary] = useState('');
  const [remSaving, setRemSaving] = useState(false);
  const [remFeedback, setRemFeedback] = useState<string | null>(null);

  // Payment promises inline form in dossier finances
  const [promAmount, setPromAmount] = useState<number>(0);
  const [promDate, setPromDate] = useState<string>(today);
  const [promNote, setPromNote] = useState<string>('');
  const [promSaving, setPromSaving] = useState(false);
  const [promFeedback, setPromFeedback] = useState<string | null>(null);
  const [editingPromiseId, setEditingPromiseId] = useState<string | null>(null);
  const [editPromAmount, setEditPromAmount] = useState<number>(0);
  const [editPromDate, setEditPromDate] = useState<string>(today);
  const [editPromNote, setEditPromNote] = useState<string>('');
  const [openPromHistoryId, setOpenPromHistoryId] = useState<string | null>(null);

  // Student individual discount form (owner only, future non-generated invoices only)
  const [discType, setDiscType] = useState<DiscountType>('pourcentage');
  const [discValue, setDiscValue] = useState<number>(10);
  const [discEffectiveDate, setDiscEffectiveDate] = useState<string>(today);
  const [discReason, setDiscReason] = useState<string>('');
  const [discSaving, setDiscSaving] = useState(false);
  const [discFeedback, setDiscFeedback] = useState<string | null>(null);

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

  const standingByStudentId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateStudentDebtStanding>>();
    for (const s of students) {
      map.set(
        s.id,
        evaluateStudentDebtStanding(
          invoicesByStudentId.get(s.id) || [],
          today,
          lateDays,
          suspensionDays
        )
      );
    }
    return map;
  }, [students, invoicesByStudentId, today, lateDays, suspensionDays]);

  const scopeCounts = useMemo(
    () => computeStudentScopeCounts(students, standingByStudentId, today),
    [students, standingByStudentId, today]
  );

  const financialOverviewByStudentId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof classifyStudentFinancialOverview>>();
    for (const s of students) {
      map.set(s.id, classifyStudentFinancialOverview(standingByStudentId.get(s.id), today));
    }
    return map;
  }, [students, standingByStudentId, today]);

  const financialSummary = useMemo(() => {
    let overdueTotalAmount = 0;
    let dueNotOverdueTotalAmount = 0;
    for (const ov of financialOverviewByStudentId.values()) {
      overdueTotalAmount += ov.overdueAmount;
      dueNotOverdueTotalAmount += ov.dueNotOverdueAmount;
    }
    return {
      overdueTotalAmount,
      dueNotOverdueTotalAmount,
      totalBalanceDue: overdueTotalAmount + dueNotOverdueTotalAmount,
    };
  }, [financialOverviewByStudentId]);

  const filteredStudents = useMemo(
    () =>
      filterStudentsList({
        students,
        standingByStudentId,
        today,
        scope: filterScope,
        search,
        level: filterLevel,
        groupId: filterGroupId,
        financialFilter: filterFinancial,
      }),
    [
      students,
      standingByStudentId,
      today,
      filterScope,
      search,
      filterLevel,
      filterGroupId,
      filterFinancial,
    ]
  );

  const secondaryFiltersCount =
    (filterLevel !== 'ALL' ? 1 : 0) +
    (filterGroupId !== 'ALL' ? 1 : 0) +
    (filterFinancial !== 'ALL' ? 1 : 0);

  const hasAnyActiveFilter =
    search.trim().length > 0 || filterScope !== 'tous' || secondaryFiltersCount > 0;

  const resetAllFilters = () => {
    setSearch('');
    setFilterScope('tous');
    setFilterGroupId('ALL');
    setFilterLevel('ALL');
    setFilterFinancial('ALL');
  };

  const selectedStudent = students.find((s) => s.id === selectedStudentId) || null;

  useEffect(() => {
    setDiscFeedback(null);
    if (!selectedStudentId) return;
    const existingDisc = studentDiscounts.find((d) => d.studentId === selectedStudentId);
    if (existingDisc) {
      setDiscType(existingDisc.discountType);
      setDiscValue(existingDisc.value);
      setDiscEffectiveDate(existingDisc.effectiveFromDate);
      setDiscReason(existingDisc.reason);
    } else {
      setDiscType('pourcentage');
      setDiscValue(10);
      setDiscEffectiveDate(today);
      setDiscReason('');
    }
  }, [selectedStudentId, studentDiscounts, today]);

  const selectedFamilySiblings = useMemo(() => {
    if (!selectedStudent) return [];
    const info = getStudentFamilyKey(selectedStudent);
    if (!info.isGroupedBySharedKey) return [];
    return students
      .filter((s) => s.id !== selectedStudent.id && getStudentFamilyKey(s).key === info.key)
      .sort((a, b) => a.firstName.localeCompare(b.firstName, 'fr'));
  }, [selectedStudent, students]);

  const activeCountByGroup = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of groups) {
      map.set(g.id, getDisplayedGroupOccupancy(g, students, groupSeats, editingStudent?.id));
    }
    return map;
  }, [groups, students, groupSeats, editingStudent]);

  const selectedFormGroup = groups.find((g) => g.id === groupId);
  const selectedGroupCount = groupId ? activeCountByGroup.get(groupId) || 0 : 0;
  const selectedGroupCapacity = getEffectiveGroupCapacity(selectedFormGroup);
  const selectedAlreadyInGroup = Boolean(
    editingStudent &&
      editingStudent.groupId === groupId &&
      studentOccupiesGroupSeat(editingStudent.status)
  );
  const selectedWillOccupySeat = studentOccupiesGroupSeat(status);
  const selectedLevelIncompatible = Boolean(
    selectedFormGroup && !selectedFormGroup.levels.includes(level)
  );
  const selectedCapacityReached = Boolean(
    selectedFormGroup &&
      selectedWillOccupySeat &&
      !selectedAlreadyInGroup &&
      selectedGroupCount >= selectedGroupCapacity
  );

  const openCreateForm = () => {
    setEditingStudent(null);
    setFirstName('');
    setLastName('');
    setLevel('CP1');
    const firstCompat =
      groups.find(
        (g) =>
          !g.isArchived &&
          g.levels.includes('CP1') &&
          getDisplayedGroupOccupancy(g, students, groupSeats) < getEffectiveGroupCapacity(g)
      ) || groups.find((g) => !g.isArchived && g.levels.includes('CP1'));
    setGroupId(firstCompat?.id || '');
    setStatus('actif');
    setEnrollmentDate(today);
    setCourseStartDate(today);
    setGuardianName('');
    setGuardianPhone('');
    setGuardianRelation('Parent');
    setFamilyCode('');
    setNeighborhood('');
    setPhone('');
    setNotes('');
    setTransferReason('');
    setAllowLevelOverride(false);
    setAllowCapacityOverride(false);
    setOverrideReason('');
    setFormError(null);
    setShowForm(true);
  };

  useEffect(() => {
    if (preset?.openCreate) {
      openCreateForm();
      onConsumePreset?.();
    }
  }, [preset?.nonce, preset?.openCreate]);

  const openEditForm = (s: Student) => {
    setEditingStudent(s);
    setFirstName(s.firstName);
    setLastName(s.lastName);
    setLevel(s.level);
    setGroupId(s.groupId);
    setStatus(s.status);
    setEnrollmentDate(s.enrollmentDate);
    setCourseStartDate(s.courseStartDate);
    setGuardianName(s.guardianName);
    setGuardianPhone(s.guardianPhone);
    setGuardianRelation(s.guardianRelation || 'Parent');
    setFamilyCode(s.familyCode || '');
    setNeighborhood(s.neighborhood || '');
    setPhone(s.phone || '');
    setNotes(s.notes || '');
    setTransferReason('');
    setAllowLevelOverride(false);
    setAllowCapacityOverride(false);
    setOverrideReason('');
    setFormError(null);
    setShowForm(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!groupId) {
      setFormError('Veuillez sélectionner un groupe compatible.');
      return;
    }
    const targetGrp = groups.find((g) => g.id === groupId);
    const liveCount = getDisplayedGroupOccupancy(targetGrp, students, groupSeats, editingStudent?.id);
    const placement = validateGroupPlacement({
      level,
      group: targetGrp,
      activeMemberCount: liveCount,
      occupiesSeat: studentOccupiesGroupSeat(status),
      alreadyOccupiesSeatInGroup: Boolean(
        editingStudent &&
          editingStudent.groupId === groupId &&
          studentOccupiesGroupSeat(editingStudent.status)
      ),
      allowLevelOverride: isOwner ? allowLevelOverride : false,
      allowCapacityOverride: isOwner ? allowCapacityOverride : false,
      overrideReason: isOwner ? overrideReason : undefined,
      userRole,
    });
    if (!placement.ok) {
      setFormError(placement.message);
      return;
    }
    setSaving(true);
    try {
      if (editingStudent) {
        await updateStudent(
          editingStudent.id,
          {
            firstName,
            lastName,
            level,
            groupId,
            status,
            enrollmentDate,
            courseStartDate,
            guardianName,
            guardianPhone,
            guardianRelation,
            familyCode,
            neighborhood,
            phone,
            notes,
          },
          transferReason,
          placement.usedLevelOverride || placement.usedCapacityOverride
            ? {
                levelOverride: placement.usedLevelOverride,
                capacityOverride: placement.usedCapacityOverride,
                overrideReason: placement.cleanedOverrideReason,
              }
            : undefined
        );
      } else {
        const created = await createStudent({
          firstName,
          lastName,
          level,
          groupId,
          status,
          enrollmentDate,
          courseStartDate,
          guardianName,
          guardianPhone,
          guardianRelation,
          familyCode,
          neighborhood,
          phone,
          notes,
          levelOverride: placement.usedLevelOverride,
          capacityOverride: placement.usedCapacityOverride,
          overrideReason: placement.cleanedOverrideReason,
        });
        setSelectedStudentId(created.id);
      }
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeparture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!departureModalStudent) return;
    setDepartureError(null);
    setDepartureSaving(true);
    try {
      await recordStudentDeparture({
        studentId: departureModalStudent.id,
        effectiveDepartureDate: departureDate,
        departureReason: departureReason || 'Départ déclaré',
      });
      setDepartureModalStudent(null);
      setDepartureReason('');
    } catch (err) {
      setDepartureError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du départ.');
    } finally {
      setDepartureSaving(false);
    }
  };

  const openReactivationModal = (student: Student, initialError?: string) => {
    const restoredStatus: StudentStatus =
      student.preArchiveStatus && student.preArchiveStatus !== 'archive'
        ? student.preArchiveStatus
        : 'actif';
    const occupiesSeat = studentOccupiesGroupSeat(restoredStatus);
    const prevGrp = groups.find((g) => g.id === student.groupId && !g.isArchived);
    const compatibleFree = groups.find((g) => {
      if (g.isArchived || !g.levels.includes(student.level)) return false;
      if (!occupiesSeat) return true;
      const occ = getDisplayedGroupOccupancy(g, students, groupSeats, student.id);
      return occ < getEffectiveGroupCapacity(g);
    });
    const fallbackCompat = groups.find((g) => !g.isArchived && g.levels.includes(student.level));

    setReactivateModalStudent(student);
    setReactivateGroupId(prevGrp?.id || compatibleFree?.id || fallbackCompat?.id || '');
    setReactivateLevelOverride(false);
    setReactivateCapacityOverride(false);
    setReactivateOverrideReason('');
    setReactivateError(initialError || null);
  };

  const handleToggleArchive = async (student: Student) => {
    setActionError(null);
    if (student.status !== 'archive') {
      try {
        await toggleStudentArchive(student.id, true);
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : 'Impossible d’archiver le dossier élève.'
        );
      }
      return;
    }

    const restoredStatus: StudentStatus =
      student.preArchiveStatus && student.preArchiveStatus !== 'archive'
        ? student.preArchiveStatus
        : 'actif';
    const targetGrp = groups.find((g) => g.id === student.groupId);
    const liveCount = getDisplayedGroupOccupancy(targetGrp, students, groupSeats, student.id);
    const placement = validateGroupPlacement({
      level: student.level,
      group: targetGrp,
      activeMemberCount: liveCount,
      occupiesSeat: studentOccupiesGroupSeat(restoredStatus),
      alreadyOccupiesSeatInGroup: false,
      userRole,
    });

    if (!placement.ok) {
      openReactivationModal(student, placement.message);
      return;
    }

    try {
      await toggleStudentArchive(student.id, false);
    } catch (err) {
      openReactivationModal(
        student,
        err instanceof Error ? err.message : 'Impossible de réactiver l’élève.'
      );
    }
  };

  const handleConfirmReactivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reactivateModalStudent || reactivateSaving) return;
    setReactivateError(null);

    if (!reactivateGroupId) {
      setReactivateError('Veuillez sélectionner un groupe pour réactiver cet élève.');
      return;
    }

    const restoredStatus: StudentStatus =
      reactivateModalStudent.preArchiveStatus &&
      reactivateModalStudent.preArchiveStatus !== 'archive'
        ? reactivateModalStudent.preArchiveStatus
        : 'actif';
    const targetGrp = groups.find((g) => g.id === reactivateGroupId);
    const liveCount = getDisplayedGroupOccupancy(targetGrp, students, groupSeats, reactivateModalStudent.id);

    const placement = validateGroupPlacement({
      level: reactivateModalStudent.level,
      group: targetGrp,
      activeMemberCount: liveCount,
      occupiesSeat: studentOccupiesGroupSeat(restoredStatus),
      alreadyOccupiesSeatInGroup: false,
      allowLevelOverride: isOwner ? reactivateLevelOverride : false,
      allowCapacityOverride: isOwner ? reactivateCapacityOverride : false,
      overrideReason: isOwner ? reactivateOverrideReason : undefined,
      userRole,
    });

    if (!placement.ok) {
      setReactivateError(placement.message);
      return;
    }

    setReactivateSaving(true);
    try {
      await toggleStudentArchive(reactivateModalStudent.id, false, {
        targetGroupId: reactivateGroupId,
        levelOverride: placement.usedLevelOverride,
        capacityOverride: placement.usedCapacityOverride,
        overrideReason: placement.cleanedOverrideReason,
      });
      setReactivateModalStudent(null);
    } catch (err) {
      setReactivateError(
        err instanceof Error ? err.message : 'Impossible de réactiver le dossier élève.'
      );
    } finally {
      setReactivateSaving(false);
    }
  };

  const handleTogglePause = async (student: Student) => {
    setActionError(null);
    try {
      const nextStatus: StudentStatus = student.status === 'en_pause' ? 'actif' : 'en_pause';
      await updateStudent(student.id, { status: nextStatus });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de changer le statut de pause.');
    }
  };

  const buildReminderMessage = (student: Student) => {
    const standing = standingByStudentId.get(student.id);
    if (!standing || standing.totalBalanceDue <= 0) return '';
    const allApproaching =
      !standing.isLate &&
      standing.unpaidInvoices.every((inv) => isInvoiceApproachingDue(inv, today));
    const cycleList = standing.unpaidInvoices
      .map(
        (inv) =>
          `- ${inv.invoiceNumber} (cycle du ${formatDateFr(inv.cycleStartDate)} au ${formatDateFr(inv.cycleEndDate)}, fin le ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
      )
      .join('\n');
    return allApproaching
      ? `Bonjour ${student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} concernant ${student.firstName} ${student.lastName} (${student.matricule}) :\nL'échéance mensuelle approche de sa fin de cycle :\n${cycleList}\nTotal à prévoir : ${formatFCFA(standing.totalBalanceDue)}.\nMerci par avance pour votre règlement.`
      : `Bonjour ${student.guardianName},\nRappel amiable de ${centerSettings?.centerName || 'CAP SAVOIR'} concernant la scolarité de ${student.firstName} ${student.lastName} (${student.matricule}) :\n${cycleList}\nTotal restant dû : ${formatFCFA(standing.totalBalanceDue)}.\nMerci pour votre règlement.`;
  };

  const handleCopyReminder = async (student: Student) => {
    const text = buildReminderMessage(student);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedReminder(true);
      setTimeout(() => setCopiedReminder(false), 2500);
    } catch {
      setActionError('Copie automatique bloquée par le navigateur.');
    }
  };

  const buildFamilyReminderMessage = (student: Student) => {
    const allMembers = [student, ...selectedFamilySiblings];
    const lines: string[] = [];
    let totalFamilyDue = 0;
    for (const member of allMembers) {
      const st = standingByStudentId.get(member.id);
      if (!st || st.totalBalanceDue <= 0) continue;
      totalFamilyDue += st.totalBalanceDue;
      lines.push(`• ${member.firstName} ${member.lastName} (${member.level}) : ${formatFCFA(st.totalBalanceDue)}`);
      for (const inv of st.unpaidInvoices) {
        lines.push(
          `   - ${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
        );
      }
    }
    if (totalFamilyDue <= 0) return '';
    return `Bonjour ${student.guardianName},\nRécapitulatif fratrie ${centerSettings?.centerName || 'CAP SAVOIR'} :\n${lines.join('\n')}\nTotal foyer : ${formatFCFA(totalFamilyDue)}.\nMerci par avance.`;
  };

  const handleCopyFamilyReminder = async (student: Student) => {
    const text = buildFamilyReminderMessage(student);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFamilyReminder(true);
      setTimeout(() => setCopiedFamilyReminder(false), 2500);
    } catch {
      setActionError('Copie automatique bloquée par le navigateur.');
    }
  };

  const handleSaveStudentReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;
    setRemFeedback(null);
    setRemSaving(true);
    try {
      const stStanding = standingByStudentId.get(selectedStudent.id);
      const unpaidIds = stStanding?.unpaidInvoices.map((i) => i.id) || [];
      await recordParentReminder({
        studentId: selectedStudent.id,
        invoiceIds: unpaidIds,
        channel: remChannel,
        kind: remKind,
        summary: remSummary,
      });
      setRemSummary('');
      setRemFeedback('Relance journalisée dans le dossier.');
    } catch (err) {
      setRemFeedback(err instanceof Error ? err.message : 'Impossible de journaliser la relance.');
    } finally {
      setRemSaving(false);
    }
  };

  const handleSaveStudentPromise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || promSaving) return;
    setPromFeedback(null);
    setPromSaving(true);
    try {
      const stStanding = standingByStudentId.get(selectedStudent.id);
      await createPaymentPromise({
        studentId: selectedStudent.id,
        invoiceId: stStanding?.unpaidInvoices[0]?.id,
        promisedAmount: promAmount,
        promisedDate: promDate,
        note: promNote,
      });
      setPromNote('');
      setPromAmount(0);
      setPromFeedback('Promesse de paiement enregistrée.');
    } catch (err) {
      setPromFeedback(err instanceof Error ? err.message : 'Impossible d’enregistrer la promesse.');
    } finally {
      setPromSaving(false);
    }
  };

  const handleUpdateStudentPromiseStatus = async (
    promiseId: string,
    nextStatus: PaymentPromiseStatus
  ) => {
    setPromFeedback(null);
    setPromSaving(true);
    try {
      await updatePaymentPromise({ promiseId, status: nextStatus });
      setPromFeedback(`Statut mis à jour : ${PAYMENT_PROMISE_STATUS_LABELS[nextStatus]}.`);
    } catch (err) {
      setPromFeedback(err instanceof Error ? err.message : 'Impossible de modifier la promesse.');
    } finally {
      setPromSaving(false);
    }
  };

  const handleSaveStudentRescheduledPromise = async (promiseId: string) => {
    if (promSaving) return;
    setPromFeedback(null);
    setPromSaving(true);
    try {
      await updatePaymentPromise({
        promiseId,
        status: 'a_venir',
        promisedAmount: editPromAmount,
        promisedDate: editPromDate,
        note: editPromNote,
      });
      setEditingPromiseId(null);
      setPromFeedback(`Promesse reportée au ${formatDateFr(editPromDate)}.`);
    } catch (err) {
      setPromFeedback(err instanceof Error ? err.message : 'Impossible de reporter la promesse.');
    } finally {
      setPromSaving(false);
    }
  };

  const handleSaveStudentDiscountForm = async (
    e: React.FormEvent,
    targetActive: boolean
  ) => {
    e.preventDefault();
    if (!selectedStudent || discSaving) return;
    setDiscFeedback(null);
    setDiscSaving(true);
    try {
      const existingDisc = studentDiscounts.find((d) => d.studentId === selectedStudent.id);
      const effectiveValue =
        !targetActive && (!discValue || discValue <= 0) && existingDisc
          ? existingDisc.value
          : discValue;
      await saveStudentDiscount({
        studentId: selectedStudent.id,
        discountType: discType,
        value: effectiveValue,
        isActive: targetActive,
        effectiveFromDate: discEffectiveDate,
        reason: discReason,
      });
      setDiscFeedback(
        targetActive
          ? 'Remise individuelle enregistrée pour les futures échéances non générées.'
          : 'Remise individuelle désactivée pour les prochaines échéances.'
      );
    } catch (err) {
      setDiscFeedback(err instanceof Error ? err.message : 'Erreur lors de la mise à jour de la remise.');
    } finally {
      setDiscSaving(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Élèves"
        subtitle={`${students.length} élève${students.length > 1 ? 's' : ''} · Gestion et suivi des apprenants`}
        actions={
          <button
            type="button"
            onClick={openCreateForm}
            className="cs-btn-cta min-h-[44px] px-4 sm:px-5 text-sm shrink-0"
          >
            <Plus className="w-4 h-4" />
            Nouvel élève
          </button>
        }
      />

      {!isOnline && (
        <BannerAlert tone="warning">
          <strong>Mode hors-ligne :</strong> les élèves affichés proviennent de votre copie locale. Les modifications seront synchronisées au retour de la connexion.
        </BannerAlert>
      )}

      {/* Point focal unique bleu nuit : effectif actif & synthèse financière séparée */}
      <section className="rounded-2xl bg-[#202A55] text-white overflow-hidden shadow-[0_4px_14px_rgba(32,42,85,0.16)]">
        <div className="px-4 sm:px-5 pt-4 sm:pt-5 pb-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-white/75 uppercase tracking-wide">
                Effectif actif
              </h2>
              <p className="text-[28px] sm:text-[32px] font-extrabold tracking-tight text-white tabular-nums leading-[1.08] mt-1">
                {scopeCounts.actifs}{' '}
                <span className="text-base sm:text-lg font-bold text-white/75">
                  élève{scopeCounts.actifs > 1 ? 's' : ''}
                </span>
              </p>
              <p className="text-xs text-white/70 mt-1 tabular-nums">
                {scopeCounts.tous} au total
                {scopeCounts.a_venir > 0 ? ` · ${scopeCounts.a_venir} à venir` : ''}
                {scopeCounts.archives > 0 ? ` · ${scopeCounts.archives} archivé${scopeCounts.archives > 1 ? 's' : ''}` : ''}
              </p>
            </div>
            {financialSummary.totalBalanceDue > 0 && (
              <div className="text-left sm:text-right min-w-0">
                <p className="text-[11px] font-semibold text-white/70">Solde total dû</p>
                <p className="text-base sm:text-lg font-extrabold text-white tabular-nums">
                  {formatFCFA(financialSummary.totalBalanceDue)}
                </p>
                {scopeCounts.partielles > 0 && (
                  <p className="text-[11px] text-amber-200 font-semibold tabular-nums">
                    {scopeCounts.partielles} partielle{scopeCounts.partielles > 1 ? 's' : ''}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setFilterScope('tous');
                setFilterFinancial((prev) => (prev === 'impaye' ? 'ALL' : 'impaye'));
              }}
              className={`min-h-[44px] rounded-xl px-3.5 py-2.5 text-left transition cursor-pointer border ${
                filterFinancial === 'impaye'
                  ? 'bg-rose-500/25 border-rose-300/70'
                  : 'bg-white/10 hover:bg-white/15 border-white/10'
              }`}
            >
              <p className="text-[11px] font-semibold text-white/75">En retard</p>
              <p className="text-base font-extrabold text-rose-200 tabular-nums mt-0.5 break-words">
                {formatFCFA(financialSummary.overdueTotalAmount)}
              </p>
              <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                {scopeCounts.en_retard} élève{scopeCounts.en_retard > 1 ? 's' : ''}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterScope('tous');
                setFilterFinancial((prev) => (prev === 'a_regler' ? 'ALL' : 'a_regler'));
              }}
              className={`min-h-[44px] rounded-xl px-3.5 py-2.5 text-left transition cursor-pointer border ${
                filterFinancial === 'a_regler'
                  ? 'bg-sky-400/25 border-sky-200/70'
                  : 'bg-white/10 hover:bg-white/15 border-white/10'
              }`}
            >
              <p className="text-[11px] font-semibold text-white/75">À régler (non échues)</p>
              <p className="text-base font-extrabold text-white tabular-nums mt-0.5 break-words">
                {formatFCFA(financialSummary.dueNotOverdueTotalAmount)}
              </p>
              <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                {scopeCounts.a_regler} élève{scopeCounts.a_regler > 1 ? 's' : ''}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterFinancial('ALL');
                setFilterScope((prev) => (prev === 'a_signaler' ? 'tous' : 'a_signaler'));
              }}
              className={`min-h-[44px] rounded-xl px-3.5 py-2.5 text-left transition cursor-pointer border ${
                filterScope === 'a_signaler'
                  ? 'bg-[#F47214]/30 border-[#F47214]/80'
                  : 'bg-white/10 hover:bg-white/15 border-white/10'
              }`}
            >
              <p className="text-[11px] font-semibold text-white/75">Échéances proches</p>
              <p className="text-base font-extrabold text-amber-200 tabular-nums mt-0.5">
                {scopeCounts.a_signaler}
              </p>
              <p className="text-[11px] text-white/70 tabular-nums mt-0.5">
                Fenêtre J-{leadDays}
              </p>
            </button>
          </div>
        </div>
      </section>

      {/* Search, Primary Category Tabs & Collapsible Secondary Filters */}
      <div className="cs-panel px-4 pt-4 pb-1 space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#525B76] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un élève, matricule, téléphone..."
              className="cs-input w-full min-h-[44px] pl-10 pr-3 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFiltersPanel((v) => !v)}
            aria-expanded={showFiltersPanel}
            className={`cs-btn-secondary min-h-[44px] px-3.5 text-xs shrink-0 ${
              showFiltersPanel || secondaryFiltersCount > 0
                ? 'border-[#202A55] bg-[#F0F4FD] text-[#202A55]'
                : ''
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">Filtres</span>
            {secondaryFiltersCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1 rounded-full bg-[#202A55] text-white text-[11px] font-bold tabular-nums">
                {secondaryFiltersCount}
              </span>
            )}
          </button>
        </div>

        {/* Collapsible Secondary Filters Panel */}
        {showFiltersPanel && (
          <div className="border-t border-[#DFE0E1]/70 pt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#525B76] mb-1">
                Niveau scolaire
              </label>
              <select
                value={filterLevel}
                onChange={(e) => setFilterLevel(e.target.value as AcademicLevel | 'ALL')}
                aria-label="Filtrer par niveau"
                className="cs-input w-full min-h-[44px] px-3 text-sm font-medium text-[#202A55] bg-white"
              >
                <option value="ALL">Tous niveaux</option>
                {ACADEMIC_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#525B76] mb-1">
                Groupe
              </label>
              <select
                value={filterGroupId}
                onChange={(e) => setFilterGroupId(e.target.value)}
                aria-label="Filtrer par groupe"
                className="cs-input w-full min-h-[44px] px-3 text-sm font-medium text-[#202A55] bg-white"
              >
                <option value="ALL">Tous groupes</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code} · {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#525B76] mb-1">
                Situation financière
              </label>
              <select
                value={filterFinancial}
                onChange={(e) => setFilterFinancial(e.target.value as StudentFinancialFilter)}
                aria-label="Filtrer par situation financière"
                className="cs-input w-full min-h-[44px] px-3 text-sm font-medium text-[#202A55] bg-white"
              >
                <option value="ALL">Toutes situations</option>
                <option value="impaye">En retard</option>
                <option value="partielle">Partielle</option>
                <option value="a_regler">À régler</option>
                <option value="echeance_proche">Échéance proche</option>
                <option value="a_jour">À jour</option>
              </select>
            </div>
          </div>
        )}

        {/* Active approaching preset notice (e.g. opened from Dashboard or focal card) */}
        {filterScope === 'a_signaler' && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#FFF3E6] border border-[#F47214]/30 px-3 py-1 text-xs text-[#8A3700]">
            <span className="font-semibold">
              Filtre actif : Échéances proches J-{leadDays} ({scopeCounts.a_signaler})
            </span>
            <button
              type="button"
              onClick={() => setFilterScope('tous')}
              className="inline-flex items-center gap-1 min-h-[44px] px-2 font-bold hover:underline cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
              Retirer
            </button>
          </div>
        )}

        <div className="overflow-x-auto no-scrollbar">
          <UnderlineTabs
            value={filterScope === 'a_signaler' ? 'tous' : filterScope}
            onChange={(next) => setFilterScope(next)}
            className="border-b-0 border-t border-[#DFE0E1]/70 pt-1 min-w-max"
            tabs={[
              { id: 'tous', label: `Tous (${scopeCounts.tous})` },
              { id: 'actifs', label: `Actifs (${scopeCounts.actifs})` },
              { id: 'impayes', label: `Soldes dus (${scopeCounts.impayes})` },
              { id: 'a_venir', label: `À venir (${scopeCounts.a_venir})` },
              { id: 'archives', label: `Archivés (${scopeCounts.archives})` },
            ]}
          />
        </div>
      </div>

      {/* Single results count & quick reset */}
      {hasAnyActiveFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#525B76]">
          <span className="tabular-nums">
            <strong className="text-[#202A55]">{filteredStudents.length}</strong> élève{filteredStudents.length > 1 ? 's' : ''} trouvé{filteredStudents.length > 1 ? 's' : ''} sur {students.length}
          </span>
          <button
            type="button"
            onClick={resetAllFilters}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-2 font-semibold text-[#063199] hover:text-[#202A55] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Réinitialiser les filtres
          </button>
        </div>
      )}

      {/* List (Mobile cards / Desktop full table when no dossier open, Master-Detail when selected) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div
          className={`${selectedStudent ? 'lg:col-span-5 hidden lg:block' : 'lg:col-span-12 block'} cs-panel overflow-hidden`}
        >
          {filteredStudents.length === 0 ? (
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title={
                students.length === 0
                  ? 'Aucun élève inscrit pour le moment'
                  : 'Aucun élève ne correspond aux filtres'
              }
              description={
                students.length === 0
                  ? 'Ajoutez votre premier élève pour commencer le suivi.'
                  : 'Modifiez votre recherche ou réinitialisez les filtres actifs.'
              }
              action={
                students.length === 0 ? (
                  <button
                    type="button"
                    onClick={openCreateForm}
                    className="cs-btn-cta min-h-[44px] px-4 text-xs"
                  >
                    <Plus className="w-4 h-4" />
                    Inscrire le premier élève
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="cs-btn-secondary min-h-[44px] px-4 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Réinitialiser les filtres
                  </button>
                )
              }
            />
          ) : (
            <>
              {/* Desktop Table View (shown only on lg+ when no dossier is open) */}
              {!selectedStudent && (
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#DFE0E1] bg-[#F5F6F9]/75 text-[11px] font-bold uppercase tracking-wide text-[#525B76]">
                        <th className="py-3 px-4">Élève</th>
                        <th className="py-3 px-4">Niveau · Groupe</th>
                        <th className="py-3 px-4">Statut</th>
                        <th className="py-3 px-4">Situation financière</th>
                        <th className="py-3 px-4 text-right">Reste à payer</th>
                        <th className="py-3 px-4">Début</th>
                        <th className="py-3 px-4 text-right">Fiche</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFE0E1]/70">
                      {filteredStudents.map((s) => {
                        const grp = groupById.get(s.groupId);
                        const fin = financialOverviewByStudentId.get(s.id);
                        return (
                          <tr
                            key={s.id}
                            onClick={() => setSelectedStudentId(s.id)}
                            className="hover:bg-[#F5F6F9]/70 transition cursor-pointer"
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#202A55] inline-flex items-center justify-center text-xs font-extrabold shrink-0">
                                  {getInitials(s.firstName, s.lastName)}
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold text-[#202A55] truncate">
                                    {s.lastName.toUpperCase()} {s.firstName}
                                  </p>
                                  <p className="text-[11px] font-mono text-[#525B76]">
                                    {s.matricule}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#202A55] whitespace-nowrap">
                              <span className="font-semibold">{s.level}</span>
                              <span className="text-[#525B76]"> · {grp ? grp.code : '—'}</span>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                                  s.status === 'actif'
                                    ? 'bg-[#EEF9EF] text-[#0C7A17]'
                                    : s.status === 'archive' || s.status === 'parti'
                                      ? 'bg-[#F5F6F9] text-[#525B76]'
                                      : s.status === 'suspendu'
                                        ? 'bg-[#FDECEC] text-[#A8201A]'
                                        : 'bg-[#F0F4FD] text-[#063199]'
                                }`}
                              >
                                {STATUS_LABELS[s.status]}
                              </span>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${getFinancialBadgeToneClass(
                                  fin?.badge || 'a_jour',
                                  fin?.hasOverdue
                                )}`}
                              >
                                {fin?.badge === 'echeance_proche' && fin.daysToNextDue !== null
                                  ? `Échéance proche · J-${fin.daysToNextDue}`
                                  : fin?.badgeLabel || 'À jour'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right tabular-nums whitespace-nowrap">
                              {fin && fin.totalBalanceDue > 0 ? (
                                <span className="font-bold text-[#B84A00]">
                                  {formatFCFA(fin.totalBalanceDue)}
                                </span>
                              ) : (
                                <span className="text-xs text-[#0C7516] font-semibold">0 FCFA</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs text-[#525B76] tabular-nums whitespace-nowrap">
                              {formatDateFr(s.courseStartDate)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#063199]">
                                Voir la fiche
                                <ChevronRight className="w-4 h-4" />
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Compact Cards View (Mobile/Tablet always, and Desktop left rail when dossier open) */}
              <div className={`${!selectedStudent ? 'lg:hidden' : 'block'} divide-y divide-[#DFE0E1]/70`}>
                {filteredStudents.map((s) => {
                  const grp = groupById.get(s.groupId);
                  const fin = financialOverviewByStudentId.get(s.id);
                  const isSelected = selectedStudent?.id === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedStudentId(s.id)}
                      className={`w-full min-h-[68px] text-left px-4 py-3.5 transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#F0F4FD] ring-1 ring-inset ring-[#202A55]/20'
                          : 'hover:bg-[#F5F6F9]/70'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0 mt-0.5 transition ${
                            isSelected
                              ? 'bg-[#202A55] text-white'
                              : 'bg-[#F0F4FD] text-[#202A55]'
                          }`}
                        >
                          {getInitials(s.firstName, s.lastName)}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-[#202A55] leading-snug truncate">
                                {s.lastName.toUpperCase()} {s.firstName}
                              </p>
                              <p className="text-xs text-[#525B76] tabular-nums mt-0.5 truncate">
                                <span className="font-semibold text-[#202A55]">
                                  {s.level}
                                </span>
                                {' · '}
                                {grp ? grp.code : 'Sans groupe'}
                                {' · '}
                                <span className={STATUS_TEXT_TONE[s.status]}>
                                  {STATUS_LABELS[s.status]}
                                </span>
                              </p>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#525B76]/70 shrink-0 mt-1" />
                          </div>

                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
                            <span
                              className={`text-[11px] font-bold ${getFinancialTextToneClass(
                                fin?.badge || 'a_jour',
                                fin?.hasOverdue
                              )}`}
                            >
                              {fin?.badge === 'echeance_proche' && fin.daysToNextDue !== null
                                ? `Échéance proche · J-${fin.daysToNextDue}`
                                : fin?.badgeLabel || 'À jour'}
                            </span>
                            {fin && fin.totalBalanceDue > 0 ? (
                              <span className="font-extrabold text-[#B84A00] tabular-nums">
                                {formatFCFA(fin.totalBalanceDue)}
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#525B76] tabular-nums">
                                {s.matricule}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Detailed Student Dossier */}
        <div
          className={`${selectedStudent ? 'lg:col-span-7 block' : 'hidden'} lg:sticky lg:top-20`}
        >
          {selectedStudent && (() => {
            const selFin = financialOverviewByStudentId.get(selectedStudent.id);
            const selTel = buildTelUrl(selectedStudent.guardianPhone);
            const selWa = buildWhatsAppUrl(
              selectedStudent.guardianPhone,
              `Bonjour ${selectedStudent.guardianName}, message de ${centerSettings?.centerName || 'CAP SAVOIR'} au sujet de ${selectedStudent.firstName} ${selectedStudent.lastName}.`
            );
            return (
            <div className="cs-panel p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedStudentId(null)}
                  className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Retour ({filteredStudents.length})
                </button>
                <div className="flex items-center gap-1.5">
                  {selWa && (
                    <a
                      href={selWa}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg bg-[#EEF9EF] border border-[#129D20]/30 text-xs font-semibold text-[#0C7A17] hover:bg-[#DCF3DF]"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span className="hidden sm:inline">Contacter</span>
                    </a>
                  )}
                  {!selWa && selTel && (
                    <a
                      href={selTel}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg bg-white border border-[#DFE0E1] text-xs font-semibold text-[#202A55]"
                    >
                      <Phone className="w-4 h-4" />
                      <span className="hidden sm:inline">Appeler</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditForm(selectedStudent)}
                    className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                  >
                    <Edit3 className="w-4 h-4" />
                    Modifier
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-[#202A55] text-white flex items-center justify-center text-sm font-extrabold shrink-0 shadow-xs">
                  {getInitials(selectedStudent.firstName, selectedStudent.lastName)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-mono font-semibold text-[#525B76]">
                    {selectedStudent.matricule}
                  </p>
                  <h2 className="text-lg font-extrabold text-[#202A55] break-words">
                    {selectedStudent.lastName.toUpperCase()} {selectedStudent.firstName}
                  </h2>
                  <p className="text-xs text-[#525B76] mt-0.5">
                    {selectedStudent.level} · {groupById.get(selectedStudent.groupId)?.code || '—'} ·{' '}
                    <span className={`font-semibold ${STATUS_TEXT_TONE[selectedStudent.status]}`}>
                      {STATUS_LABELS[selectedStudent.status]}
                    </span>
                  </p>
                </div>
              </div>

              {/* Financial snapshot strip right in dossier header */}
              <div
                className={`rounded-xl border px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 ${
                  selFin?.hasOverdue
                    ? 'bg-[#FDECEC]/65 border-[#E74C3C]/30'
                    : selFin?.badge === 'echeance_proche' || selFin?.badge === 'partielle'
                      ? 'bg-[#FFF3E6]/80 border-[#F47214]/35'
                      : selFin?.badge === 'a_regler'
                        ? 'bg-[#F0F4FD]/80 border-[#202A55]/20'
                        : 'bg-[#EEF9EF]/75 border-[#129D20]/25'
                }`}
              >
                <div className="min-w-0">
                  <p
                    className={`text-[11px] font-bold ${getFinancialTextToneClass(
                      selFin?.badge || 'a_jour',
                      selFin?.hasOverdue
                    )}`}
                  >
                    {selFin?.badge === 'echeance_proche' && selFin.daysToNextDue !== null
                      ? `Échéance proche · dans ${selFin.daysToNextDue} j`
                      : selFin?.badgeLabel || 'À jour'}
                  </p>
                  <p
                    className={`text-lg font-extrabold tabular-nums break-words ${
                      selFin && selFin.totalBalanceDue > 0 ? 'text-[#202A55]' : 'text-[#0C7516]'
                    }`}
                  >
                    {selFin && selFin.totalBalanceDue > 0
                      ? `${formatFCFA(selFin.totalBalanceDue)} · Reste à payer`
                      : 'À jour (0 FCFA dû)'}
                  </p>
                  {selFin && selFin.overdueAmount > 0 && selFin.dueNotOverdueAmount > 0 && (
                    <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                      dont <strong className="text-[#A8201A]">{formatFCFA(selFin.overdueAmount)}</strong> en retard ·{' '}
                      <strong className="text-[#063199]">{formatFCFA(selFin.dueNotOverdueAmount)}</strong> à régler
                    </p>
                  )}
                </div>
                {selFin && selFin.totalBalanceDue > 0 && onOpenPaymentForStudent && (
                  <button
                    type="button"
                    onClick={() => onOpenPaymentForStudent(selectedStudent.id)}
                    className="cs-btn-primary min-h-[44px] px-4 text-xs shrink-0"
                  >
                    <Wallet className="w-4 h-4" />
                    Encaisser
                  </button>
                )}
              </div>

              {/* Dossier Tabs */}
              <div className="overflow-x-auto no-scrollbar">
                <UnderlineTabs
                  value={dossierTab}
                  onChange={setDossierTab}
                  tabs={[
                    { id: 'infos', label: 'Infos' },
                    { id: 'finances', label: 'Paiements' },
                    { id: 'presences', label: 'Présences' },
                    { id: 'chronologie', label: 'Historique' },
                  ]}
                />
              </div>

              {dossierTab === 'infos' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <span className="text-[11px] font-medium text-[#525B76] block">Date d’inscription</span>
                      <strong className="tabular-nums text-[#202A55]">
                        {formatDateFr(selectedStudent.enrollmentDate)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-[#525B76] block">Début réel (ancrage)</span>
                      <strong className="tabular-nums text-[#202A55]">
                        {formatDateFr(selectedStudent.courseStartDate)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-[#525B76] block">Tuteur / Parent</span>
                      <strong className="text-[#202A55]">
                        {selectedStudent.guardianName} ({selectedStudent.guardianRelation || 'Parent'})
                      </strong>
                    </div>
                    <div>
                      <span className="text-[11px] font-medium text-[#525B76] block">Téléphone tuteur</span>
                      <div className="space-y-1.5 mt-0.5">
                        <strong className="text-[#202A55] flex items-center gap-1 tabular-nums">
                          <Phone className="w-3.5 h-3.5" /> {selectedStudent.guardianPhone}
                        </strong>
                        <div className="flex flex-wrap items-center gap-2">
                          {buildTelUrl(selectedStudent.guardianPhone) && (
                            <a
                              href={buildTelUrl(selectedStudent.guardianPhone)!}
                              className="inline-flex items-center min-h-[44px] px-3.5 rounded-lg bg-white border border-[#202A55]/15 text-xs font-semibold text-[#202A55] hover:bg-[#F5F6F9]"
                            >
                              Appeler
                            </a>
                          )}
                          {buildWhatsAppUrl(
                            selectedStudent.guardianPhone,
                            `Bonjour ${selectedStudent.guardianName}, message de ${centerSettings?.centerName || 'CAP SAVOIR'} au sujet de ${selectedStudent.firstName} ${selectedStudent.lastName}.`
                          ) && (
                            <a
                              href={
                                buildWhatsAppUrl(
                                  selectedStudent.guardianPhone,
                                  `Bonjour ${selectedStudent.guardianName}, message de ${centerSettings?.centerName || 'CAP SAVOIR'} au sujet de ${selectedStudent.firstName} ${selectedStudent.lastName}.`
                                )!
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center min-h-[44px] px-3.5 rounded-lg bg-[#EEF9EF] border border-[#129D20]/30 text-xs font-semibold text-[#0C7A17] hover:bg-[#DCF3DF]"
                            >
                              WhatsApp
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                    {selectedStudent.neighborhood && (
                      <div className="sm:col-span-2">
                        <span className="text-[11px] font-medium text-[#525B76] block">Quartier</span>
                        <strong className="text-[#202A55] flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" /> {selectedStudent.neighborhood}
                        </strong>
                      </div>
                    )}
                    {selectedStudent.familyCode && (
                      <div className="sm:col-span-2">
                        <span className="text-[11px] font-medium text-[#525B76] block">Code famille / fratrie</span>
                        <strong className="font-mono text-[#202A55]">{selectedStudent.familyCode}</strong>
                      </div>
                    )}
                    {selectedStudent.effectiveDepartureDate && (
                      <div className="sm:col-span-2 pt-2 border-t border-[#DFE0E1] text-rose-700 font-medium">
                        Départ effectif le <strong>{formatDateFr(selectedStudent.effectiveDepartureDate)}</strong> ({selectedStudent.departureReason || 'Départ'}) — aucune échéance générée après cette date.
                      </div>
                    )}
                  </div>

                  {selectedFamilySiblings.length > 0 && (
                    <div className="pt-3 border-t border-[#DFE0E1]/70 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#202A55]">
                          Fratrie détectée ({selectedFamilySiblings.length + 1} élèves)
                        </span>
                        <span className="font-bold text-[#202A55] tabular-nums">
                          Total foyer :{' '}
                          {formatFCFA(
                            [selectedStudent, ...selectedFamilySiblings].reduce(
                              (acc, m) => acc + (standingByStudentId.get(m.id)?.totalBalanceDue || 0),
                              0
                            )
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {selectedFamilySiblings.map((sib) => {
                          const sibDue = standingByStudentId.get(sib.id)?.totalBalanceDue || 0;
                          return (
                            <button
                              key={sib.id}
                              type="button"
                              onClick={() => setSelectedStudentId(sib.id)}
                              className="min-h-[44px] rounded-lg border border-[#DFE0E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#202A55] hover:bg-[#F5F6F9] cursor-pointer"
                            >
                              {sib.firstName} {sib.lastName} ({sib.level})
                              {sibDue > 0 ? ` · ${formatFCFA(sibDue)}` : ' · À jour'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="pt-3 border-t border-[#DFE0E1]/70">
                    <p className="font-semibold text-[#202A55] mb-1.5">Historique des groupes</p>
                    <div className="divide-y divide-[#DFE0E1]/70">
                      {groupAssignments
                        .filter((a) => a.studentId === selectedStudent.id)
                        .sort((a, b) => b.startDate.localeCompare(a.startDate))
                        .map((a) => (
                          <div
                            key={a.id}
                            className="flex flex-col gap-1 py-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[#202A55]">
                                <strong>{a.groupCode}</strong> · {a.reason || 'Affectation'}
                              </span>
                              <span className="text-[#525B76] tabular-nums shrink-0">
                                {formatDateFr(a.startDate)} → {a.endDate ? formatDateFr(a.endDate) : 'En cours'}
                              </span>
                            </div>
                            {(a.levelOverride || a.capacityOverride) && (
                              <p className="text-[11px] font-semibold text-[#B84A00]">
                                Dérogation propriétaire (
                                {[a.levelOverride ? 'niveau' : null, a.capacityOverride ? 'capacité' : null]
                                  .filter(Boolean)
                                  .join(' + ')}
                                ) : {a.overrideReason || 'Motif enregistré'}
                              </p>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#DFE0E1]/70 flex flex-wrap gap-2">
                    {selectedStudent.status !== 'parti' && selectedStudent.status !== 'archive' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDepartureModalStudent(selectedStudent);
                          setDepartureDate(today);
                          setDepartureReason('');
                          setDepartureError(null);
                        }}
                        className="cs-btn min-h-[44px] border border-[#F47214]/55 bg-[#F47214]/12 px-3 text-xs font-semibold text-[#202A55] hover:bg-[#F47214]/20"
                      >
                        <LogOut className="w-3.5 h-3.5 text-[#B84A00]" />
                        Déclarer un départ effectif
                      </button>
                    )}

                    {(selectedStudent.status === 'actif' ||
                      selectedStudent.status === 'inscrit' ||
                      selectedStudent.status === 'en_pause') && (
                      <button
                        type="button"
                        onClick={() => handleTogglePause(selectedStudent)}
                        className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                      >
                        {selectedStudent.status === 'en_pause' ? (
                          <>
                            <PlayCircle className="w-3.5 h-3.5 text-[#0C7516]" /> Reprendre les cours
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5 text-[#F47214]" /> Mettre en pause
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleToggleArchive(selectedStudent)}
                      className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                    >
                      {selectedStudent.status === 'archive' ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" /> Réactiver
                        </>
                      ) : (
                        <>
                          <Archive className="w-3.5 h-3.5" /> Archiver
                        </>
                      )}
                    </button>

                    {isPrimaryOwner && (
                      confirmDeleteStudentId === selectedStudent.id ? (
                        <div className="w-full rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-2">
                          <p className="text-xs font-semibold text-rose-900">
                            Supprimer définitivement la fiche brouillon {selectedStudent.firstName} {selectedStudent.lastName} ? (Bloqué automatiquement si des factures, paiements ou historiques immuables existent.)
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={deletingStudent}
                              onClick={async () => {
                                setDeletingStudent(true);
                                setActionError(null);
                                try {
                                  await deleteTestStudentCascade(selectedStudent.id);
                                  setConfirmDeleteStudentId(null);
                                  setSelectedStudentId(null);
                                } catch (err) {
                                  setActionError(
                                    err instanceof Error ? err.message : 'Erreur lors de la suppression.'
                                  );
                                } finally {
                                  setDeletingStudent(false);
                                }
                              }}
                              className="cs-btn min-h-[44px] bg-rose-700 hover:bg-rose-800 px-3 text-xs font-semibold text-white"
                            >
                              {deletingStudent ? 'Suppression...' : 'Confirmer la suppression'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingStudent}
                              onClick={() => setConfirmDeleteStudentId(null)}
                              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setConfirmDeleteStudentId(selectedStudent.id);
                          }}
                          className="cs-btn-danger min-h-[44px] px-3 text-xs"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer (test)
                        </button>
                      )
                    )}
                  </div>
                  {actionError && (
                    <BannerAlert tone="danger" onClose={() => setActionError(null)}>
                      {actionError}
                    </BannerAlert>
                  )}
                </div>
              )}

              {dossierTab === 'finances' && (() => {
                const stStanding = standingByStudentId.get(selectedStudent.id);
                const stuInvoices = invoicesByStudentId.get(selectedStudent.id) || [];
                const upcomingCycle = computeUpcomingCycleForStudent(
                  selectedStudent,
                  stuInvoices,
                  tuitionRates,
                  rateHistory,
                  today,
                  leadDays,
                  studentDiscounts
                );
                const currentDiscount =
                  studentDiscounts.find((d) => d.studentId === selectedStudent.id) || null;
                const nextCycleBaseRate = upcomingCycle
                  ? resolveRateForDate(
                      selectedStudent.level,
                      upcomingCycle.cycleStartDate,
                      tuitionRates,
                      rateHistory
                    )
                  : null;
                const nextCycleActiveDiscount = upcomingCycle
                  ? resolveActiveDiscountForDate(
                      selectedStudent.id,
                      upcomingCycle.cycleStartDate,
                      studentDiscounts
                    )
                  : null;
                const discountHistList = studentDiscountHistory
                  .filter((h) => h.studentId === selectedStudent.id)
                  .slice()
                  .reverse();
                const studentReminders = parentReminders
                  .filter((r) => r.studentId === selectedStudent.id)
                  .sort((a, b) => b.reminderDateTimeAbidjan.localeCompare(a.reminderDateTimeAbidjan));
                const studentPromises = paymentPromises
                  .filter((p) => p.studentId === selectedStudent.id)
                  .sort((a, b) => b.promisedDate.localeCompare(a.promisedDate));
                const combinedFamilyDue = [selectedStudent, ...selectedFamilySiblings].reduce(
                  (acc, m) => acc + (standingByStudentId.get(m.id)?.totalBalanceDue || 0),
                  0
                );
                const indivWaHref =
                  (stStanding?.totalBalanceDue || 0) > 0
                    ? buildWhatsAppUrl(selectedStudent.guardianPhone, buildReminderMessage(selectedStudent))
                    : null;
                const familyWaHref =
                  selectedFamilySiblings.length > 0 && combinedFamilyDue > 0
                    ? buildWhatsAppUrl(selectedStudent.guardianPhone, buildFamilyReminderMessage(selectedStudent))
                    : null;
                return (
                  <div className="space-y-3 text-xs">
                    <div
                      className={`rounded-xl border p-3.5 space-y-2.5 ${
                        (stStanding?.totalBalanceDue || 0) > 0
                          ? 'bg-[#F47214]/10 border-[#F47214]/40'
                          : 'bg-[#0C7516]/10 border-[#0C7516]/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {(stStanding?.totalBalanceDue || 0) > 0 ? (
                            <Wallet className="w-4 h-4 text-[#B84A00]" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-[#0C7516]" />
                          )}
                          <div>
                            <span className="text-[11px] font-medium text-[#525B76] block">
                              Statut financier
                            </span>
                            <span className="font-bold text-[#202A55]">
                              {(stStanding?.totalBalanceDue || 0) > 0 ? 'Solde restant dû' : 'Paiement à jour'}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`text-base font-extrabold tabular-nums ${
                            (stStanding?.totalBalanceDue || 0) > 0 ? 'text-[#B84A00]' : 'text-[#0C7516]'
                          }`}
                        >
                          {formatFCFA(stStanding?.totalBalanceDue || 0)}
                        </span>
                      </div>
                      {((stStanding?.totalBalanceDue || 0) > 0 ||
                        (selectedFamilySiblings.length > 0 && combinedFamilyDue > 0)) && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {(stStanding?.totalBalanceDue || 0) > 0 && onOpenPaymentForStudent && (
                            <button
                              type="button"
                              onClick={() => onOpenPaymentForStudent(selectedStudent.id)}
                              className="cs-btn-cta min-h-[44px] px-3.5 text-xs"
                            >
                              <Wallet className="w-3.5 h-3.5" /> Encaisser cet élève
                            </button>
                          )}
                          {indivWaHref && (
                            <a
                              href={indivWaHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="cs-btn min-h-[44px] border border-[#0C7516]/35 bg-[#0C7516]/10 px-3 text-xs text-[#202A55] hover:bg-[#0C7516]/15"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-[#0C7516]" />
                              WhatsApp tuteur
                            </a>
                          )}
                          {(stStanding?.totalBalanceDue || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCopyReminder(selectedStudent)}
                              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {copiedReminder ? 'Rappel copié !' : 'Copier rappel'}
                            </button>
                          )}
                          {familyWaHref && (
                            <a
                              href={familyWaHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="cs-btn min-h-[44px] border border-[#0C7516]/35 bg-white px-3 text-xs text-[#202A55] hover:bg-[#0C7516]/10"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-[#0C7516]" />
                              WhatsApp fratrie
                            </a>
                          )}
                          {selectedFamilySiblings.length > 0 && combinedFamilyDue > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCopyFamilyReminder(selectedStudent)}
                              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              {copiedFamilyReminder ? 'Rappel fratrie copié !' : 'Copier fratrie'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {upcomingCycle && (
                      <div className="border-t border-[#DFE0E1]/70 pt-3 space-y-0.5">
                        <p className="font-semibold text-[#202A55]">
                          Prochain signal & création d’échéance (J-{leadDays})
                        </p>
                        <p className="text-[#525B76] tabular-nums leading-relaxed">
                          Cycle du {formatDateFr(upcomingCycle.cycleStartDate)} au{' '}
                          {formatDateFr(upcomingCycle.cycleEndDate)} · Création prévue le{' '}
                          <strong className="text-[#202A55]">{formatDateFr(upcomingCycle.triggerDate)}</strong> (dans{' '}
                          {upcomingCycle.daysUntilTrigger} j) pour fin de cycle le{' '}
                          <strong className="text-[#202A55]">{formatDateFr(upcomingCycle.dueDate)}</strong> ·{' '}
                          {formatFCFA(upcomingCycle.amountDue)}
                          {nextCycleActiveDiscount && nextCycleBaseRate && nextCycleBaseRate > upcomingCycle.amountDue && (
                            <span className="text-[#0C7516] font-semibold">
                              {' '}
                              (tarif {formatFCFA(nextCycleBaseRate)} avec remise)
                            </span>
                          )}
                        </p>
                      </div>
                    )}

                    <div className="border-t border-[#DFE0E1]/70 pt-3 space-y-1.5">
                      <p className="font-semibold text-[#202A55]">
                        Échéances créées ({stuInvoices.length}) · J-{leadDays} avant fin de cycle
                      </p>
                      <div className="divide-y divide-[#DFE0E1]/70">
                        {[...stuInvoices]
                          .sort((a, b) => b.cycleStartDate.localeCompare(a.cycleStartDate))
                          .map((inv) => {
                            const invState = getInvoiceDisplayState(inv, today, lateDays, suspensionDays);
                            const daysLeft = diffDaysIso(today, inv.cycleEndDate);
                            return (
                              <div
                                key={inv.id}
                                className={`flex flex-wrap items-start justify-between gap-2 py-2.5 px-1.5 rounded-lg ${
                                  invState.isApproaching ? 'bg-[#FFF3E6]/60' : ''
                                }`}
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-[#202A55] flex items-center gap-1.5 flex-wrap">
                                    <span>
                                      {inv.invoiceNumber} ({inv.levelAtGeneration})
                                    </span>
                                    <span className={`text-[11px] font-bold ${invState.toneClass}`}>
                                      · {invState.label}
                                      {invState.isApproaching && daysLeft >= 0 ? ` (${daysLeft} j)` : ''}
                                    </span>
                                  </p>
                                  <p className="text-[#525B76] tabular-nums mt-0.5">
                                    Cycle {formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)} · Créée le{' '}
                                    {formatDateFr(inv.generatedDate)}
                                  </p>
                                </div>
                                <div className="text-right tabular-nums shrink-0">
                                  <p className="font-bold text-[#202A55]">{formatFCFA(inv.amountDue)}</p>
                                  {invState.isPartial && (
                                    <p className="text-[11px] text-[#0C7516] font-semibold">
                                      Payé : {formatFCFA(inv.amountPaid)}
                                    </p>
                                  )}
                                  <p
                                    className={
                                      inv.remainingAmount > 0 && inv.status !== 'annulee'
                                        ? invState.isLate
                                          ? 'text-[#A8201A] font-semibold'
                                          : 'text-[#B84A00] font-semibold'
                                        : 'text-[#0C7516]'
                                    }
                                  >
                                    Reste : {formatFCFA(inv.remainingAmount)}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    </div>

                    <div className="border-t border-[#DFE0E1]/70 pt-3 space-y-1.5">
                      <p className="font-semibold text-[#202A55]">
                        Paiements enregistrés ({payments.filter((p) => p.studentId === selectedStudent.id).length})
                      </p>
                      <div className="divide-y divide-[#DFE0E1]/70">
                        {payments
                          .filter((p) => p.studentId === selectedStudent.id)
                          .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))
                          .map((p) => (
                            <div key={p.id} className="flex items-center justify-between gap-2 py-2.5 px-1">
                              <div className="min-w-0">
                                <p className="font-mono font-semibold text-[#202A55]">{p.receiptNumber}</p>
                                <p className="text-[#525B76]">
                                  {formatDateFr(p.paymentDate)} ·{' '}
                                  {p.paymentType === 'complementaire' ? 'Complément' : 'Initial'}
                                  {p.pendingServer ? ' · En attente serveur' : ''}
                                </p>
                              </div>
                              <span className="font-bold text-[#0C7516] tabular-nums shrink-0">
                                {formatFCFA(p.amountCashReceived)}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* Promesses de paiement */}
                    <div className="pt-2 border-t border-[#202A55]/10 space-y-2">
                      <p className="font-semibold text-[#202A55]">
                        Promesses de paiement ({studentPromises.length})
                      </p>
                      <form onSubmit={handleSaveStudentPromise} className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          required
                          min={1}
                          value={promAmount || ''}
                          onChange={(e) => setPromAmount(Number(e.target.value))}
                          placeholder={
                            (stStanding?.totalBalanceDue || 0) > 0
                              ? `Montant (dû ${stStanding?.totalBalanceDue})`
                              : 'Montant (FCFA)'
                          }
                          className="cs-input min-h-[44px] px-2.5 text-xs tabular-nums"
                        />
                        <input
                          type="date"
                          required
                          value={promDate}
                          onChange={(e) => setPromDate(e.target.value)}
                          className="cs-input min-h-[44px] px-2.5 text-xs"
                        />
                        <input
                          value={promNote}
                          onChange={(e) => setPromNote(e.target.value)}
                          placeholder="Note facultative (ex. Règlement prévu fin de semaine)"
                          className="cs-input col-span-2 min-h-[44px] px-3 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={promSaving || promAmount < 1}
                          className="cs-btn-primary col-span-2 min-h-[44px] px-3"
                        >
                          {promSaving ? 'Enregistrement...' : 'Enregistrer la promesse'}
                        </button>
                      </form>
                      {promFeedback && (
                        <p
                          className={`text-[11px] font-semibold ${
                            /impossible|erreur/i.test(promFeedback) ? 'text-rose-700' : 'text-[#0C7516]'
                          }`}
                        >
                          {promFeedback}
                        </p>
                      )}
                      {studentPromises.length > 0 && (
                        <div className="divide-y divide-[#DFE0E1]/70">
                          {studentPromises.map((pr) => {
                            const effStatus = getEffectivePromiseStatus(pr, today);
                            const histList = paymentPromiseHistory.filter((h) => h.promiseId === pr.id);
                            const isEditingThis = editingPromiseId === pr.id;
                            const isHistOpen = openPromHistoryId === pr.id;
                            return (
                              <div key={pr.id} className="py-3 space-y-2">
                                <div className="flex flex-col gap-2">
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
                                  <div className="flex flex-wrap gap-1.5">
                                    {(effStatus === 'a_venir' || effStatus === 'echue') && (
                                      <>
                                        <button
                                          type="button"
                                          disabled={promSaving}
                                          onClick={() => handleUpdateStudentPromiseStatus(pr.id, 'respectee')}
                                          className="cs-btn-secondary min-h-[44px] px-3 text-xs text-[#0C7516]"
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
                                          className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                                        >
                                          Reporter
                                        </button>
                                        <button
                                          type="button"
                                          disabled={promSaving}
                                          onClick={() => handleUpdateStudentPromiseStatus(pr.id, 'annulee')}
                                          className="cs-btn-secondary min-h-[44px] px-3 text-xs text-rose-700"
                                        >
                                          Annuler
                                        </button>
                                      </>
                                    )}
                                    {histList.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setOpenPromHistoryId(isHistOpen ? null : pr.id)}
                                        className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                                      >
                                        Historique ({histList.length})
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {isEditingThis && (
                                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#DFE0E1]/70">
                                    <input
                                      type="number"
                                      min={1}
                                      value={editPromAmount || ''}
                                      onChange={(e) => setEditPromAmount(Number(e.target.value))}
                                      className="cs-input min-h-[44px] px-3 text-xs tabular-nums"
                                    />
                                    <input
                                      type="date"
                                      value={editPromDate}
                                      onChange={(e) => setEditPromDate(e.target.value)}
                                      className="cs-input min-h-[44px] px-3 text-xs"
                                    />
                                    <input
                                      value={editPromNote}
                                      onChange={(e) => setEditPromNote(e.target.value)}
                                      placeholder="Note"
                                      className="cs-input col-span-2 min-h-[44px] px-3 text-xs"
                                    />
                                    <button
                                      type="button"
                                      disabled={promSaving || editPromAmount < 1 || !editPromDate}
                                      onClick={() => handleSaveStudentRescheduledPromise(pr.id)}
                                      className="cs-btn-primary col-span-2 min-h-[44px] px-3 text-xs"
                                    >
                                      Valider le report
                                    </button>
                                  </div>
                                )}
                                {isHistOpen && histList.length > 0 && (
                                  <div className="pt-2 border-t border-[#DFE0E1]/70 space-y-1 text-[11px] text-[#525B76]">
                                    {histList.map((h) => (
                                      <div key={h.id}>
                                        <strong className="text-[#202A55]">{h.action}</strong> ·{' '}
                                        {PAYMENT_PROMISE_STATUS_LABELS[h.newStatus]} ·{' '}
                                        {formatFCFA(h.newAmount)} le {formatDateFr(h.newDate)}
                                        {h.note ? ` (${h.note})` : ''}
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

                    {/* Remise individuelle (futures échéances uniquement) */}
                    <div className="pt-2 border-t border-[#202A55]/10 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-[#202A55] inline-flex items-center gap-1.5">
                          <Percent className="w-3.5 h-3.5 text-[#0C7516]" />
                          Remise individuelle
                        </p>
                        {currentDiscount && (
                          <span
                            className={`text-[11px] font-bold ${
                              currentDiscount.isActive ? 'text-[#0C7516]' : 'text-[#525B76]/70'
                            }`}
                          >
                            {currentDiscount.isActive
                              ? `Active (${
                                  currentDiscount.discountType === 'pourcentage'
                                    ? `${currentDiscount.value}%`
                                    : formatFCFA(currentDiscount.value)
                                } dès ${formatDateFr(currentDiscount.effectiveFromDate)})`
                              : 'Désactivée'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#525B76] bg-[#F0F4FD] rounded-lg px-2.5 py-1.5">
                        S’applique uniquement aux futures échéances non encore générées (aucune modification rétroactive des factures existantes).
                      </p>

                      {isOwner ? (
                        <form
                          onSubmit={(e) => handleSaveStudentDiscountForm(e, true)}
                          className="grid grid-cols-2 gap-2"
                        >
                          <select
                            value={discType}
                            onChange={(e) => setDiscType(e.target.value as DiscountType)}
                            className="cs-input min-h-[44px] px-3 text-xs"
                          >
                            <option value="pourcentage">Pourcentage (%)</option>
                            <option value="montant_fixe">Montant fixe (FCFA)</option>
                          </select>
                          <input
                            type="number"
                            required
                            min={discType === 'pourcentage' ? 1 : 100}
                            max={discType === 'pourcentage' ? 95 : 500000}
                            value={discValue || ''}
                            onChange={(e) => setDiscValue(Number(e.target.value))}
                            placeholder={discType === 'pourcentage' ? 'Ex. 20 (%)' : 'Ex. 2000 FCFA'}
                            className="cs-input min-h-[44px] px-3 text-xs tabular-nums"
                          />
                          <div className="col-span-2">
                            <label className="block text-[11px] font-medium text-[#525B76] mb-1">
                              Applicable aux cycles démarrant à partir du
                            </label>
                            <input
                              type="date"
                              required
                              value={discEffectiveDate}
                              onChange={(e) => setDiscEffectiveDate(e.target.value)}
                              className="cs-input w-full min-h-[44px] px-3 text-xs"
                            />
                          </div>
                          <input
                            required
                            value={discReason}
                            onChange={(e) => setDiscReason(e.target.value)}
                            placeholder="Motif obligatoire (ex. Bourse sociale / Fratrie 3e enfant)"
                            className="cs-input col-span-2 min-h-[44px] px-3 text-xs"
                          />
                          <div className="col-span-2 flex flex-wrap gap-2">
                            <button
                              type="submit"
                              disabled={discSaving || discReason.trim().length < 3}
                              className="cs-btn-primary flex-1 min-h-[44px] px-3 text-xs"
                            >
                              {discSaving
                                ? 'Enregistrement...'
                                : currentDiscount?.isActive
                                  ? 'Mettre à jour la remise'
                                  : 'Activer la remise'}
                            </button>
                            {currentDiscount?.isActive && (
                              <button
                                type="button"
                                disabled={discSaving || discReason.trim().length < 3}
                                onClick={(e) => handleSaveStudentDiscountForm(e, false)}
                                className="cs-btn-secondary min-h-[44px] px-3 text-xs text-rose-700"
                              >
                                Désactiver
                              </button>
                            )}
                          </div>
                          {discReason.trim().length < 3 && (
                            <p className="col-span-2 text-[11px] text-[#525B76]">
                              Saisissez un motif d’au moins 3 caractères pour activer, modifier ou désactiver la remise.
                            </p>
                          )}
                        </form>
                      ) : (
                        <p className="text-[11px] text-[#525B76]">
                          Seul le propriétaire peut créer ou modifier une remise individuelle.
                        </p>
                      )}

                      {discFeedback && (
                        <p
                          className={`text-[11px] font-semibold ${
                            /erreur|invalide|dépasser|propriétaire/i.test(discFeedback)
                              ? 'text-rose-700'
                              : 'text-[#0C7516]'
                          }`}
                        >
                          {discFeedback}
                        </p>
                      )}

                      {discountHistList.length > 0 && (
                        <div className="divide-y divide-[#DFE0E1]/70 pt-1">
                          {discountHistList.map((h) => (
                            <div key={h.id} className="py-2 text-[11px] text-[#525B76]">
                              <span className="font-semibold text-[#202A55]">{h.action}</span> ·{' '}
                              {h.discountType === 'pourcentage'
                                ? `${h.newValue}%`
                                : formatFCFA(h.newValue)}{' '}
                              (dès {formatDateFr(h.effectiveFromDate)}) · {h.reason}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Journal des relances parents */}
                    <div className="pt-2 border-t border-[#202A55]/10 space-y-2">
                      <p className="font-semibold text-[#202A55]">
                        Journal des relances parents ({studentReminders.length})
                      </p>
                      <form onSubmit={handleSaveStudentReminder} className="grid grid-cols-2 gap-2">
                        <select
                          value={remChannel}
                          onChange={(e) => setRemChannel(e.target.value as ReminderChannel)}
                          className="cs-input min-h-[44px] px-2.5 text-xs"
                        >
                          <option value="whatsapp">WhatsApp</option>
                          <option value="appel">Appel</option>
                          <option value="sms">SMS</option>
                          <option value="en_personne">En personne</option>
                        </select>
                        <select
                          value={remKind}
                          onChange={(e) => setRemKind(e.target.value as ReminderKind)}
                          className="cs-input min-h-[44px] px-2.5 text-xs"
                        >
                          <option value="pre_echeance">Pré-alerte J-{leadDays}</option>
                          <option value="retard">Retard</option>
                          <option value="suspension">Suspension</option>
                          <option value="fratrie">Fratrie</option>
                          <option value="autre">Autre</option>
                        </select>
                        <input
                          required
                          value={remSummary}
                          onChange={(e) => setRemSummary(e.target.value)}
                          placeholder="Résumé court (ex. Promesse paiement samedi)"
                          className="cs-input col-span-2 min-h-[44px] px-3 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={remSaving}
                          className="cs-btn-primary col-span-2 min-h-[44px] px-3"
                        >
                          {remSaving ? 'Enregistrement...' : 'Journaliser la relance'}
                        </button>
                      </form>
                      {remFeedback && <p className="text-[11px] font-semibold text-[#0C7516]">{remFeedback}</p>}
                      {studentReminders.length > 0 && (
                        <div className="divide-y divide-[#DFE0E1]/70">
                          {studentReminders.map((r) => (
                            <div key={r.id} className="py-2.5">
                              <div className="flex flex-wrap justify-between gap-2 font-semibold text-[#202A55]">
                                <span className="capitalize">
                                  {r.channel} · {r.kind.replace('_', ' ')}
                                </span>
                                <span className="tabular-nums text-[#525B76]">{formatDateFr(r.reminderDate)}</span>
                              </div>
                              <p className="text-[#525B76] mt-0.5">{r.summary}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {dossierTab === 'presences' && (
                <div className="divide-y divide-[#DFE0E1]/70 text-xs">
                  {attendances
                    .filter((a) => a.studentId === selectedStudent.id)
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((a) => {
                      const stMeta = ATTENDANCE_STATUS_LABELS[a.status] || {
                        label: a.status,
                        cls: 'text-[#202A55]',
                      };
                      return (
                        <div
                          key={a.id}
                          className="flex items-center justify-between py-2.5"
                        >
                          <span className="flex items-center gap-1.5 tabular-nums text-[#202A55]">
                            <Calendar className="w-3.5 h-3.5 text-[#525B76]" />
                            {formatDateFr(a.date)}
                          </span>
                          <span className={`font-bold ${stMeta.cls}`}>{stMeta.label}</span>
                        </div>
                      );
                    })}
                  {attendances.filter((a) => a.studentId === selectedStudent.id).length === 0 && (
                    <EmptyState
                      icon={<Calendar className="w-5 h-5" />}
                      title="Aucun pointage enregistré"
                      description="Les présences et absences apparaîtront ici dès la première séance."
                    />
                  )}
                </div>
              )}

              {dossierTab === 'chronologie' && (() => {
                const allEvents = buildStudentTimeline({
                  student: selectedStudent,
                  today,
                  groups,
                  groupAssignments,
                  attendances,
                  invoices,
                  payments,
                  refunds,
                  parentReminders,
                  paymentPromises,
                  paymentPromiseHistory,
                  studentDiscountHistory,
                });
                const filteredEvents =
                  timelineFilter === 'tous'
                    ? allEvents
                    : allEvents.filter((ev) => ev.category === timelineFilter);
                const categoryToneBorder: Record<string, string> = {
                  navy: 'border-l-[#202A55]',
                  teal: 'border-l-[#0C7516]',
                  orange: 'border-l-[#F47214]',
                  danger: 'border-l-rose-600',
                  neutral: 'border-l-slate-300',
                };
                return (
                  <div className="space-y-3 text-xs">
                    <div className="overflow-x-auto no-scrollbar pb-1">
                      <SegmentedTabs
                        value={timelineFilter}
                        onChange={setTimelineFilter}
                        tabs={[
                          { id: 'tous', label: `Tout (${allEvents.length})` },
                          { id: 'finances', label: 'Finances' },
                          { id: 'presences', label: 'Présences' },
                          { id: 'suivi', label: 'Suivi' },
                          { id: 'academique', label: 'Scolaire' },
                        ]}
                      />
                    </div>
                    {filteredEvents.length === 0 ? (
                      <EmptyState
                        icon={<Clock className="w-5 h-5" />}
                        title="Aucun événement sur ce filtre"
                        description="L’historique complet (inscription, échéances, paiements, présences et relances) apparaît ici."
                      />
                    ) : (
                      <div className="space-y-2">
                        {filteredEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className={`rounded-xl border border-[#DFE0E1]/85 border-l-4 ${
                              categoryToneBorder[ev.tone] || 'border-l-slate-300'
                            } bg-white px-3 py-2.5 flex items-start justify-between gap-3`}
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[#202A55]">{ev.title}</p>
                              <p className="text-[#525B76] mt-0.5 leading-snug">{ev.subtitle}</p>
                              <p className="text-[11px] text-[#525B76]/75 mt-1 tabular-nums">
                                {formatDateFr(ev.date)}
                              </p>
                            </div>
                            {ev.amountLabel && (
                              <span
                                className={`font-bold tabular-nums shrink-0 ${
                                  ev.tone === 'teal'
                                    ? 'text-[#0C7516]'
                                    : ev.tone === 'danger'
                                      ? 'text-rose-700'
                                      : 'text-[#202A55]'
                                }`}
                              >
                                {ev.amountLabel}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            );
          })()}
        </div>
      </div>

      {/* Create / Edit Student Modal */}
      <ModalShell
        open={showForm}
        onClose={() => setShowForm(false)}
        title={
          editingStudent
            ? `Modifier ${editingStudent.firstName} ${editingStudent.lastName}`
            : 'Nouvelle inscription élève'
        }
        size="2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="student-form"
              disabled={saving}
              className="cs-btn-cta min-h-[44px] px-5 text-xs"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </>
        }
      >
        <form id="student-form" onSubmit={handleSaveStudent} className="space-y-5">
          {/* 1. Identité de l’élève */}
          <fieldset className="space-y-3">
            <legend className="text-[11px] font-bold uppercase tracking-wider text-[#525B76]">
              1. Identité de l’élève
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">Prénom *</label>
                <input
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Ex. Aya"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">Nom *</label>
                <input
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Ex. Kouamé"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">Niveau *</label>
                <select
                  value={level}
                  onChange={(e) => {
                    const nextLevel = e.target.value as AcademicLevel;
                    setLevel(nextLevel);
                    const curGrp = groups.find((g) => g.id === groupId && !g.isArchived);
                    if (!curGrp || !curGrp.levels.includes(nextLevel)) {
                      const firstCompat = groups.find(
                        (g) => !g.isArchived && g.levels.includes(nextLevel)
                      );
                      setGroupId(firstCompat?.id || '');
                    }
                  }}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                >
                  {ACADEMIC_LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">Statut</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as StudentStatus)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                >
                  <option value="preinscrit">Préinscrit</option>
                  <option value="inscrit">Inscrit</option>
                  <option value="actif">Actif</option>
                  <option value="en_pause">En pause</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Quartier
                </label>
                <input
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  placeholder="Ex. Cocody Angré"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Téléphone élève
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Optionnel"
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>
            </div>
          </fieldset>

          {/* 2. Affectation & calendrier */}
          <fieldset className="pt-4 border-t border-[#DFE0E1]/80 space-y-3">
            <legend className="text-[11px] font-bold uppercase tracking-wider text-[#525B76]">
              2. Affectation & calendrier
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#202A55] mb-1">Groupe *</label>
                <select
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    setAllowLevelOverride(false);
                    setAllowCapacityOverride(false);
                    setOverrideReason('');
                  }}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                >
                  <option value="">Sélectionner un groupe...</option>
                  {groups
                    .filter((g) => !g.isArchived)
                    .map((g) => {
                      const compatible = g.levels.includes(level);
                      const occ = activeCountByGroup.get(g.id) || 0;
                      const cap = getEffectiveGroupCapacity(g);
                      const full =
                        selectedWillOccupySeat &&
                        !(
                          editingStudent &&
                          editingStudent.groupId === g.id &&
                          studentOccupiesGroupSeat(editingStudent.status)
                        ) &&
                        occ >= cap;
                      const disabledForStaff = !isOwner && (!compatible || full);
                      return (
                        <option key={g.id} value={g.id} disabled={disabledForStaff}>
                          {g.code} — {g.name} ({occ}/{cap})
                          {!compatible ? ' · Hors niveau' : ''}
                          {full ? ' · Complet' : ''}
                        </option>
                      );
                    })}
                </select>
                <p className="mt-1 text-[11px] text-[#525B76] leading-snug tabular-nums">
                  {selectedFormGroup
                    ? `${selectedFormGroup.startTime.replace(':', 'h')}–${selectedFormGroup.endTime.replace(':', 'h')}${
                        selectedFormGroup.room ? ` · ${selectedFormGroup.room}` : ''
                      } · Niveaux : ${selectedFormGroup.levels.join(', ')}`
                    : 'Capacité max. 20 par défaut · filtré selon le niveau choisi.'}
                </p>
              </div>

              {(selectedLevelIncompatible || selectedCapacityReached) && (
                <div className="sm:col-span-2 rounded-xl border border-[#F47214]/55 bg-[#F47214]/12 p-3.5 space-y-2.5 text-xs">
                  <p className="font-bold text-[#202A55]">
                    Contrôle de placement déclenché :
                    {selectedLevelIncompatible ? ` le niveau ${level} ne correspond pas au groupe ${selectedFormGroup?.code}.` : ''}
                    {selectedCapacityReached
                      ? ` capacité maximale atteinte (${selectedGroupCount}/${selectedGroupCapacity}).`
                      : ''}
                  </p>
                  {!isOwner ? (
                    <p className="text-rose-700 font-semibold">
                      Action bloquée : le 21e élève ou un changement hors niveau nécessite une dérogation motivée réservée au propriétaire du centre.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {selectedLevelIncompatible && (
                        <label className="flex items-center gap-2 font-semibold text-[#202A55] cursor-pointer min-h-[44px]">
                          <input
                            type="checkbox"
                            checked={allowLevelOverride}
                            onChange={(e) => setAllowLevelOverride(e.target.checked)}
                            className="w-4 h-4 accent-[#202A55]"
                          />
                          Dérogation niveau (propriétaire) — autoriser {level} dans {selectedFormGroup?.code}
                        </label>
                      )}
                      {selectedCapacityReached && (
                        <label className="flex items-center gap-2 font-semibold text-[#202A55] cursor-pointer min-h-[44px]">
                          <input
                            type="checkbox"
                            checked={allowCapacityOverride}
                            onChange={(e) => setAllowCapacityOverride(e.target.checked)}
                            className="w-4 h-4 accent-[#202A55]"
                          />
                          Dérogation capacité (propriétaire) — autoriser au-delà de {selectedGroupCapacity} élèves
                        </label>
                      )}
                      {(allowLevelOverride || allowCapacityOverride) && (
                        <div>
                          <label className="block font-semibold text-[#202A55] mb-1">
                            Motif obligatoire de la dérogation (journalisé) *
                          </label>
                          <input
                            required
                            minLength={3}
                            maxLength={240}
                            value={overrideReason}
                            onChange={(e) => setOverrideReason(e.target.value)}
                            placeholder="Ex. Rattrapage ponctuel autorisé par la direction"
                            className="cs-input w-full min-h-[44px] bg-white px-3 text-xs text-[#202A55]"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Date de début des cours *
                </label>
                <input
                  type="date"
                  required
                  value={courseStartDate}
                  onChange={(e) => setCourseStartDate(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
                <p className="mt-1 text-[11px] text-[#525B76]">
                  Sert d’ancrage au cycle de facturation.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Date d’inscription
                </label>
                <input
                  type="date"
                  required
                  value={enrollmentDate}
                  onChange={(e) => setEnrollmentDate(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>

              {editingStudent && groupId !== editingStudent.groupId && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#202A55] mb-1">
                    Motif du changement de groupe
                  </label>
                  <input
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                    placeholder="Ex. Adaptation d’horaire ou progression"
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
              )}
            </div>
          </fieldset>

          {/* 3. Tuteur / Parent */}
          <fieldset className="pt-4 border-t border-[#DFE0E1]/80 space-y-3">
            <legend className="text-[11px] font-bold uppercase tracking-wider text-[#525B76]">
              3. Tuteur / Parent
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Nom du tuteur *
                </label>
                <input
                  required
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  placeholder="Ex. Mme Kouamé"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Téléphone tuteur *
                </label>
                <input
                  required
                  type="tel"
                  value={guardianPhone}
                  onChange={(e) => setGuardianPhone(e.target.value)}
                  placeholder="Ex. 07 00 00 00 00"
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Lien de parenté
                </label>
                <input
                  value={guardianRelation}
                  onChange={(e) => setGuardianRelation(e.target.value)}
                  placeholder="Parent, Oncle, Tante..."
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#202A55] mb-1">
                  Code famille / fratrie
                </label>
                <input
                  value={familyCode}
                  onChange={(e) => setFamilyCode(e.target.value.toUpperCase())}
                  placeholder="Ex. FAM-KOUAME"
                  className="cs-input w-full min-h-[44px] px-3 text-sm uppercase font-mono"
                />
                <p className="mt-1 text-[11px] text-[#525B76]">
                  Optionnel · détection auto aussi par téléphone tuteur.
                </p>
              </div>
            </div>
          </fieldset>

          {/* 4. Notes */}
          <fieldset className="pt-4 border-t border-[#DFE0E1]/80 space-y-2">
            <legend className="text-[11px] font-bold uppercase tracking-wider text-[#525B76]">
              4. Notes
            </legend>
            <textarea
              aria-label="Notes sur l’élève"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observations, besoins particuliers..."
              className="cs-input w-full p-3 text-sm"
            />
          </fieldset>

          {formError && <BannerAlert tone="danger">{formError}</BannerAlert>}
        </form>
      </ModalShell>

      {/* Departure Modal */}
      <ModalShell
        open={Boolean(departureModalStudent)}
        onClose={() => setDepartureModalStudent(null)}
        title={
          departureModalStudent
            ? `Départ effectif — ${departureModalStudent.firstName} ${departureModalStudent.lastName}`
            : 'Départ effectif'
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDepartureModalStudent(null)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="departure-form"
              disabled={departureSaving}
              className="cs-btn-cta min-h-[44px] px-4 text-xs"
            >
              {departureSaving ? 'Enregistrement...' : 'Confirmer le départ'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-[#525B76] leading-relaxed">
            Conformément à la règle du centre, le départ arrête la génération de toute nouvelle échéance à la date effective indiquée, <strong className="text-[#202A55]">sans prorata</strong>. Les échéances antérieures impayées et l’historique sont intégralement conservés.
          </p>
          <form id="departure-form" onSubmit={handleConfirmDeparture} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-[#202A55] mb-1">
                Date effective de départ *
              </label>
              <input
                type="date"
                required
                value={departureDate}
                onChange={(e) => setDepartureDate(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#202A55] mb-1">Motif *</label>
              <input
                required
                value={departureReason}
                onChange={(e) => setDepartureReason(e.target.value)}
                placeholder="Ex. Déménagement, arrêt des cours..."
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            {departureError && <BannerAlert tone="danger">{departureError}</BannerAlert>}
          </form>
        </div>
      </ModalShell>

      {/* Reactivation Modal */}
      {(() => {
        const restoredStatus: StudentStatus =
          reactivateModalStudent?.preArchiveStatus &&
          reactivateModalStudent.preArchiveStatus !== 'archive'
            ? reactivateModalStudent.preArchiveStatus
            : 'actif';
        const willOccupy = studentOccupiesGroupSeat(restoredStatus);
        const selectedTargetGroup = groups.find((g) => g.id === reactivateGroupId);
        const targetOcc = reactivateModalStudent
          ? getDisplayedGroupOccupancy(
              selectedTargetGroup,
              students,
              groupSeats,
              reactivateModalStudent.id
            )
          : 0;
        const targetCap = getEffectiveGroupCapacity(selectedTargetGroup);
        const levelIncompatible = Boolean(
          reactivateModalStudent &&
            selectedTargetGroup &&
            !selectedTargetGroup.levels.includes(reactivateModalStudent.level)
        );
        const capacityReached = Boolean(
          selectedTargetGroup && willOccupy && targetOcc >= targetCap
        );

        return (
          <ModalShell
            open={Boolean(reactivateModalStudent)}
            onClose={() => setReactivateModalStudent(null)}
            title={
              reactivateModalStudent
                ? `Réactiver — ${reactivateModalStudent.firstName} ${reactivateModalStudent.lastName}`
                : 'Réactiver l’élève'
            }
            subtitle={
              reactivateModalStudent
                ? `${reactivateModalStudent.matricule} · Niveau ${reactivateModalStudent.level} · Statut rétabli : ${STATUS_LABELS[restoredStatus]}`
                : undefined
            }
            size="lg"
            footer={
              <>
                <button
                  type="button"
                  onClick={() => setReactivateModalStudent(null)}
                  className="cs-btn-secondary min-h-[44px] px-4 text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  form="reactivate-form"
                  disabled={reactivateSaving}
                  className="cs-btn-cta min-h-[44px] px-4 text-xs"
                >
                  {reactivateSaving ? 'Réactivation...' : 'Confirmer la réactivation'}
                </button>
              </>
            }
          >
            {reactivateModalStudent && (
              <form id="reactivate-form" onSubmit={handleConfirmReactivation} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">
                    Groupe de réaffectation *
                  </label>
                  <select
                    required
                    value={reactivateGroupId}
                    onChange={(e) => {
                      setReactivateGroupId(e.target.value);
                      setReactivateLevelOverride(false);
                      setReactivateCapacityOverride(false);
                      setReactivateOverrideReason('');
                      setReactivateError(null);
                    }}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  >
                    <option value="">Sélectionner un groupe...</option>
                    {groups
                      .filter((g) => !g.isArchived)
                      .map((g) => {
                        const compatible = g.levels.includes(reactivateModalStudent.level);
                        const occ = getDisplayedGroupOccupancy(
                          g,
                          students,
                          groupSeats,
                          reactivateModalStudent.id
                        );
                        const cap = getEffectiveGroupCapacity(g);
                        const full = willOccupy && occ >= cap;
                        const disabledForStaff = !isOwner && (!compatible || full);
                        return (
                          <option key={g.id} value={g.id} disabled={disabledForStaff}>
                            {g.code} — {g.name} ({occ}/{cap}) · {g.levels.join(', ')}
                            {!compatible ? ' — Niveau incompatible' : ''}
                            {full ? ' — Complet' : ''}
                          </option>
                        );
                      })}
                  </select>
                </div>

                {(levelIncompatible || capacityReached) && (
                  <div className="rounded-xl border border-[#F47214]/55 bg-[#F47214]/12 p-3.5 space-y-2.5">
                    <p className="font-bold text-[#202A55]">
                      Contrôle de placement déclenché :
                      {levelIncompatible
                        ? ` le niveau ${reactivateModalStudent.level} ne correspond pas au groupe ${selectedTargetGroup?.code}.`
                        : ''}
                      {capacityReached
                        ? ` capacité maximale atteinte (${targetOcc}/${targetCap}).`
                        : ''}
                    </p>
                    {!isOwner ? (
                      <p className="text-rose-700 font-semibold">
                        Action bloquée : choisissez un autre groupe compatible et disponible, ou demandez une dérogation motivée au propriétaire du centre.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {levelIncompatible && (
                          <label className="flex items-center gap-2.5 font-semibold text-[#202A55] cursor-pointer min-h-[44px]">
                            <input
                              type="checkbox"
                              checked={reactivateLevelOverride}
                              onChange={(e) => setReactivateLevelOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#202A55]"
                            />
                            Dérogation niveau (propriétaire) — autoriser {reactivateModalStudent.level}{' '}
                            dans {selectedTargetGroup?.code}
                          </label>
                        )}
                        {capacityReached && (
                          <label className="flex items-center gap-2.5 font-semibold text-[#202A55] cursor-pointer min-h-[44px]">
                            <input
                              type="checkbox"
                              checked={reactivateCapacityOverride}
                              onChange={(e) => setReactivateCapacityOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#202A55]"
                            />
                            Dérogation capacité (propriétaire) — autoriser au-delà de {targetCap}{' '}
                            élèves
                          </label>
                        )}
                        {(reactivateLevelOverride || reactivateCapacityOverride) && (
                          <div>
                            <label className="block font-semibold text-[#202A55] mb-1">
                              Motif obligatoire de la dérogation (journalisé) *
                            </label>
                            <input
                              required
                              minLength={3}
                              maxLength={240}
                              value={reactivateOverrideReason}
                              onChange={(e) => setReactivateOverrideReason(e.target.value)}
                              placeholder="Ex. Réinscription exceptionnelle approuvée par la direction"
                              className="cs-input w-full min-h-[44px] bg-white px-3 text-xs text-[#202A55]"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {reactivateError && <BannerAlert tone="danger">{reactivateError}</BannerAlert>}
              </form>
            )}
          </ModalShell>
        );
      })()}
    </div>
  );
};
