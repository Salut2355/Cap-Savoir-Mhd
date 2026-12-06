import React, { Suspense, lazy, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CapSavoirProvider, useCapSavoir } from './context/CapSavoirContext';
import { AuthGate, PinLockScreen } from './components/AuthGate';
import { FirstRunWizard } from './components/FirstRunWizard';
import { AppShell, type WorkspaceTab } from './components/AppShell';
import { SyncConflictModal } from './components/SyncConflictModal';

const DashboardView = lazy(() => import('./views/DashboardView').then((m) => ({ default: m.DashboardView })));
const StudentsView = lazy(() => import('./views/StudentsView').then((m) => ({ default: m.StudentsView })));
const GroupsView = lazy(() => import('./views/GroupsView').then((m) => ({ default: m.GroupsView })));
const AttendanceView = lazy(() => import('./views/AttendanceView').then((m) => ({ default: m.AttendanceView })));
const FinancesView = lazy(() => import('./views/FinancesView').then((m) => ({ default: m.FinancesView })));
const ProspectsView = lazy(() => import('./views/ProspectsView').then((m) => ({ default: m.ProspectsView })));
const ReportsView = lazy(() => import('./views/ReportsView').then((m) => ({ default: m.ReportsView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));

const ViewFallback: React.FC = () => (
  <div className="cs-panel p-8 text-center text-sm text-[#29445F]">
    Chargement du module...
  </div>
);

const CapSavoirWorkspace: React.FC = () => {
  const {
    user,
    authLoading,
    isPinLocked,
    centerSettings,
    firestoreReady,
  } = useCapSavoir();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('accueil');
  const [financesPreset, setFinancesPreset] = useState<{
    tab?: 'encaissements' | 'echeances';
    unpaidFilter?: 'tous' | 'a_signaler' | 'en_retard' | 'suspendus';
    studentId?: string | null;
    nonce: number;
  } | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);

  const handleOpenPaymentForStudent = (studentId: string) => {
    setFinancesPreset({ tab: 'encaissements', studentId, nonce: Date.now() });
    setActiveTab('finances');
  };

  const handleOpenApproachingSignals = () => {
    setFinancesPreset({ tab: 'echeances', unpaidFilter: 'a_signaler', nonce: Date.now() });
    setActiveTab('finances');
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F5F4F0] flex items-center justify-center p-6">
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
          if (tab !== 'finances') {
            setFinancesPreset(null);
          }
          setActiveTab(tab);
        }}
        onOpenSyncModal={() => setSyncModalOpen(true)}
        onOpenApproachingSignals={handleOpenApproachingSignals}
      >
        <Suspense fallback={<ViewFallback />}>
          {activeTab === 'accueil' && (
            <DashboardView
              onNavigate={setActiveTab}
              onOpenPaymentForStudent={handleOpenPaymentForStudent}
              onOpenApproachingSignals={handleOpenApproachingSignals}
            />
          )}
          {activeTab === 'eleves' && (
            <StudentsView onOpenPaymentForStudent={handleOpenPaymentForStudent} />
          )}
          {activeTab === 'groupes' && <GroupsView />}
          {activeTab === 'presences' && <AttendanceView />}
          {activeTab === 'finances' && (
            <FinancesView
              preset={financesPreset}
              onConsumePreset={() => setFinancesPreset(null)}
            />
          )}
          {activeTab === 'prospects' && <ProspectsView />}
          {activeTab === 'rapports' && <ReportsView />}
          {activeTab === 'parametres' && <SettingsView />}
        </Suspense>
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
