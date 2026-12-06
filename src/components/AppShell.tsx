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
    <div className="space-y-1">
      <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-white/45">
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
            className={`relative w-full min-h-[42px] flex items-center gap-3 px-3 rounded-lg text-[13.5px] transition duration-150 cursor-pointer ${
              active
                ? 'bg-[#29445F] text-white font-semibold'
                : 'text-white/75 font-medium hover:bg-[#29445F]/55 hover:text-white'
            }`}
          >
            {active && (
              <span
                aria-hidden="true"
                className="w-1 h-5 rounded-full bg-[#F28A45] shrink-0 -ml-1"
              />
            )}
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F28A45]' : 'text-white/60'}`} />
            <span className="flex-1 text-left truncate">{item.label}</span>
            {item.id === 'finances' && approachingCount > 0 && (
              <span
                className="text-[11px] font-bold text-[#F28A45] tabular-nums whitespace-nowrap shrink-0"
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
    <div className="min-h-screen bg-[#F5F4F0] text-[#172B46] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (248px) — #172B46 Navigation Anchor */}
      <aside className="no-print hidden lg:flex lg:w-[248px] lg:flex-col lg:fixed lg:inset-y-0 bg-[#172B46] text-white z-30">
        <div className="px-4 py-4 border-b border-white/10 flex items-center gap-3">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-9 w-9 object-contain rounded-lg bg-white p-0.5 shrink-0"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white tracking-tight truncate">
              {centerSettings?.centerName || 'CAP SAVOIR'}
            </p>
            <p className="text-[11px] text-white/65 truncate">Gestion · Abidjan</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Navigation principale">
          {renderDesktopNavGroup('core', 'Quotidien')}
          {renderDesktopNavGroup('manage', 'Administration')}
        </nav>

        <div className="p-3.5 border-t border-white/10 space-y-3 bg-[#172B46]">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-white/85">
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-[#27856F]" />
                  En ligne
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-[#F28A45]" />
                  Hors ligne
                </>
              )}
            </span>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md cursor-pointer tabular-nums ${
                  conflictCount > 0
                    ? 'bg-rose-500 text-white'
                    : 'bg-[#F28A45] text-[#172B46]'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {pendingCount}
              </button>
            )}
          </div>

          <p className="text-[11px] text-white/65 truncate">{user?.email}</p>

          <div className="flex items-center gap-1.5">
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="cs-btn flex-1 min-h-[38px] border border-white/20 bg-[#29445F] text-xs text-white hover:bg-[#29445F]/80"
              >
                <Lock className="w-3.5 h-3.5" />
                Verrouiller
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="cs-btn flex-1 min-h-[38px] border border-white/20 bg-transparent text-xs text-white/85 hover:bg-white/10"
            >
              <LogOut className="w-3.5 h-3.5" />
              Quitter
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[248px] flex flex-col min-h-screen pb-[64px] lg:pb-0">
        {/* Compact Top Bar: 44px on mobile (+ 50px bottom bar = 94px <= 15% of 667px) */}
        <header className="no-print sticky top-0 z-20 h-[44px] lg:h-14 bg-[#172B46] text-white lg:bg-white lg:text-[#172B46] lg:border-b lg:border-[#172B46]/12 px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 lg:hidden min-w-0">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-6 w-6 object-contain rounded bg-white p-0.5 shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="text-sm font-bold text-white truncate">
              {activeItem?.label || 'CAP SAVOIR'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-[#29445F]">
            <span className="text-[#29445F]/65">{centerSettings?.centerName || 'CAP SAVOIR'}</span>
            <span aria-hidden="true">/</span>
            <span className="font-bold text-[#172B46]">{activeItem?.label}</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <span className="hidden md:inline text-xs text-[#29445F]/75 whitespace-nowrap">
              Abidjan · FCFA
            </span>
            <div className="hidden sm:block">
              <PWAInstallButton variant="compact" />
            </div>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={onOpenSyncModal}
                className={`cs-btn min-h-[44px] lg:min-h-[36px] px-2.5 text-xs tabular-nums ${
                  conflictCount > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-[#F28A45] text-[#172B46]'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                <span>{pendingCount} en attente</span>
              </button>
            )}
            <span
              className={`lg:hidden inline-flex items-center justify-center min-h-[44px] px-2 text-xs font-semibold ${
                isOnline ? 'text-[#DCE8F0]' : 'text-[#F28A45]'
              }`}
              title={isOnline ? 'En ligne' : 'Hors ligne'}
              aria-label={isOnline ? 'En ligne' : 'Hors ligne'}
            >
              {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            </span>
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-white hover:bg-[#29445F] rounded-lg"
                aria-label="Verrouiller"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-3.5 py-4 sm:px-6 sm:py-6 max-w-7xl w-full mx-auto space-y-5">
          {/* Contextual Notices inside scrollable main flow */}
          {(deviceEnrollmentError ||
            backupAlertMessage ||
            approachingCount > 0 ||
            (lastBillingSignal && lastBillingSignal.count > 0)) && (
            <div className="no-print space-y-2.5">
              {deviceEnrollmentError && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-950">
                  <div className="flex items-start sm:items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5 sm:mt-0" />
                    <span>
                      <strong>Appareil non enrôlé côté serveur :</strong> {deviceEnrollmentError}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => enrollCurrentDevice().catch(() => {})}
                    className="self-start sm:self-auto min-h-[36px] px-2 font-bold text-rose-900 underline hover:no-underline shrink-0 cursor-pointer"
                  >
                    Réessayer
                  </button>
                </div>
              )}

              {backupAlertMessage && (
                <div className="rounded-xl border border-[#F28A45]/50 bg-[#F28A45]/12 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#172B46]">
                  <div className="flex items-start sm:items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#172B46] shrink-0 mt-0.5 sm:mt-0" />
                    <span>{backupAlertMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectTab('parametres')}
                    className="self-start sm:self-auto min-h-[36px] font-bold text-[#172B46] underline hover:no-underline shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    Gérer les sauvegardes
                  </button>
                </div>
              )}

              {(approachingCount > 0 || (lastBillingSignal && lastBillingSignal.count > 0)) && (
                <div className="cs-info-box px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-start sm:items-center gap-2">
                    <BellRing className="w-4 h-4 text-[#172B46] shrink-0 mt-0.5 sm:mt-0" />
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
                        className="min-h-[36px] font-bold text-[#172B46] underline hover:no-underline cursor-pointer whitespace-nowrap"
                      >
                        Signaler ({approachingCount})
                      </button>
                    )}
                    {lastBillingSignal && (
                      <button
                        type="button"
                        onClick={dismissBillingSignal}
                        className="min-h-[36px] text-[#29445F] hover:text-[#172B46] font-semibold cursor-pointer"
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

      {/* Mobile Bottom 4-Tab Bar + Plus Sheet (52px + 44px top = 96px <= 15% of 667px) */}
      <nav
        className="no-print lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-[#172B46]/12 shadow-[0_-4px_16px_-6px_rgba(23,43,70,0.12)] z-30 pb-safe"
        aria-label="Navigation mobile"
      >
        <div className="grid grid-cols-5 h-[52px]">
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
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                  active ? 'text-[#172B46]' : 'text-[#29445F]/70'
                }`}
              >
                <div
                  className={`relative px-2.5 py-0.5 rounded-lg transition-colors ${
                    active ? 'bg-[#F28A45]/22 text-[#172B46]' : ''
                  }`}
                >
                  <Icon className={`w-[18px] h-[18px] ${active ? 'text-[#172B46]' : ''}`} />
                  {tabId === 'finances' && approachingCount > 0 && (
                    <span className="absolute -top-1 -right-1.5 rounded bg-[#F28A45] text-[#172B46] text-[9px] font-extrabold px-1 leading-tight tabular-nums">
                      {approachingCount}
                    </span>
                  )}
                </div>
                <span className={`truncate max-w-full px-0.5 ${active ? 'font-bold text-[#172B46]' : ''}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
              moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                ? 'text-[#172B46]'
                : 'text-[#29445F]/70'
            }`}
          >
            <div
              className={`px-2.5 py-0.5 rounded-lg transition-colors ${
                moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                  ? 'bg-[#F28A45]/22 text-[#172B46]'
                  : ''
              }`}
            >
              <MoreHorizontal className="w-[18px] h-[18px]" />
            </div>
            <span className={!MOBILE_PRIMARY_TABS.includes(activeTab) ? 'font-bold text-[#172B46]' : ''}>
              Plus
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile More Bottom Sheet */}
      {moreOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-40 bg-[#172B46]/45 backdrop-blur-xs flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-2xl px-4 pt-2.5 pb-8 space-y-3.5 border-t border-[#172B46]/15 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-[#29445F]/25 rounded-full mx-auto" />
            <div className="flex items-center justify-between pb-2 border-b border-[#172B46]/10">
              <p className="text-sm font-bold text-[#172B46]">Administration & outils</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] rounded-lg"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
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
                    className={`min-h-[72px] flex flex-col items-center justify-center gap-2 p-3 rounded-2xl border text-xs font-bold transition cursor-pointer ${
                      active
                        ? 'bg-[#172B46] text-white border-[#172B46]'
                        : 'bg-[#F5F4F0]/80 text-[#172B46] border-[#172B46]/12 hover:bg-[#DCE8F0]/45'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                        active ? 'bg-[#F28A45] text-[#172B46]' : 'bg-white border border-[#172B46]/10 text-[#172B46]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="pt-1">
              <PWAInstallButton variant="card" />
            </div>
            <button
              type="button"
              onClick={signOutUser}
              className="cs-btn w-full min-h-[44px] mt-1 border border-[#29445F]/25 bg-white text-xs text-[#172B46] hover:bg-[#F5F4F0]"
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
