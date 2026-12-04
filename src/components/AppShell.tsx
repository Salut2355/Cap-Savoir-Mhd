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
  section: 'core' | 'manage';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'accueil', label: 'Accueil', section: 'core', icon: LayoutDashboard },
  { id: 'eleves', label: 'Élèves', section: 'core', icon: Users },
  { id: 'presences', label: 'Présences', section: 'core', icon: CalendarCheck },
  { id: 'finances', label: 'Finances', section: 'core', icon: Wallet },
  { id: 'groupes', label: 'Groupes', section: 'manage', icon: Layers },
  { id: 'prospects', label: 'Prospects', section: 'manage', icon: UserPlus },
  { id: 'rapports', label: 'Rapports', section: 'manage', icon: BarChart3 },
  { id: 'parametres', label: 'Paramètres', section: 'manage', icon: Settings },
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
  const activeItem = NAV_ITEMS.find((i) => i.id === activeTab);

  const renderDesktopNavGroup = (section: 'core' | 'manage', heading: string) => (
    <div className="space-y-0.5">
      <p className="px-3 pb-1.5 text-[11px] font-semibold text-slate-400">
        {heading}
      </p>
      {NAV_ITEMS.filter((i) => i.section === section).map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`w-full min-h-[40px] flex items-center gap-3 px-3 rounded-lg text-[13.5px] transition duration-150 cursor-pointer ${
              active
                ? 'bg-[#0F5E59]/10 text-[#0F5E59] font-semibold'
                : 'text-slate-600 font-medium hover:bg-slate-100/80 hover:text-slate-900'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#0F5E59]' : 'text-slate-400'}`} />
            <span className="flex-1 text-left truncate">{item.label}</span>
            {item.id === 'finances' && approachingCount > 0 && (
              <span
                className="text-[11px] font-semibold text-amber-700 tabular-nums whitespace-nowrap shrink-0"
                title={`Échéances à ${leadDays} jour(s) de la fin de cycle à signaler aux parents`}
              >
                J-{leadDays} · {approachingCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F8FA] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (248px) */}
      <aside className="no-print hidden lg:flex lg:w-[248px] lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200/90 z-30">
        <div className="px-4 py-4 border-b border-slate-100 flex items-center gap-3">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-9 w-9 object-contain rounded-lg border border-slate-200/80 bg-white p-0.5 shrink-0"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 tracking-tight truncate">
              {centerSettings?.centerName || 'CAP SAVOIR'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">Espace gestion · Abidjan</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {renderDesktopNavGroup('core', 'Quotidien')}
          {renderDesktopNavGroup('manage', 'Administration')}
        </nav>

        <div className="p-3.5 border-t border-slate-100 space-y-3 bg-slate-50/40">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-600">
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-700" />
                  En ligne
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-700" />
                  Hors ligne
                </>
              )}
            </span>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md cursor-pointer ${
                  conflictCount > 0
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {pendingCount}
              </button>
            )}
          </div>

          <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>

          <div className="flex items-center gap-1.5">
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="cs-btn flex-1 min-h-[36px] border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
              >
                <Lock className="w-3.5 h-3.5" />
                Verrouiller
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="cs-btn flex-1 min-h-[36px] border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              Quitter
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[248px] flex flex-col min-h-screen pb-[68px] lg:pb-0">
        {/* Sleek Top Bar */}
        <header className="no-print sticky top-0 z-20 h-[52px] lg:h-14 bg-white/95 backdrop-blur-md border-b border-slate-200/85 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-7 w-7 object-contain rounded border border-slate-200 bg-white shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="text-sm font-bold text-slate-900 truncate">
              {activeItem?.label || 'CAP SAVOIR'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500">
            <span className="text-slate-400">CAP SAVOIR</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900">{activeItem?.label}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline text-xs text-slate-400 whitespace-nowrap">
              Abidjan · FCFA
            </span>
            <PWAInstallButton variant="compact" />
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`cs-btn min-h-[36px] px-2.5 text-xs ${
                  conflictCount > 0
                    ? 'bg-rose-50 text-rose-800 border border-rose-200'
                    : 'bg-amber-50 text-amber-900 border border-amber-200'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                <span>{pendingCount} en attente</span>
              </button>
            )}
            <span
              className={`lg:hidden inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md ${
                isOnline ? 'text-emerald-800 bg-emerald-50' : 'text-amber-800 bg-amber-50'
              }`}
              title={isOnline ? 'En ligne' : 'Hors ligne'}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            </span>
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-700"
                aria-label="Verrouiller"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6 max-w-7xl w-full mx-auto space-y-5">
          {/* Contextual Notices inside scrollable main flow (keeps sticky bar minimal on mobile) */}
          {(deviceEnrollmentError ||
            backupAlertMessage ||
            approachingCount > 0 ||
            (lastBillingSignal && lastBillingSignal.count > 0)) && (
            <div className="no-print space-y-2">
              {deviceEnrollmentError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900">
                  <div className="flex items-start sm:items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5 sm:mt-0" />
                    <span>
                      <strong>Appareil non enrôlé côté serveur :</strong> {deviceEnrollmentError}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => enrollCurrentDevice().catch(() => {})}
                    className="self-start sm:self-auto font-semibold text-rose-900 underline hover:no-underline shrink-0 cursor-pointer"
                  >
                    Réessayer
                  </button>
                </div>
              )}

              {backupAlertMessage && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/85 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
                  <div className="flex items-start sm:items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
                    <span>{backupAlertMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectTab('parametres')}
                    className="self-start sm:self-auto font-semibold text-[#0F5E59] underline hover:no-underline shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    Gérer les sauvegardes
                  </button>
                </div>
              )}

              {(approachingCount > 0 || (lastBillingSignal && lastBillingSignal.count > 0)) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/75 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
                  <div className="flex items-start sm:items-center gap-2">
                    <BellRing className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
                    <span>
                      <strong>Pré-alerte J-{leadDays} :</strong>{' '}
                      {lastBillingSignal && lastBillingSignal.count > 0
                        ? `${lastBillingSignal.count} échéance(s) générée(s) aujourd’hui. `
                        : ''}
                      {approachingCount > 0
                        ? `${approachingCount} échéance(s) à signaler aux parents avant la fin de cycle.`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
                    {approachingCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenApproachingSignals
                            ? onOpenApproachingSignals()
                            : onSelectTab('finances')
                        }
                        className="font-semibold text-[#0F5E59] underline hover:no-underline cursor-pointer whitespace-nowrap"
                      >
                        Signaler ({approachingCount})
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
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Bottom 4-Tab Bar + Plus Sheet */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-slate-200/90 z-30 pb-safe">
        <div className="grid grid-cols-5 h-[58px]">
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
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#0F5E59]' : 'text-slate-500'
                }`}
              >
                {active && (
                  <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#0F5E59]" />
                )}
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tabId === 'finances' && approachingCount > 0 && (
                    <span className="absolute -top-1 -right-2 rounded bg-amber-600 text-white text-[9px] font-bold px-1 leading-tight tabular-nums">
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
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
              moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                ? 'text-[#0F5E59]'
                : 'text-slate-500'
            }`}
          >
            {!MOBILE_PRIMARY_TABS.includes(activeTab) && (
              <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#0F5E59]" />
            )}
            <MoreHorizontal className="w-5 h-5" />
            <span>Plus</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Bottom Sheet */}
      {moreOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-2xl px-5 pt-2.5 pb-8 space-y-3.5 border-t border-slate-200 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto" />
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <p className="text-sm font-bold text-slate-900">Administration & outils</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 rounded-lg"
                aria-label="Fermer"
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
                    className={`min-h-[48px] flex items-center gap-2.5 px-3.5 rounded-xl border text-sm font-semibold transition ${
                      active
                        ? 'bg-[#0F5E59]/10 text-[#0F5E59] border-[#0F5E59]/30'
                        : 'bg-slate-50 text-slate-800 border-slate-200/80'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? 'text-[#0F5E59]' : 'text-slate-500'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={signOutUser}
              className="cs-btn w-full min-h-[44px] mt-1 border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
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
