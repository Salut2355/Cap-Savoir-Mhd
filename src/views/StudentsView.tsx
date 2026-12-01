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
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { evaluateStudentDebtStanding } from '../engine/billingEngine';
import { ACADEMIC_LEVELS, type AcademicLevel, type Student, type StudentStatus } from '../types/domain';

const STATUS_LABELS: Record<StudentStatus, string> = {
  preinscrit: 'Préinscrit',
  inscrit: 'Inscrit',
  actif: 'Actif',
  suspendu: 'Suspendu',
  en_pause: 'En pause',
  parti: 'Parti',
  archive: 'Archivé',
};

const STATUS_STYLE: Record<StudentStatus, string> = {
  preinscrit: 'text-slate-700 bg-slate-100',
  inscrit: 'text-blue-800 bg-blue-50',
  actif: 'text-emerald-800 bg-emerald-50',
  suspendu: 'text-red-800 bg-red-50',
  en_pause: 'text-amber-800 bg-amber-50',
  parti: 'text-slate-600 bg-slate-100',
  archive: 'text-slate-500 bg-slate-100',
};

export const StudentsView: React.FC = () => {
  const {
    user,
    students,
    groups,
    invoices,
    payments,
    attendances,
    groupAssignments,
    centerSettings,
    createStudent,
    updateStudent,
    recordStudentDeparture,
    toggleStudentArchive,
    deleteTestStudentCascade,
  } = useCapSavoir();

  const isPrimaryOwner = user?.email?.toLowerCase() === 'mb853724@gmail.com';

  const today = getCurrentAbidjanDate();
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;

  const [search, setSearch] = useState('');
  const [filterScope, setFilterScope] = useState<'actifs' | 'tous' | 'impayes' | 'archives'>('actifs');
  const [filterGroupId, setFilterGroupId] = useState<string>('ALL');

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
  const [neighborhood, setNeighborhood] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Departure & dossier action states
  const [departureModalStudent, setDepartureModalStudent] = useState<Student | null>(null);
  const [departureDate, setDepartureDate] = useState(today);
  const [departureReason, setDepartureReason] = useState('');
  const [departureError, setDepartureError] = useState<string | null>(null);
  const [departureSaving, setDepartureSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<string | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);

  const standingByStudentId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateStudentDebtStanding>>();
    for (const s of students) {
      map.set(
        s.id,
        evaluateStudentDebtStanding(
          invoices.filter((i) => i.studentId === s.id),
          today,
          lateDays,
          suspensionDays
        )
      );
    }
    return map;
  }, [students, invoices, today, lateDays, suspensionDays]);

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
        if (filterScope === 'impayes') {
          const st = standingByStudentId.get(s.id);
          if (!st || st.totalBalanceDue <= 0) return false;
        }
        if (filterGroupId !== 'ALL' && s.groupId !== filterGroupId) return false;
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
  }, [students, filterScope, filterGroupId, search, standingByStudentId]);

  const selectedStudent = students.find((s) => s.id === selectedStudentId) || null;

  const openCreateForm = () => {
    setEditingStudent(null);
    setFirstName('');
    setLastName('');
    setLevel('CP1');
    setGroupId(groups.find((g) => !g.isArchived)?.id || '');
    setStatus('actif');
    setEnrollmentDate(today);
    setCourseStartDate(today);
    setGuardianName('');
    setGuardianPhone('');
    setGuardianRelation('Parent');
    setNeighborhood('');
    setPhone('');
    setNotes('');
    setTransferReason('');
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
    setNeighborhood(s.neighborhood || '');
    setPhone(s.phone || '');
    setNotes(s.notes || '');
    setTransferReason('');
    setFormError(null);
    setShowForm(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!groupId) {
      setFormError('Veuillez sélectionner un groupe.');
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
            neighborhood,
            phone,
            notes,
          },
          transferReason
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
          neighborhood,
          phone,
          notes,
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

  const handleToggleArchive = async (student: Student) => {
    setActionError(null);
    try {
      await toggleStudentArchive(student.id, student.status !== 'archive');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de modifier le statut d’archivage.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Élèves ({filteredStudents.length})</h1>
          <p className="text-xs text-slate-500">
            Matricules uniques CS-AAAA-NNN, suivi de cycles individuels et historique conservé sans perte.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#F26B0A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#F26B0A]/90 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Inscrire un élève
        </button>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par nom, matricule, téléphone ou quartier..."
            className="w-full min-h-[42px] pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#0B254E]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['actifs', 'Suivis'],
              ['impayes', 'Solde dû'],
              ['archives', 'Partis / Archivés'],
              ['tous', 'Tous'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterScope(key)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                filterScope === key
                  ? 'bg-[#0B254E] text-white border-[#0B254E]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}

          <select
            value={filterGroupId}
            onChange={(e) => setFilterGroupId(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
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

      {/* Master-Detail List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {filteredStudents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Aucun élève ne correspond aux filtres sélectionnés.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredStudents.map((s) => {
                const grp = groups.find((g) => g.id === s.groupId);
                const standing = standingByStudentId.get(s.id);
                const isSelected = selectedStudent?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedStudentId(s.id)}
                    className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition cursor-pointer ${
                      isSelected ? 'bg-slate-50' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-slate-900 truncate">
                          {s.lastName.toUpperCase()} {s.firstName}
                        </span>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${STATUS_STYLE[s.status]}`}>
                          {STATUS_LABELS[s.status]}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                        <span className="font-mono">{s.matricule}</span>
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
                          standing && standing.totalBalanceDue > 0 ? 'text-[#F26B0A]' : 'text-emerald-700'
                        }`}
                      >
                        {standing && standing.totalBalanceDue > 0
                          ? formatFCFA(standing.totalBalanceDue)
                          : 'À jour'}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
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
        <div className="lg:col-span-5">
          {!selectedStudent ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              Sélectionnez un élève pour afficher sa fiche complète, ses échéances, paiements et présences.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono text-slate-500">{selectedStudent.matricule}</p>
                  <h2 className="text-lg font-bold text-[#0B254E]">
                    {selectedStudent.firstName} {selectedStudent.lastName}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Niveau {selectedStudent.level} · Groupe{' '}
                    {groups.find((g) => g.id === selectedStudent.groupId)?.code || '—'} ·{' '}
                    <span className="font-semibold">{STATUS_LABELS[selectedStudent.status]}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openEditForm(selectedStudent)}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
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
                        ? 'border-[#F26B0A] text-[#0B254E]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tLabel}
                  </button>
                ))}
              </div>

              {dossierTab === 'infos' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 rounded-xl p-3.5 border border-slate-100">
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
                      <strong className="text-slate-900 flex items-center gap-1">
                        <Phone className="w-3 h-3" /> {selectedStudent.guardianPhone}
                      </strong>
                    </div>
                    {selectedStudent.neighborhood && (
                      <div className="col-span-2">
                        <span className="text-slate-500 block">Quartier</span>
                        <strong className="text-slate-900 flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {selectedStudent.neighborhood}
                        </strong>
                      </div>
                    )}
                    {selectedStudent.effectiveDepartureDate && (
                      <div className="col-span-2 pt-2 border-t border-slate-200 text-red-800">
                        Départ effectif le <strong>{formatDateFr(selectedStudent.effectiveDepartureDate)}</strong> ({selectedStudent.departureReason || 'Départ'}) — aucune échéance générée après cette date.
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="font-semibold text-slate-700 mb-1.5">Historique des groupes</p>
                    <div className="space-y-1.5">
                      {groupAssignments
                        .filter((a) => a.studentId === selectedStudent.id)
                        .sort((a, b) => b.startDate.localeCompare(a.startDate))
                        .map((a) => (
                          <div
                            key={a.id}
                            className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-2 border border-slate-100"
                          >
                            <span>
                              <strong>{a.groupCode}</strong> · {a.reason || 'Affectation'}
                            </span>
                            <span className="text-slate-500 tabular-nums">
                              {formatDateFr(a.startDate)} → {a.endDate ? formatDateFr(a.endDate) : 'En cours'}
                            </span>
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

              {dossierTab === 'finances' && (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3 border border-slate-200">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Wallet className="w-4 h-4 text-[#0B254E]" />
                      Solde restant dû
                    </span>
                    <span className="text-sm font-bold text-[#F26B0A] tabular-nums">
                      {formatFCFA(standingByStudentId.get(selectedStudent.id)?.totalBalanceDue || 0)}
                    </span>
                  </div>

                  <p className="font-semibold text-slate-700">Échéances mensuelles</p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {invoices
                      .filter((i) => i.studentId === selectedStudent.id)
                      .sort((a, b) => b.cycleStartDate.localeCompare(a.cycleStartDate))
                      .map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {inv.invoiceNumber} ({inv.levelAtGeneration})
                            </p>
                            <p className="text-slate-500 tabular-nums">
                              Du {formatDateFr(inv.cycleStartDate)} au {formatDateFr(inv.cycleEndDate)}
                            </p>
                          </div>
                          <div className="text-right tabular-nums">
                            <p className="font-bold text-slate-900">{formatFCFA(inv.amountDue)}</p>
                            <p className={inv.remainingAmount > 0 ? 'text-[#F26B0A]' : 'text-emerald-700'}>
                              Reste : {formatFCFA(inv.remainingAmount)}
                            </p>
                          </div>
                        </div>
                      ))}
                  </div>

                  <p className="font-semibold text-slate-700 pt-2">Paiements enregistrés</p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {payments
                      .filter((p) => p.studentId === selectedStudent.id)
                      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))
                      .map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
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
                </div>
              )}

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
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-[#0B254E]">
                {editingStudent ? `Modifier ${editingStudent.firstName} ${editingStudent.lastName}` : 'Nouvelle inscription élève'}
              </h2>
              <button type="button" onClick={() => setShowForm(false)} className="p-2 text-slate-500">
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
                    onChange={(e) => setLevel(e.target.value as AcademicLevel)}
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Groupe *</label>
                  <select
                    value={groupId}
                    onChange={(e) => setGroupId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="">Sélectionner...</option>
                    {groups
                      .filter((g) => !g.isArchived)
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.code} — {g.name}
                        </option>
                      ))}
                  </select>
                </div>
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
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] rounded-xl bg-[#0B254E] px-5 text-xs font-semibold text-white hover:bg-[#0B254E]/90 cursor-pointer"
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
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#0B254E]">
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
    </div>
  );
};
