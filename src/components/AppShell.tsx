import React, { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Users,
  Layers,
  CalendarCheck,
  Wallet,
  UserPlus,
  BarChart3,
  Settings,
  Wifi,
  WifiOff,
  RefreshCw,
  Lock,
  LogOut,
  AlertTriangle,
  MoreHorizontal,
  X,
  BellRing,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { getCurrentAbidjanDate } from '../engine/abidjanDate';
import { isInvoiceApproachingDue, normalizePreBillingLeadDays } from '../engine/billingEngine';
import { PWAInstallButton } from './PWAInstallButton';

export type WorkspaceTab =
  | 'accueil'
  | 'eleves'
  | 'groupes'
  | 'presences'
  | 'finances'
  | 'prospects'
  | 'rapports'
  | 'parametres';

interface NavItem {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'accueil', label: 'Accueil', icon: LayoutDashboard },
  { id: 'eleves', label: 'Élèves', icon: Users },
  { id: 'presences', label: 'Présences', icon: CalendarCheck },
  { id: 'finances', label: 'Finances', icon: Wallet },
  { id: 'groupes', label: 'Groupes', icon: Layers },
  { id: 'prospects', label: 'Prospects', icon: UserPlus },
  { id: 'rapports', label: 'Rapports', icon: BarChart3 },
  { id: 'parametres', label: 'Paramètres', icon: Settings },
];

const MOBILE_PRIMARY_TABS: WorkspaceTab[] = ['accueil', 'eleves', 'presences', 'finances'];

