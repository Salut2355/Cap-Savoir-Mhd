import React, { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CapSavoirProvider, useCapSavoir } from './context/CapSavoirContext';
import { AuthGate, PinLockScreen } from './components/AuthGate';
import { FirstRunWizard } from './components/FirstRunWizard';
import { AppShell, type WorkspaceTab } from './components/AppShell';
import { SyncConflictModal } from './components/SyncConflictModal';
import { DashboardView } from './views/DashboardView';
import { StudentsView, type StudentsPreset } from './views/StudentsView';
import { GroupsView } from './views/GroupsView';
import { AttendanceView, type AttendancePreset } from './views/AttendanceView';
import { FinancesView, type FinancesPreset } from './views/FinancesView';
import { ProspectsView, type ProspectsPreset } from './views/ProspectsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import type { GlobalSearchResult } from './engine/globalSearch';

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

  const handleGlobalSearchNavigate = (result: GlobalSearchResult) => {
    const nonce = Date.now();
    if (result.targetTab === 'eleves') {
      setStudentsPreset({ studentId: result.entityId, scope: 'tous', nonce });
      setActiveTab('eleves');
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
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-16 w-auto mx-auto object-contain rounded-xl border border-[#172B46]/15 bg-white p-1"
          />
          <p className="text-sm font-semibold text-[#172B46]">Vérification sécurisée de la session...</p>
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
          if (tab !== 'presences') setAttendancePreset(null);
          if (tab !== 'prospects') setProspectsPreset(null);
          setActiveTab(tab);
        }}
        onOpenSyncModal={() => setSyncModalOpen(true)}
        onOpenApproachingSignals={handleOpenApproachingSignals}
        onOpenAttendanceSession={handleOpenAttendanceSession}
        onGlobalSearchNavigate={handleGlobalSearchNavigate}
      >
        {activeTab === 'accueil' && (
          <DashboardView
            onNavigate={setActiveTab}
            onOpenPaymentForStudent={handleOpenPaymentForStudent}
            onOpenApproachingSignals={handleOpenApproachingSignals}
            onOpenPromises={handleOpenPromises}
            onOpenAttendanceSession={handleOpenAttendanceSession}
          />
        )}
        {activeTab === 'eleves' && (
          <StudentsView
            onOpenPaymentForStudent={handleOpenPaymentForStudent}
            preset={studentsPreset}
            onConsumePreset={() => setStudentsPreset(null)}
          />
        )}
        {activeTab === 'groupes' && <GroupsView />}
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
