import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  UserCheck,
  Archive,
  LogOut,
  X,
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
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { diffDaysIso, formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  computeUpcomingCycleForStudent,
  evaluateStudentDebtStanding,
  getStudentFamilyKey,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import {
  countActiveStudentsInGroup,
  getEffectiveGroupCapacity,
  studentOccupiesGroupSeat,
  validateGroupPlacement,
} from '../engine/groupEngine';
import { buildTelUrl, buildWhatsAppUrl } from '../lib/whatsapp';
import {
  ACADEMIC_LEVELS,
  type AcademicLevel,
  type ReminderChannel,
  type ReminderKind,
  type Student,
  type StudentStatus,
} from '../types/domain';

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
  preinscrit: 'text-slate-600',
  inscrit: 'text-blue-700',
  actif: 'text-emerald-700',
  suspendu: 'text-red-700',
  en_pause: 'text-amber-700',
  parti: 'text-slate-500',
  archive: 'text-slate-400',
};

interface StudentsViewProps {
  onOpenPaymentForStudent?: (studentId: string) => void;
}

export const StudentsView: React.FC<StudentsViewProps> = ({ onOpenPaymentForStudent }) => {
  const {
    user,
    userRole,
    students,
    groups,
    invoices,
    payments,
    attendances,
    groupAssignments,
    parentReminders,
    tuitionRates,
    rateHistory,
    centerSettings,
    createStudent,
    updateStudent,
    recordStudentDeparture,
    toggleStudentArchive,
    deleteTestStudentCascade,
    recordParentReminder,
  } = useCapSavoir();

  const isPrimaryOwner = user?.email?.toLowerCase() === 'mb853724@gmail.com';
  const isOwner = userRole === 'owner';

  const today = getCurrentAbidjanDate();
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);

  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState<'actifs' | 'a_signaler' | 'tous' | 'impayes' | 'archives'>('actifs');
  const [filterGroupId, setFilterGroupId] = useState<string>('ALL');
  const [filterLevel, setFilterLevel] = useState<AcademicLevel | 'ALL'>('ALL');

  const [showForm, setShowForm] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [dossierTab, setDossierTab] = useState<'infos' | 'finances' | 'presences'>('infos');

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

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students
      .filter((s) => {
        if (filterScope === 'actifs' && (s.status === 'archive' || s.status === 'parti')) {
          return false;
        }
        if (filterScope === 'archives' && s.status !== 'archive' && s.status !== 'parti') {
          return false;
        }
        if (filterScope === 'a_signaler') {
          const st = standingByStudentId.get(s.id);
          if (!st || !st.unpaidInvoices.some((inv) => isInvoiceApproachingDue(inv, today))) {
            return false;
          }
        }
        if (filterScope === 'impayes') {
          const st = standingByStudentId.get(s.id);
          if (!st || st.totalBalanceDue <= 0) return false;
        }
        if (filterGroupId !== 'ALL' && s.groupId !== filterGroupId) return false;
        if (filterLevel !== 'ALL' && s.level !== filterLevel) return false;
        if (!q) return true;
        return (
          s.firstName.toLowerCase().includes(q) ||
          s.lastName.toLowerCase().includes(q) ||
          s.matricule.toLowerCase().includes(q) ||
          s.guardianPhone.toLowerCase().includes(q) ||
          (s.phone || '').toLowerCase().includes(q) ||
          (s.neighborhood || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.lastName.localeCompare(b.lastName));
  }, [students, filterScope, filterGroupId, filterLevel, search, standingByStudentId, today]);

  const selectedStudent = students.find((s) => s.id === selectedStudentId) || null;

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
      map.set(g.id, countActiveStudentsInGroup(students, g.id, editingStudent?.id));
    }
    return map;
  }, [groups, students, editingStudent]);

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
    const firstCompat = groups.find(
      (g) =>
        !g.isArchived &&
        g.levels.includes('CP1') &&
        countActiveStudentsInGroup(students, g.id) < getEffectiveGroupCapacity(g)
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
    const liveCount = countActiveStudentsInGroup(students, groupId, editingStudent?.id);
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
      const occ = Math.max(
        countActiveStudentsInGroup(students, g.id, student.id),
        typeof g.activeStudentCount === 'number' ? g.activeStudentCount : 0
      );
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
    const liveCount = student.groupId
      ? Math.max(
          countActiveStudentsInGroup(students, student.groupId, student.id),
          typeof targetGrp?.activeStudentCount === 'number' ? targetGrp.activeStudentCount : 0
        )
      : 0;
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
    const liveCount = Math.max(
      countActiveStudentsInGroup(students, reactivateGroupId, reactivateModalStudent.id),
      typeof targetGrp?.activeStudentCount === 'number' ? targetGrp.activeStudentCount : 0
    );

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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Élèves ({filteredStudents.length})</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Matricules uniques CS-AAAA-NNN, suivi de cycles individuels et historique conservé sans perte.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="cs-btn min-h-[42px] bg-[#0F5E59] px-4 text-xs text-white hover:bg-[#0B4642]"
        >
          <Plus className="w-4 h-4" />
          Inscrire un élève
        </button>
      </div>

      {/* Filters & Scope Bar */}
      <div className="cs-panel px-4 pt-3.5 pb-0 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par nom, matricule, téléphone ou quartier..."
              className="cs-input w-full min-h-[40px] pl-10 pr-3 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterLevel}
              onChange={(e) => setFilterLevel(e.target.value as AcademicLevel | 'ALL')}
              className="cs-input min-h-[40px] px-3 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Tous niveaux</option>
              {ACADEMIC_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>

            <select
              value={filterGroupId}
              onChange={(e) => setFilterGroupId(e.target.value)}
              className="cs-input min-h-[40px] px-3 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Tous les groupes</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-5 border-t border-slate-100 pt-1 overflow-x-auto no-scrollbar">
          {(
            [
              ['actifs', 'Suivis'],
              ['a_signaler', `À signaler J-${leadDays}`],
              ['impayes', 'Solde dû'],
              ['archives', 'Partis / Archivés'],
              ['tous', 'Tous'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterScope(key)}
              className={`min-h-[38px] pb-2 pt-1.5 border-b-2 text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                filterScope === key
                  ? 'border-[#0F5E59] text-[#0F5E59]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Master-Detail List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div
          className={`lg:col-span-7 cs-panel overflow-hidden ${
            selectedStudent ? 'hidden lg:block' : 'block'
          }`}
        >
          {filteredStudents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 space-y-3">
              <p>
                {students.length === 0
                  ? 'Aucun élève inscrit pour le moment.'
                  : 'Aucun élève ne correspond aux filtres sélectionnés.'}
              </p>
              {students.length === 0 ? (
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="cs-btn min-h-[40px] bg-[#0F5E59] hover:bg-[#0B4642] px-4 text-xs text-white"
                >
                  <Plus className="w-4 h-4" />
                  Inscrire le premier élève
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilterScope('tous');
                    setFilterGroupId('ALL');
                    setFilterLevel('ALL');
                  }}
                  className="cs-btn min-h-[38px] border border-slate-300 bg-white px-3.5 text-xs text-[#0F5E59] hover:bg-slate-50"
                >
                  Réinitialiser les filtres
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredStudents.map((s) => {
                const grp = groupById.get(s.groupId);
                const standing = standingByStudentId.get(s.id);
                const hasApproaching = Boolean(
                  standing?.unpaidInvoices.some((inv) => isInvoiceApproachingDue(inv, today))
                );
                const isSelected = selectedStudent?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedStudentId(s.id)}
                    className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/90 transition cursor-pointer ${
                      isSelected ? 'bg-[#0F5E59]/[0.06] border-l-2 border-l-[#0F5E59]' : 'border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {s.lastName.toUpperCase()} {s.firstName}
                        </span>
                        <span className={`text-[11px] font-semibold ${STATUS_TEXT_TONE[s.status]}`}>
                          · {STATUS_LABELS[s.status]}
                        </span>
                        {hasApproaching && (
                          <span className="text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1">
                            · <BellRing className="w-3 h-3 text-amber-700" /> À signaler J-{leadDays}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap tabular-nums">
                        <span className="font-mono text-slate-600">{s.matricule}</span>
                        <span>·</span>
                        <span>{s.level}</span>
                        <span>·</span>
                        <span>{grp ? grp.code : 'Sans groupe'}</span>
                        <span>·</span>
                        <span>{s.guardianPhone}</span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-xs font-bold tabular-nums ${
                          standing && standing.totalBalanceDue > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {standing && standing.totalBalanceDue > 0
                          ? formatFCFA(standing.totalBalanceDue)
                          : 'À jour'}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        Début {formatDateFr(s.courseStartDate)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Detailed Student Dossier */}
        <div
          className={`lg:col-span-5 lg:sticky lg:top-20 ${
            selectedStudent ? 'block' : 'hidden lg:block'
          }`}
        >
          {!selectedStudent ? (
            <div className="cs-panel p-8 text-center text-sm text-slate-500">
              Sélectionnez un élève pour afficher sa fiche complète, ses échéances, paiements et présences.
            </div>
          ) : (
            <div className="cs-panel p-5 space-y-4">
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                className="lg:hidden cs-btn min-h-[38px] border border-slate-200 bg-slate-50 px-3 text-xs text-[#0F5E59] mb-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Retour à la liste ({filteredStudents.length})
              </button>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-slate-500">{selectedStudent.matricule}</p>
                  <h2 className="text-lg font-bold text-slate-900">
                    {selectedStudent.firstName} {selectedStudent.lastName}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Niveau {selectedStudent.level} · Groupe{' '}
                    {groupById.get(selectedStudent.groupId)?.code || '—'} ·{' '}
                    <span className={`font-semibold ${STATUS_TEXT_TONE[selectedStudent.status]}`}>
                      {STATUS_LABELS[selectedStudent.status]}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openEditForm(selectedStudent)}
                  className="cs-btn min-h-[38px] border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Modifier
                </button>
              </div>

              {/* Dossier Tabs */}
              <div className="flex border-b border-slate-200 gap-4 text-xs font-semibold">
                {(
                  [
                    ['infos', 'Dossier & Groupes'],
                    ['finances', 'Échéances & Reçus'],
                    ['presences', 'Présences'],
                  ] as const
                ).map(([tId, tLabel]) => (
                  <button
                    key={tId}
                    type="button"
                    onClick={() => setDossierTab(tId)}
                    className={`pb-2.5 border-b-2 transition cursor-pointer ${
                      dossierTab === tId
                        ? 'border-[#0F5E59] text-[#0F5E59]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tLabel}
                  </button>
                ))}
              </div>

              {dossierTab === 'infos' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3 cs-inset p-3.5">
                    <div>
                      <span className="text-slate-500 block">Date d’inscription</span>
                      <strong className="tabular-nums text-slate-900">
                        {formatDateFr(selectedStudent.enrollmentDate)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Début réel (ancrage)</span>
                      <strong className="tabular-nums text-slate-900">
                        {formatDateFr(selectedStudent.courseStartDate)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Tuteur / Parent</span>
                      <strong className="text-slate-900">
                        {selectedStudent.guardianName} ({selectedStudent.guardianRelation || 'Parent'})
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Téléphone tuteur</span>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <strong className="text-slate-900 flex items-center gap-1 tabular-nums">
                          <Phone className="w-3 h-3" /> {selectedStudent.guardianPhone}
                        </strong>
                        {buildTelUrl(selectedStudent.guardianPhone) && (
                          <a
                            href={buildTelUrl(selectedStudent.guardianPhone)!}
                            className="text-[11px] font-semibold text-[#0F5E59] underline hover:no-underline"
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
                            className="text-[11px] font-semibold text-emerald-700 underline hover:no-underline"
                          >
                            WhatsApp
                          </a>
                        )}
                      </div>
                    </div>
                    {selectedStudent.neighborhood && (
                      <div className="col-span-2">
                        <span className="text-slate-500 block">Quartier</span>
                        <strong className="text-slate-900 flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {selectedStudent.neighborhood}
                        </strong>
                      </div>
                    )}
                    {selectedStudent.familyCode && (
                      <div className="col-span-2">
                        <span className="text-slate-500 block">Code famille / fratrie</span>
                        <strong className="font-mono text-[#0F5E59]">{selectedStudent.familyCode}</strong>
                      </div>
                    )}
                    {selectedStudent.effectiveDepartureDate && (
                      <div className="col-span-2 pt-2 border-t border-slate-200 text-red-800">
                        Départ effectif le <strong>{formatDateFr(selectedStudent.effectiveDepartureDate)}</strong> ({selectedStudent.departureReason || 'Départ'}) — aucune échéance générée après cette date.
                      </div>
                    )}
                  </div>

                  {selectedFamilySiblings.length > 0 && (
                    <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/45 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F5E59]">
                          Fratrie détectée ({selectedFamilySiblings.length + 1} élèves)
                        </span>
                        <span className="font-bold text-[#0F5E59] tabular-nums">
                          Total foyer :{' '}
                          {formatFCFA(
                            [selectedStudent, ...selectedFamilySiblings].reduce(
                              (acc, m) => acc + (standingByStudentId.get(m.id)?.totalBalanceDue || 0),
                              0
                            )
                          )}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedFamilySiblings.map((sib) => {
                          const sibDue = standingByStudentId.get(sib.id)?.totalBalanceDue || 0;
                          return (
                            <button
                              key={sib.id}
                              type="button"
                              onClick={() => setSelectedStudentId(sib.id)}
                              className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F5E59] hover:bg-emerald-50 cursor-pointer"
                            >
                              {sib.firstName} {sib.lastName} ({sib.level})
                              {sibDue > 0 ? ` · ${formatFCFA(sibDue)}` : ' · À jour'}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <p className="font-semibold text-slate-700 mb-1.5">Historique des groupes</p>
                    <div className="space-y-1.5">
                      {groupAssignments
                        .filter((a) => a.studentId === selectedStudent.id)
                        .sort((a, b) => b.startDate.localeCompare(a.startDate))
                        .map((a) => (
                          <div
                            key={a.id}
                            className="flex flex-col gap-1 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                <strong>{a.groupCode}</strong> · {a.reason || 'Affectation'}
                              </span>
                              <span className="text-slate-500 tabular-nums shrink-0">
                                {formatDateFr(a.startDate)} → {a.endDate ? formatDateFr(a.endDate) : 'En cours'}
                              </span>
                            </div>
                            {(a.levelOverride || a.capacityOverride) && (
                              <p className="text-[11px] font-semibold text-amber-800">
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

                  <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                    {selectedStudent.status !== 'parti' && selectedStudent.status !== 'archive' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDepartureModalStudent(selectedStudent);
                          setDepartureDate(today);
                          setDepartureReason('');
                          setDepartureError(null);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Déclarer un départ effectif
                      </button>
                    )}

                    {(selectedStudent.status === 'actif' ||
                      selectedStudent.status === 'inscrit' ||
                      selectedStudent.status === 'en_pause') && (
                      <button
                        type="button"
                        onClick={() => handleTogglePause(selectedStudent)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {selectedStudent.status === 'en_pause' ? (
                          <>
                            <PlayCircle className="w-3.5 h-3.5 text-emerald-700" /> Reprendre les cours
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5 text-amber-700" /> Mettre en pause
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleToggleArchive(selectedStudent)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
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
                        <div className="w-full rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
                          <p className="text-xs font-semibold text-red-900">
                            Supprimer définitivement {selectedStudent.firstName} {selectedStudent.lastName} ainsi que ses échéances, paiements et présences ?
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
                                  setActionError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
                                } finally {
                                  setDeletingStudent(false);
                                }
                              }}
                              className="min-h-[36px] rounded-xl bg-red-700 px-3 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                            >
                              {deletingStudent ? 'Suppression...' : 'Confirmer la suppression'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingStudent}
                              onClick={() => setConfirmDeleteStudentId(null)}
                              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 cursor-pointer"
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
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Supprimer (test)
                        </button>
                      )
                    )}
                  </div>
                  {actionError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                      {actionError}
                    </div>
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
                  leadDays
                );
                const studentReminders = parentReminders
                  .filter((r) => r.studentId === selectedStudent.id)
                  .sort((a, b) => b.reminderDateTimeAbidjan.localeCompare(a.reminderDateTimeAbidjan));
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
                  <div className="cs-inset p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                        <Wallet className="w-4 h-4 text-[#0F5E59]" />
                        Solde restant dû
                      </span>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          (stStanding?.totalBalanceDue || 0) > 0 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatFCFA(stStanding?.totalBalanceDue || 0)}
                      </span>
                    </div>
                    {((stStanding?.totalBalanceDue || 0) > 0 || (selectedFamilySiblings.length > 0 && combinedFamilyDue > 0)) && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {(stStanding?.totalBalanceDue || 0) > 0 && onOpenPaymentForStudent && (
                          <button
                            type="button"
                            onClick={() => onOpenPaymentForStudent(selectedStudent.id)}
                            className="cs-btn min-h-[36px] bg-[#0F5E59] px-3 text-xs text-white hover:bg-[#0B4642]"
                          >
                            <Wallet className="w-3.5 h-3.5" /> Encaisser cet élève
                          </button>
                        )}
                        {indivWaHref && (
                          <a
                            href={indivWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cs-btn min-h-[36px] border border-emerald-300 bg-emerald-50 px-3 text-xs text-emerald-900 hover:bg-emerald-100"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp tuteur
                          </a>
                        )}
                        {(stStanding?.totalBalanceDue || 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => handleCopyReminder(selectedStudent)}
                            className="cs-btn min-h-[36px] border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-100"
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
                            className="cs-btn min-h-[36px] border border-emerald-300 bg-white px-3 text-xs text-emerald-800 hover:bg-emerald-50"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp fratrie
                          </a>
                        )}
                        {selectedFamilySiblings.length > 0 && combinedFamilyDue > 0 && (
                          <button
                            type="button"
                            onClick={() => handleCopyFamilyReminder(selectedStudent)}
                            className="cs-btn min-h-[36px] border border-emerald-200 bg-white px-3 text-xs text-[#0F5E59] hover:bg-emerald-50"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            {copiedFamilyReminder ? 'Rappel fratrie copié !' : 'Copier fratrie'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {upcomingCycle && (
                    <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/45 p-3 space-y-0.5">
                      <p className="font-semibold text-[#0F5E59]">
                        Prochain signal & création d’échéance (J-{leadDays})
                      </p>
                      <p className="text-slate-700 tabular-nums">
                        Cycle du {formatDateFr(upcomingCycle.cycleStartDate)} au{' '}
                        {formatDateFr(upcomingCycle.cycleEndDate)} · Création prévue le{' '}
                        <strong>{formatDateFr(upcomingCycle.triggerDate)}</strong> (dans{' '}
                        {upcomingCycle.daysUntilTrigger} j) pour fin de cycle le{' '}
                        <strong>{formatDateFr(upcomingCycle.dueDate)}</strong> · {formatFCFA(upcomingCycle.amountDue)}
                      </p>
                    </div>
                  )}

                  <p className="font-semibold text-slate-700">Échéances créées (J-{leadDays} avant fin de cycle)</p>
                  <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {[...stuInvoices]
                      .sort((a, b) => b.cycleStartDate.localeCompare(a.cycleStartDate))
                      .map((inv) => {
                        const approaching = isInvoiceApproachingDue(inv, today);
                        const daysLeft = diffDaysIso(today, inv.cycleEndDate);
                        return (
                        <div
                          key={inv.id}
                          className={`flex items-center justify-between py-2.5 px-2 rounded-lg ${
                            approaching ? 'bg-amber-50/60' : ''
                          }`}
                        >
                          <div>
                            <p className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                              <span>{inv.invoiceNumber} ({inv.levelAtGeneration})</span>
                              {approaching && (
                                <span className="text-[11px] font-bold text-amber-800">
                                  · Signal J-{leadDays} ({daysLeft} j)
                                </span>
                              )}
                            </p>
                            <p className="text-slate-500 tabular-nums">
                              Cycle {formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)} · Créée le {formatDateFr(inv.generatedDate)}
                            </p>
                          </div>
                          <div className="text-right tabular-nums shrink-0">
                            <p className="font-bold text-slate-900">{formatFCFA(inv.amountDue)}</p>
                            <p className={inv.remainingAmount > 0 ? 'text-amber-700 font-semibold' : 'text-emerald-700'}>
                              Reste : {formatFCFA(inv.remainingAmount)}
                            </p>
                          </div>
                        </div>
                        );
                      })}
                  </div>

                  <p className="font-semibold text-slate-700 pt-2">Paiements enregistrés</p>
                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {payments
                      .filter((p) => p.studentId === selectedStudent.id)
                      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))
                      .map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between py-2 px-1"
                        >
                          <div>
                            <p className="font-mono font-semibold text-slate-800">{p.receiptNumber}</p>
                            <p className="text-slate-500">
                              {formatDateFr(p.paymentDate)} · {p.paymentType === 'complementaire' ? 'Complément' : 'Initial'}
                              {p.pendingServer ? ' · En attente serveur' : ''}
                            </p>
                          </div>
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {formatFCFA(p.amountCashReceived)}
                          </span>
                        </div>
                      ))}
                  </div>

                  {/* Journal des relances parents */}
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <p className="font-semibold text-slate-700">
                      Journal des relances parents ({studentReminders.length})
                    </p>
                    <form onSubmit={handleSaveStudentReminder} className="grid grid-cols-2 gap-1.5">
                      <select
                        value={remChannel}
                        onChange={(e) => setRemChannel(e.target.value as ReminderChannel)}
                        className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value="whatsapp">WhatsApp</option>
                        <option value="appel">Appel</option>
                        <option value="sms">SMS</option>
                        <option value="en_personne">En personne</option>
                      </select>
                      <select
                        value={remKind}
                        onChange={(e) => setRemKind(e.target.value as ReminderKind)}
                        className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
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
                        className="col-span-2 min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={remSaving}
                        className="col-span-2 min-h-[36px] rounded-lg bg-[#0F5E59] hover:bg-[#0B4642] px-3 font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        {remSaving ? 'Enregistrement...' : 'Journaliser la relance'}
                      </button>
                    </form>
                    {remFeedback && <p className="text-[11px] font-semibold text-[#0F5E59]">{remFeedback}</p>}
                    {studentReminders.length > 0 && (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {studentReminders.map((r) => (
                          <div key={r.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                            <div className="flex justify-between font-semibold text-slate-800">
                              <span className="uppercase">{r.channel} · {r.kind.replace('_', ' ')}</span>
                              <span className="tabular-nums text-slate-500">{formatDateFr(r.reminderDate)}</span>
                            </div>
                            <p className="text-slate-600 mt-0.5">{r.summary}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                );
              })()}

              {dossierTab === 'presences' && (
                <div className="space-y-2 text-xs max-h-72 overflow-y-auto">
                  {attendances
                    .filter((a) => a.studentId === selectedStudent.id)
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                      >
                        <span className="flex items-center gap-1.5 tabular-nums text-slate-800">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {formatDateFr(a.date)}
                        </span>
                        <span className="font-semibold text-slate-700">{a.status}</span>
                      </div>
                    ))}
                  {attendances.filter((a) => a.studentId === selectedStudent.id).length === 0 && (
                    <p className="text-slate-500 py-4 text-center">Aucun pointage enregistré.</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Student Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900">
                {editingStudent ? `Modifier ${editingStudent.firstName} ${editingStudent.lastName}` : 'Nouvelle inscription élève'}
              </h2>
              <button type="button" onClick={() => setShowForm(false)} className="p-2 text-slate-500 hover:text-slate-800 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Prénom *</label>
                  <input
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Nom *</label>
                  <input
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Niveau *</label>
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
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    {ACADEMIC_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Groupe * (capacité max. 20 par défaut & niveau)
                  </label>
                  <select
                    value={groupId}
                    onChange={(e) => {
                      setGroupId(e.target.value);
                      setAllowLevelOverride(false);
                      setAllowCapacityOverride(false);
                      setOverrideReason('');
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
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
                            {g.code} — {g.name} ({occ}/{cap}) · {g.levels.join(', ')}
                            {!compatible ? ' — Niveau incompatible' : ''}
                            {full ? ' — Complet' : ''}
                          </option>
                        );
                      })}
                  </select>
                </div>
                {(selectedLevelIncompatible || selectedCapacityReached) && (
                  <div className="sm:col-span-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5 text-xs">
                    <p className="font-bold text-amber-950">
                      Contrôle de placement déclenché :
                      {selectedLevelIncompatible ? ` le niveau ${level} ne correspond pas au groupe ${selectedFormGroup?.code}.` : ''}
                      {selectedCapacityReached
                        ? ` capacité maximale atteinte (${selectedGroupCount}/${selectedGroupCapacity}).`
                        : ''}
                    </p>
                    {!isOwner ? (
                      <p className="text-red-800 font-semibold">
                        Action bloquée : le 21e élève ou un changement hors niveau nécessite une dérogation motivée réservée exclusivement au propriétaire (owner).
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedLevelIncompatible && (
                          <label className="flex items-center gap-2 font-semibold text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={allowLevelOverride}
                              onChange={(e) => setAllowLevelOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#0F5E59]"
                            />
                            Dérogation niveau (propriétaire) — autoriser {level} dans {selectedFormGroup?.code}
                          </label>
                        )}
                        {selectedCapacityReached && (
                          <label className="flex items-center gap-2 font-semibold text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={allowCapacityOverride}
                              onChange={(e) => setAllowCapacityOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#0F5E59]"
                            />
                            Dérogation capacité (propriétaire) — autoriser au-delà de {selectedGroupCapacity} élèves
                          </label>
                        )}
                        {(allowLevelOverride || allowCapacityOverride) && (
                          <div>
                            <label className="block font-semibold text-amber-950 mb-1">
                              Motif obligatoire de la dérogation (journalisé) *
                            </label>
                            <input
                              required
                              minLength={3}
                              maxLength={240}
                              value={overrideReason}
                              onChange={(e) => setOverrideReason(e.target.value)}
                              placeholder="Ex. Rattrapage ponctuel autorisé par la direction"
                              className="w-full min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs text-slate-900"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Statut</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StudentStatus)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="preinscrit">Préinscrit</option>
                    <option value="inscrit">Inscrit</option>
                    <option value="actif">Actif</option>
                    <option value="en_pause">En pause</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date de début des cours (ancrage cycle) *
                  </label>
                  <input
                    type="date"
                    required
                    value={courseStartDate}
                    onChange={(e) => setCourseStartDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date d’inscription
                  </label>
                  <input
                    type="date"
                    required
                    value={enrollmentDate}
                    onChange={(e) => setEnrollmentDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Quartier</label>
                  <input
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    placeholder="Ex. Cocody Angré"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nom du tuteur / parent *
                  </label>
                  <input
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Téléphone tuteur *
                  </label>
                  <input
                    required
                    type="tel"
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Lien tuteur</label>
                  <input
                    value={guardianRelation}
                    onChange={(e) => setGuardianRelation(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Téléphone élève</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Code famille / fratrie (optionnel — détection automatique aussi par téléphone tuteur)
                  </label>
                  <input
                    value={familyCode}
                    onChange={(e) => setFamilyCode(e.target.value.toUpperCase())}
                    placeholder="Ex. FAM-KOUAME"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm uppercase font-mono"
                  />
                </div>
                {editingStudent && groupId !== editingStudent.groupId && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Motif du changement de groupe
                    </label>
                    <input
                      value={transferReason}
                      onChange={(e) => setTransferReason(e.target.value)}
                      placeholder="Ex. Adaptation d’horaire ou progression"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                  />
                </div>
              </div>

              {formError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="cs-btn min-h-[40px] border border-slate-300 px-4 text-xs text-slate-700 hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="cs-btn min-h-[40px] bg-[#0F5E59] hover:bg-[#0B4642] px-5 text-xs text-white"
                >
                  {saving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Departure Modal */}
      {departureModalStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Départ effectif — {departureModalStudent.firstName} {departureModalStudent.lastName}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Conformément à la règle du centre, le départ arrête la génération de toute nouvelle échéance à la date effective indiquée, <strong>sans prorata</strong>. Les échéances antérieures impayées et l’historique sont intégralement conservés.
            </p>
            <form onSubmit={handleConfirmDeparture} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date effective de départ *
                </label>
                <input
                  type="date"
                  required
                  value={departureDate}
                  onChange={(e) => setDepartureDate(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Motif *</label>
                <input
                  required
                  value={departureReason}
                  onChange={(e) => setDepartureReason(e.target.value)}
                  placeholder="Ex. Déménagement, arrêt des cours..."
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {departureError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {departureError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDepartureModalStudent(null)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={departureSaving}
                  className="min-h-[40px] rounded-xl bg-amber-700 px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {departureSaving ? 'Enregistrement...' : 'Confirmer le départ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reactivation Modal */}
      {reactivateModalStudent && (() => {
        const restoredStatus: StudentStatus =
          reactivateModalStudent.preArchiveStatus &&
          reactivateModalStudent.preArchiveStatus !== 'archive'
            ? reactivateModalStudent.preArchiveStatus
            : 'actif';
        const willOccupy = studentOccupiesGroupSeat(restoredStatus);
        const selectedTargetGroup = groups.find((g) => g.id === reactivateGroupId);
        const targetOcc = selectedTargetGroup
          ? Math.max(
              countActiveStudentsInGroup(
                students,
                selectedTargetGroup.id,
                reactivateModalStudent.id
              ),
              typeof selectedTargetGroup.activeStudentCount === 'number'
                ? selectedTargetGroup.activeStudentCount
                : 0
            )
          : 0;
        const targetCap = getEffectiveGroupCapacity(selectedTargetGroup);
        const levelIncompatible = Boolean(
          selectedTargetGroup && !selectedTargetGroup.levels.includes(reactivateModalStudent.level)
        );
        const capacityReached = Boolean(
          selectedTargetGroup && willOccupy && targetOcc >= targetCap
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
            <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-5 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Réactiver l’élève — {reactivateModalStudent.firstName}{' '}
                    {reactivateModalStudent.lastName}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {reactivateModalStudent.matricule} · Niveau {reactivateModalStudent.level} · Statut rétabli :{' '}
                    <strong>{STATUS_LABELS[restoredStatus]}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReactivateModalStudent(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmReactivation} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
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
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="">Sélectionner un groupe...</option>
                    {groups
                      .filter((g) => !g.isArchived)
                      .map((g) => {
                        const compatible = g.levels.includes(reactivateModalStudent.level);
                        const occ = Math.max(
                          countActiveStudentsInGroup(students, g.id, reactivateModalStudent.id),
                          typeof g.activeStudentCount === 'number' ? g.activeStudentCount : 0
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
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
                    <p className="font-bold text-amber-950">
                      Contrôle de placement déclenché :
                      {levelIncompatible
                        ? ` le niveau ${reactivateModalStudent.level} ne correspond pas au groupe ${selectedTargetGroup?.code}.`
                        : ''}
                      {capacityReached
                        ? ` capacité maximale atteinte (${targetOcc}/${targetCap}).`
                        : ''}
                    </p>
                    {!isOwner ? (
                      <p className="text-red-800 font-semibold">
                        Action bloquée : choisissez un autre groupe compatible et disponible, ou demandez une dérogation motivée au propriétaire (owner).
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {levelIncompatible && (
                          <label className="flex items-center gap-2 font-semibold text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={reactivateLevelOverride}
                              onChange={(e) => setReactivateLevelOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#0F5E59]"
                            />
                            Dérogation niveau (propriétaire) — autoriser {reactivateModalStudent.level}{' '}
                            dans {selectedTargetGroup?.code}
                          </label>
                        )}
                        {capacityReached && (
                          <label className="flex items-center gap-2 font-semibold text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={reactivateCapacityOverride}
                              onChange={(e) => setReactivateCapacityOverride(e.target.checked)}
                              className="w-4 h-4 accent-[#0F5E59]"
                            />
                            Dérogation capacité (propriétaire) — autoriser au-delà de {targetCap}{' '}
                            élèves
                          </label>
                        )}
                        {(reactivateLevelOverride || reactivateCapacityOverride) && (
                          <div>
                            <label className="block font-semibold text-amber-950 mb-1">
                              Motif obligatoire de la dérogation (journalisé) *
                            </label>
                            <input
                              required
                              minLength={3}
                              maxLength={240}
                              value={reactivateOverrideReason}
                              onChange={(e) => setReactivateOverrideReason(e.target.value)}
                              placeholder="Ex. Réinscription exceptionnelle approuvée par la direction"
                              className="w-full min-h-[38px] rounded-lg border border-amber-300 bg-white px-3 text-xs text-slate-900"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {reactivateError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                    {reactivateError}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReactivateModalStudent(null)}
                    className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={reactivateSaving}
                    className="min-h-[40px] rounded-xl bg-[#0F5E59] hover:bg-[#0B4642] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    {reactivateSaving ? 'Réactivation...' : 'Confirmer la réactivation'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