interface AppShellProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenSyncModal: () => void;
  onOpenApproachingSignals?: () => void;
  children: ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onOpenSyncModal,
  onOpenApproachingSignals,
  children,
}) => {
  const {
    user,
    centerSettings,
    invoices,
    lastBillingSignal,
    dismissBillingSignal,
    isOnline,
    offlineQueue,
    isSyncingQueue,
    backupAlertMessage,
    deviceEnrollmentError,
    enrollCurrentDevice,
    pinConfig,
    lockAppNow,
    signOutUser,
  } = useCapSavoir();
  const [moreOpen, setMoreOpen] = useState(false);

  const today = getCurrentAbidjanDate();
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);
  const approachingCount = invoices.filter((inv) => isInvoiceApproachingDue(inv, today)).length;
  const conflictCount = offlineQueue.filter((o) => o.status === 'conflict').length;
  const pendingCount = offlineQueue.length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (260px) */}
      <aside className="no-print hidden lg:flex lg:w-[260px] lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="px-5 py-5 border-b border-slate-100 flex items-center gap-3">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-11 w-auto object-contain rounded"
          />
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-[#0B254E] truncate">
              {centerSettings?.centerName || 'CAP SAVOIR'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">MANAGER · Abidjan</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-[#0B254E] text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-[#0B254E]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F26B0A]' : 'text-slate-500'}`} />
                <span className="flex-1 text-left">{item.label}</span>
                {item.id === 'finances' && approachingCount > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums whitespace-nowrap shrink-0 ${
                      active ? 'bg-[#F26B0A] text-white' : 'bg-amber-100 text-amber-900'
                    }`}
                    title={`Échéances à ${leadDays} jour(s) de la fin de cycle à signaler aux parents`}
                  >
                    J-{leadDays} · {approachingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-2.5">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="flex items-center gap-1.5 font-medium">
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                  Connecté
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                  Mode hors ligne
                </>
              )}
            </span>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md cursor-pointer ${
                  conflictCount > 0
                    ? 'bg-red-100 text-red-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {pendingCount}
              </button>
            )}
          </div>

          <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>

          <div className="flex items-center gap-2">
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Verrouiller
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Quitter
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[260px] flex flex-col min-h-screen pb-20 lg:pb-0">
        {/* Top Mobile Bar + Contextual Alerts */}
        <header className="no-print sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-9 w-auto object-contain rounded"
            />
            <span className="text-sm font-bold text-[#0B254E] truncate">
              {NAV_ITEMS.find((i) => i.id === activeTab)?.label || 'CAP SAVOIR'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#0B254E]">
              {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
            </span>
            <span>·</span>
            <span>Africa/Abidjan (GMT) · FCFA</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="compact" />
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                  conflictCount > 0
                    ? 'bg-red-100 text-red-800 border border-red-200'
                    : 'bg-amber-50 text-amber-900 border border-amber-200'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                <span>{pendingCount} en attente</span>
              </button>
            )}
            <span
              className={`lg:hidden inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg ${
                isOnline ? 'text-emerald-700 bg-emerald-50' : 'text-amber-800 bg-amber-50'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            </span>
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700"
                aria-label="Verrouiller"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* Device enrollment server error banner (e.g. missing DEVICE_SESSION_SECRET in Cloudflare) */}
        {deviceEnrollmentError && (
          <div className="no-print mx-4 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-900">
            <div className="flex items-start sm:items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong>Appareil non enrôlé côté serveur :</strong> {deviceEnrollmentError}
              </span>
            </div>
            <button
              type="button"
              onClick={() => enrollCurrentDevice().catch(() => {})}
              className="self-start sm:self-auto font-semibold text-red-900 underline hover:no-underline shrink-0 cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        )}

        {/* Backup alert banner if today's Drive backup failed or missing */}
        {backupAlertMessage && (
          <div className="no-print mx-4 mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-start sm:items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
              <span>{backupAlertMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('parametres')}
              className="self-start sm:self-auto font-semibold text-[#0B254E] underline hover:no-underline shrink-0 cursor-pointer"
            >
              Gérer les sauvegardes
            </button>
          </div>
        )}

        {/* Signal J-5 : échéances créées 5 jours avant fin de cycle */}
        {(approachingCount > 0 || (lastBillingSignal && lastBillingSignal.count > 0)) && (
          <div className="no-print mx-4 mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-start sm:items-center gap-2">
              <BellRing className="w-4 h-4 text-[#F26B0A] shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong>Signal échéance (J-{leadDays}) :</strong>{' '}
                {lastBillingSignal && lastBillingSignal.count > 0
                  ? `${lastBillingSignal.count} nouvelle(s) échéance(s) créée(s) aujourd’hui à ${leadDays} jour(s) de la fin de cycle. `
                  : ''}
                {approachingCount > 0
                  ? `${approachingCount} échéance(s) en fenêtre de pré-alerte à signaler aux parents avant la fin de cycle.`
                  : ''}
              </span>
            </div>
            <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
              {approachingCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenApproachingSignals ? onOpenApproachingSignals() : onSelectTab('finances')
                  }
                  className="font-bold text-[#0B254E] underline hover:no-underline cursor-pointer"
                >
                  Signaler aux parents ({approachingCount})
                </button>
              )}
              {lastBillingSignal && (
                <button
                  type="button"
                  onClick={dismissBillingSignal}
                  className="text-amber-800 hover:text-amber-950 font-semibold cursor-pointer"
                >
                  Fermer
                </button>
              )}
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {/* Mobile Bottom 4-Tab Bar + Plus Drawer */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30 pb-safe">
        <div className="grid grid-cols-5 h-16">
          {MOBILE_PRIMARY_TABS.map((tabId) => {
            const item = NAV_ITEMS.find((i) => i.id === tabId)!;
            const Icon = item.icon;
            const active = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => {
                  onSelectTab(tabId);
                  setMoreOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  active ? 'text-[#0B254E]' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className={`w-5 h-5 ${active ? 'text-[#F26B0A]' : ''}`} />
                  {tabId === 'finances' && approachingCount > 0 && (
                    <span className="absolute -top-1 -right-2 rounded-sm bg-[#F26B0A] text-white text-[9px] font-bold px-1 leading-tight tabular-nums">
                      {approachingCount}
                    </span>
                  )}
                </div>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
              moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                ? 'text-[#0B254E]'
                : 'text-slate-500'
            }`}
          >
            <MoreHorizontal className="w-5 h-5" />
            <span>Plus</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Drawer */}
      {moreOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs flex items-end">
          <div className="w-full bg-white rounded-t-2xl p-5 pb-8 space-y-3 border-t border-slate-200">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <p className="text-sm font-bold text-[#0B254E]">Autres espaces</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="p-2 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {NAV_ITEMS.filter((i) => !MOBILE_PRIMARY_TABS.includes(i.id)).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMoreOpen(false);
                    }}
                    className={`min-h-[48px] flex items-center gap-2.5 px-3.5 rounded-xl border text-sm font-semibold ${
                      active
                        ? 'bg-[#0B254E] text-white border-[#0B254E]'
                        : 'bg-slate-50 text-slate-800 border-slate-200'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? 'text-[#F26B0A]' : 'text-slate-500'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={signOutUser}
              className="w-full min-h-[44px] mt-2 flex items-center justify-center gap-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              <LogOut className="w-4 h-4" />
              Déconnexion ({user?.email})
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
