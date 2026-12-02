import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { computeFinancialReport, PAYMENT_METHOD_LABELS } from '../engine/financeEngine';
import { computeAttendanceStats } from '../engine/groupEngine';
import { toCsvString, triggerFileDownload } from '../lib/driveBackup';
import type { PaymentMethod } from '../types/domain';

export const ReportsView: React.FC = () => {
  const {
    students,
    groups,
    sessions,
    attendances,
    invoices,
    payments,
    refunds,
    expenses,
    otherRevenues,
    prospects,
    parentReminders,
    downloadFullJsonBackup,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const [dateStart, setDateStart] = useState(`${today.slice(0, 7)}-01`);
  const [dateEnd, setDateEnd] = useState(today);

  const fin = useMemo(
    () =>
      computeFinancialReport({
        invoices,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart,
        dateEnd,
      }),
    [invoices, payments, refunds, expenses, otherRevenues, dateStart, dateEnd]
  );

  const attStats = useMemo(() => {
    const rangeSessions = sessions.filter((s) => s.date >= dateStart && s.date <= dateEnd);
    return computeAttendanceStats(rangeSessions, attendances);
  }, [sessions, attendances, dateStart, dateEnd]);

  const conversionRate = useMemo(() => {
    if (prospects.length === 0) return 0;
    const conv = prospects.filter((p) => p.stage === 'converti').length;
    return Math.round((conv / prospects.length) * 100);
  }, [prospects]);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );
  const groupById = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups]
  );

  const collectionRate = useMemo(() => {
    if (fin.totalBilled <= 0) return null;
    return Math.min(100, Math.round((fin.netTuitionCashIn / fin.totalBilled) * 100));
  }, [fin.totalBilled, fin.netTuitionCashIn]);

  const reminderCountInPeriod = useMemo(() => {
    return parentReminders.filter((r) => r.reminderDate >= dateStart && r.reminderDate <= dateEnd).length;
  }, [parentReminders, dateStart, dateEnd]);

  const groupHoursSummary = useMemo(() => {
    const parseMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    return groups
      .filter((g) => !g.isArchived)
      .map((g) => {
        const realized = sessions.filter(
          (s) => s.groupId === g.id && s.status === 'realisee' && s.date >= dateStart && s.date <= dateEnd
        );
        const totalMinutes = realized.reduce(
          (acc, s) => acc + Math.max(0, parseMin(s.endTime) - parseMin(s.startTime)),
          0
        );
        return {
          group: g,
          sessionsCount: realized.length,
          hoursLabel: `${(totalMinutes / 60).toFixed(1).replace('.0', '')} h`,
        };
      });
  }, [groups, sessions, dateStart, dateEnd]);

  const exportStudentsCsv = () => {
    const csv = toCsvString(
      ['Matricule', 'Prénom', 'Nom', 'Niveau', 'Groupe', 'Statut', 'Début cours', 'Tuteur', 'Téléphone'],
      students.map((s) => [
        s.matricule,
        s.firstName,
        s.lastName,
        s.level,
        groupById.get(s.groupId)?.code || s.groupId,
        s.status,
        s.courseStartDate,
        s.guardianName,
        s.guardianPhone,
      ])
    );
    triggerFileDownload(`cap_savoir_eleves_${today}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const exportPaymentsCsv = () => {
    const csv = toCsvString(
      ['Reçu', 'Date', 'Élève', 'Type', 'Montant encaissé (FCFA)', 'Crédit appliqué', 'Mode', 'Statut'],
      payments.map((p) => {
        const st = studentById.get(p.studentId);
        return [
          p.receiptNumber,
          p.paymentDate,
          st ? `${st.firstName} ${st.lastName} (${st.matricule})` : p.studentId,
          p.paymentType,
          p.amountCashReceived,
          p.creditApplied,
          PAYMENT_METHOD_LABELS[p.method],
          p.status,
        ];
      })
    );
    triggerFileDownload(`cap_savoir_paiements_${today}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const exportInvoicesCsv = () => {
    const csv = toCsvString(
      ['Échéance', 'Élève', 'Niveau', 'Début cycle', 'Fin cycle', 'Date d’échéance', 'Dû', 'Payé', 'Reste', 'Statut'],
      invoices.map((i) => {
        const st = studentById.get(i.studentId);
        return [
          i.invoiceNumber,
          st ? `${st.firstName} ${st.lastName}` : i.studentId,
          i.levelAtGeneration,
          i.cycleStartDate,
          i.cycleEndDate,
          i.generatedDate,
          i.amountDue,
          i.amountPaid,
          i.remainingAmount,
          i.status,
        ];
      })
    );
    triggerFileDownload(`cap_savoir_echeances_${today}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const exportExpensesRevenuesCsv = () => {
    const csv = toCsvString(
      ['Référence', 'Nature', 'Date', 'Catégorie', 'Description', 'Canal', 'Montant', 'Statut'],
      [
        ...expenses.map((e) => [
          e.reference,
          'Dépense',
          e.expenseDate,
          e.category,
          e.description,
          PAYMENT_METHOD_LABELS[e.method],
          -e.amount,
          e.status,
        ]),
        ...otherRevenues.map((r) => [
          r.reference,
          'Autre recette',
          r.revenueDate,
          r.category,
          r.description,
          PAYMENT_METHOD_LABELS[r.method],
          r.amount,
          r.status,
        ]),
      ]
    );
    triggerFileDownload(`cap_savoir_depenses_recettes_${today}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Rapports & Exports</h1>
          <p className="text-xs text-slate-500">
            Distinction stricte entre facturé, encaissé initial, complémentaire, remboursements, dépenses et résultat d’exploitation.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={dateStart}
            onChange={(e) => setDateStart(e.target.value)}
            className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 tabular-nums"
          />
          <span>→</span>
          <input
            type="date"
            value={dateEnd}
            onChange={(e) => setDateEnd(e.target.value)}
            className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 tabular-nums"
          />
        </div>
      </div>

      {/* Strict Financial Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500">Total facturé (période)</span>
          <p className="text-lg font-bold text-[#0B254E] tabular-nums mt-1">{formatFCFA(fin.totalBilled)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500">Encaissé initial / Complémentaire</span>
          <p className="text-lg font-bold text-emerald-700 tabular-nums mt-1">
            {formatFCFA(fin.initialCashIn)} / {formatFCFA(fin.complementaryCashIn)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500">Remboursements / Net écolage</span>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-1">
            -{formatFCFA(fin.totalRefunds)} / {formatFCFA(fin.netTuitionCashIn)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <span className="text-xs text-slate-500">Résultat d’exploitation (net + autres - dép.)</span>
          <p
            className={`text-lg font-bold tabular-nums mt-1 ${
              fin.operatingResult >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatFCFA(fin.operatingResult)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Channels + Other Revenues/Expenses */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <h2 className="text-base font-bold text-[#0B254E]">Détail financier & canaux de paiement</h2>
          <div className="space-y-2 border-b border-slate-100 pb-3">
            <div className="flex justify-between">
              <span className="text-slate-600">Autres recettes validées</span>
              <strong className="tabular-nums text-emerald-700">{formatFCFA(fin.totalOtherRevenues)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Dépenses validées</span>
              <strong className="tabular-nums text-red-700">-{formatFCFA(fin.totalExpenses)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Taux de recouvrement écolage (période)</span>
              <strong className="tabular-nums text-[#0B254E]">
                {collectionRate !== null ? `${collectionRate}%` : '—'}
              </strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Créances impayées totales (toutes périodes)</span>
              <strong className="tabular-nums text-[#F26B0A]">{formatFCFA(fin.totalOutstandingReceivables)}</strong>
            </div>
          </div>
          <p className="font-semibold text-slate-700">Encaissements écolage par canal (période)</p>
          <div className="space-y-1.5">
            {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
              <div key={m} className="flex justify-between">
                <span className="text-slate-600">{PAYMENT_METHOD_LABELS[m]}</span>
                <span className="font-semibold tabular-nums">{formatFCFA(fin.cashInByMethod[m])}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Attendance & Conversion */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <h2 className="text-base font-bold text-[#0B254E]">Assiduité & Conversion prospects</h2>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-600">Taux d’assiduité global (séances annulées exclues)</span>
              <strong className="tabular-nums text-[#0B254E]">{attStats.attendanceRatePercent}%</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Séances réalisées / prévues / annulées</span>
              <strong className="tabular-nums">
                {attStats.realizedSessions} / {attStats.plannedSessions} / {attStats.cancelledSessions}
              </strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Présents + retards vs absences</span>
              <strong className="tabular-nums">
                {attStats.presentCount + attStats.lateCount} vs {attStats.absentJustifiedCount + attStats.absentUnjustifiedCount}
              </strong>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-100">
              <span className="text-slate-600">Taux de conversion prospects → élèves</span>
              <strong className="tabular-nums text-emerald-700">{conversionRate}%</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Relances parents journalisées (période)</span>
              <strong className="tabular-nums text-[#0B254E]">{reminderCountInPeriod}</strong>
            </div>
            {groupHoursSummary.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <p className="font-semibold text-slate-700">Volume horaire réalisé par groupe</p>
                {groupHoursSummary.map(({ group, sessionsCount, hoursLabel }) => (
                  <div key={group.id} className="flex justify-between text-slate-600">
                    <span>
                      {group.code} — {group.name}
                      {group.teacherName ? ` (${group.teacherName})` : ''}
                    </span>
                    <span className="tabular-nums font-medium text-slate-800">
                      {sessionsCount} séance(s) · {hoursLabel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Manual Exports (CSV + Full JSON without secrets) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-bold text-[#0B254E]">Exports manuels (CSV Excel & JSON intégral)</h2>
        <p className="text-xs text-slate-600">
          Les fichiers exportés ne contiennent aucun jeton d’authentification ni secret technique.
        </p>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={exportStudentsCsv}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" /> Élèves (CSV)
          </button>
          <button
            type="button"
            onClick={exportInvoicesCsv}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" /> Échéances (CSV)
          </button>
          <button
            type="button"
            onClick={exportPaymentsCsv}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" /> Paiements (CSV)
          </button>
          <button
            type="button"
            onClick={exportExpensesRevenuesCsv}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" /> Dépenses & Recettes (CSV)
          </button>
          <button
            type="button"
            onClick={downloadFullJsonBackup}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#0B254E] px-4 text-xs font-semibold text-white hover:bg-[#0B254E]/90 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Export complet signé SHA-256 (JSON)
          </button>
        </div>
      </div>
    </div>
  );
};
