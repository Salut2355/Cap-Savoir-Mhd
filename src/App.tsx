import React, { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CapSavoirProvider, useCapSavoir } from './context/CapSavoirContext';
import { AuthGate, PinLockScreen } from './components/AuthGate';
import { FirstRunWizard } from './components/FirstRunWizard';
import { AppShell, type WorkspaceTab } from './components/AppShell';
import { SyncConflictModal } from './components/SyncConflictModal';
import { DashboardView } from './views/DashboardView';
import { StudentsView, type StudentsPreset } from './views/StudentsView';
import { GroupsView, type GroupsPreset } from './views/GroupsView';
import { AttendanceView, type AttendancePreset } from './views/AttendanceView';
import { FinancesView, type FinancesPreset } from './views/FinancesView';
import { ProspectsView, type ProspectsPreset } from './views/ProspectsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import type { GlobalSearchResult } from './engine/globalSearch';
import type { SmartNotification } from './engine/notificationsEngine';

const CapSavoirWorkspace: React.FC = () => {
  const {
    user,
    authLoading,
    isPinLocked,
    centerSettings,
    firestoreReady,
  } = useCapSavoir();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('accueil');
  const [financesPreset, setFinancesPreset] = useState<FinancesPreset | null>(null);
  const [studentsPreset, setStudentsPreset] = useState<StudentsPreset | null>(null);
  const [groupsPreset, setGroupsPreset] = useState<GroupsPreset | null>(null);
  const [attendancePreset, setAttendancePreset] = useState<AttendancePreset | null>(null);
  const [prospectsPreset, setProspectsPreset] = useState<ProspectsPreset | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);

  const handleOpenPaymentForStudent = (studentId: string) => {
    setFinancesPreset({ tab: 'encaissements', studentId, nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenApproachingSignals = () => {
    setFinancesPreset({ tab: 'echeances', unpaidFilter: 'a_signaler', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenPromises = () => {
    setFinancesPreset({ tab: 'echeances', unpaidFilter: 'tous', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenAttendanceSession = (date: string, groupId: string) => {
    setAttendancePreset({ date, groupId, nonce: Date.now() });
    setActiveTab('presences');
  };

  const handleOpenStudentDossier = (
    studentId: string,
    dossierTab: 'infos' | 'finances' | 'presences' | 'chronologie' = 'infos'
  ) => {
    setStudentsPreset({ studentId, scope: 'tous', dossierTab, nonce: Date.now() });
    setActiveTab('eleves');
  };

  const handleOpenConsistencyControl = () => {
    setFinancesPreset({ tab: 'coherence', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenExpensesTab = () => {
    setFinancesPreset({ tab: 'depenses', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenNewStudent = () => {
    setStudentsPreset({ openCreate: true, nonce: Date.now() });
    setActiveTab('eleves');
  };

  const handleOpenUnpaid = () => {
    setFinancesPreset({ tab: 'echeances', unpaidFilter: 'en_retard', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenCycleTracking = () => {
    setFinancesPreset({ tab: 'caisse', nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleNavigateNotification = (n: SmartNotification) => {
    const nonce = Date.now();
    if (n.openSyncModal) {
      setSyncModalOpen(true);
      return;
    }
    if (n.targetTab === 'presences') {
      if (n.date && n.groupId) {
        setAttendancePreset({ date: n.date, groupId: n.groupId, nonce });
      }
      setActiveTab('presences');
      return;
    }
    if (n.targetTab === 'eleves') {
      setStudentsPreset({
        studentId: n.studentId || null,
        scope: 'tous',
        dossierTab: n.kind === 'absence_recente' ? 'chronologie' : 'infos',
        nonce,
      });
      setActiveTab('eleves');
      return;
    }
    if (n.targetTab === 'prospects') {
      setProspectsPreset({
        stageFilter: 'ALL',
        highlightProspectId: n.prospectId || null,
        nonce,
      });
      setActiveTab('prospects');
      return;
    }
    if (n.targetTab === 'finances') {
      if (n.kind === 'coherence') {
        setFinancesPreset({ tab: 'coherence', nonce });
      } else {
        setFinancesPreset({
          tab: n.financesTab || 'echeances',
          unpaidFilter: n.unpaidFilter || 'tous',
          focusStudentId: n.studentId || null,
          nonce,
        });
      }
      setActiveTab('finances');
      return;
    }
    if (n.targetTab === 'groupes') {
      setGroupsPreset({ subTab: 'groupes', nonce });
      setActiveTab('groupes');
      return;
    }
    setActiveTab(n.targetTab);
  };

  const handleGlobalSearchNavigate = (result: GlobalSearchResult) => {
    const nonce = Date.now();
    if (result.targetTab === 'eleves') {
      setStudentsPreset({ studentId: result.entityId, scope: 'tous', nonce });
      setActiveTab('eleves');
      return;
    }
    if (result.targetTab === 'groupes') {
      setGroupsPreset({ subTab: 'groupes', highlightGroupId: result.entityId, nonce });
      setActiveTab('groupes');
      return;
    }
    if (result.targetTab === 'prospects') {
      setProspectsPreset({
        stageFilter: 'ALL',
        highlightProspectId: result.entityId,
        nonce,
      });
      setActiveTab('prospects');
      return;
    }
    if (result.targetTab === 'finances') {
      if (result.financesTab === 'encaissements') {
        setFinancesPreset({
          tab: 'encaissements',
          paymentSearch: result.searchHint || '',
          nonce,
        });
      } else if (result.financesTab === 'echeances') {
        setFinancesPreset({
          tab: 'echeances',
          unpaidFilter: 'tous',
          focusStudentId: result.entityId,
          nonce,
        });
      } else if (result.financesTab === 'depenses') {
        setFinancesPreset({
          tab: 'depenses',
          expenseSearch: result.searchHint || '',
          nonce,
        });
      } else {
        setFinancesPreset({
          tab: result.financesTab || 'encaissements',
          nonce,
        });
      }
      setActiveTab('finances');
      return;
    }
    setActiveTab(result.targetTab);
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR Manager"
            className="h-16 w-16 mx-auto object-contain rounded-2xl border border-[#DFE0E1] bg-white p-1"
            referrerPolicy="no-referrer"
          />
          <div className="space-y-2">
            <h1 className="text-lg font-bold text-[#202A55] tracking-tight">CAP SAVOIR Manager</h1>
            <div className="flex items-center justify-center gap-2 text-xs text-[#525B76]">
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 rounded-full border-2 border-[#DFE0E1] border-t-[#F47214] animate-spin"
              />
              <span>Vérification sécurisée de la session...</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (isPinLocked) {
    return <PinLockScreen />;
  }

  if (firestoreReady && (!centerSettings || !centerSettings.initialSetupDone)) {
    return <FirstRunWizard />;
  }

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab !== 'finances') setFinancesPreset(null);
          if (tab !== 'eleves') setStudentsPreset(null);
          if (tab !== 'groupes') setGroupsPreset(null);
          if (tab !== 'presences') setAttendancePreset(null);
          if (tab !== 'prospects') setProspectsPreset(null);
          setActiveTab(tab);
        }}
        onOpenSyncModal={() => setSyncModalOpen(true)}
        onOpenApproachingSignals={handleOpenApproachingSignals}
        onNavigateNotification={handleNavigateNotification}
        onGlobalSearchNavigate={handleGlobalSearchNavigate}
      >
        {activeTab === 'accueil' && (
          <DashboardView
            onNavigate={setActiveTab}
            onOpenPaymentForStudent={handleOpenPaymentForStudent}
            onOpenApproachingSignals={handleOpenApproachingSignals}
            onOpenPromises={handleOpenPromises}
            onOpenAttendanceSession={handleOpenAttendanceSession}
            onOpenStudentDossier={handleOpenStudentDossier}
            onOpenConsistencyControl={handleOpenConsistencyControl}
            onOpenExpensesTab={handleOpenExpensesTab}
            onOpenNewStudent={handleOpenNewStudent}
            onOpenUnpaid={handleOpenUnpaid}
            onOpenCycleTracking={handleOpenCycleTracking}
          />
        )}
        {activeTab === 'eleves' && (
          <StudentsView
            onOpenPaymentForStudent={handleOpenPaymentForStudent}
            preset={studentsPreset}
            onConsumePreset={() => setStudentsPreset(null)}
          />
        )}
        {activeTab === 'groupes' && (
          <GroupsView
            preset={groupsPreset}
            onConsumePreset={() => setGroupsPreset(null)}
            onOpenAttendanceSession={handleOpenAttendanceSession}
            onOpenStudentDossier={handleOpenStudentDossier}
          />
        )}
        {activeTab === 'presences' && (
          <AttendanceView
            preset={attendancePreset}
            onConsumePreset={() => setAttendancePreset(null)}
          />
        )}
        {activeTab === 'finances' && (
          <FinancesView
            preset={financesPreset}
            onConsumePreset={() => setFinancesPreset(null)}
          />
        )}
        {activeTab === 'prospects' && (
          <ProspectsView
            preset={prospectsPreset}
            onConsumePreset={() => setProspectsPreset(null)}
          />
        )}
        {activeTab === 'rapports' && <ReportsView />}
        {activeTab === 'parametres' && <SettingsView />}
      </AppShell>

      <SyncConflictModal open={syncModalOpen} onClose={() => setSyncModalOpen(false)} />
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <CapSavoirProvider>
        <CapSavoirWorkspace />
      </CapSavoirProvider>
    </ErrorBoundary>
  );
}
