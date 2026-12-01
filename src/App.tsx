import React, { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CapSavoirProvider, useCapSavoir } from './context/CapSavoirContext';
import { AuthGate, PinLockScreen } from './components/AuthGate';
import { FirstRunWizard } from './components/FirstRunWizard';
import { AppShell, type WorkspaceTab } from './components/AppShell';
import { SyncConflictModal } from './components/SyncConflictModal';
import { DashboardView } from './views/DashboardView';
import { StudentsView } from './views/StudentsView';
import { GroupsView } from './views/GroupsView';
import { AttendanceView } from './views/AttendanceView';
import { FinancesView } from './views/FinancesView';
import { ProspectsView } from './views/ProspectsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';

const CapSavoirWorkspace: React.FC = () => {
  const {
    user,
    authLoading,
    isPinLocked,
    centerSettings,
    firestoreReady,
  } = useCapSavoir();

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('accueil');
  const [syncModalOpen, setSyncModalOpen] = useState(false);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-16 w-auto mx-auto object-contain rounded-lg"
          />
          <p className="text-sm font-medium text-slate-600">Vérification sécurisée de la session...</p>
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
        onSelectTab={setActiveTab}
        onOpenSyncModal={() => setSyncModalOpen(true)}
      >
        {activeTab === 'accueil' && <DashboardView onNavigate={setActiveTab} />}
        {activeTab === 'eleves' && <StudentsView />}
        {activeTab === 'groupes' && <GroupsView />}
        {activeTab === 'presences' && <AttendanceView />}
        {activeTab === 'finances' && <FinancesView />}
        {activeTab === 'prospects' && <ProspectsView />}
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
