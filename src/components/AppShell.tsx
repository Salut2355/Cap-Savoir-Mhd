import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Users,
  Layers,
  CalendarCheck,
  CalendarClock,
  Wallet,
  UserPlus,
  BarChart3,
  Settings,
  Wifi,
  WifiOff,
  RefreshCw,
  Lock,
  LogOut,
  MoreHorizontal,
  X,
  Bell,
  BellRing,
  Search,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  formatAbidjanHeaderClock,
  getCurrentAbidjanDate,
  syncServerAbidjanTime,
} from '../engine/abidjanDate';
import { isInvoiceApproachingDue, normalizePreBillingLeadDays } from '../engine/billingEngine';
import { findUnmarkedSessionsForDate } from '../engine/groupEngine';
import { buildSmartNotifications, type SmartNotification } from '../engine/notificationsEngine';
import type { GlobalSearchResult } from '../engine/globalSearch';
import { GlobalSearchModal } from './GlobalSearchModal';
import { PWAInstallButton } from './PWAInstallButton';
import { BannerAlert } from './ui/BannerAlert';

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
  onNavigateNotification?: (notification: SmartNotification) => void;
  onGlobalSearchNavigate?: (result: GlobalSearchResult) => void;
  children: ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onOpenSyncModal,
  onOpenApproachingSignals,
  onNavigateNotification,
  onGlobalSearchNavigate,
  children,
}) => {
  const {
    user,
    centerSettings,
    students,
    groups,
    groupSeats,
    groupScheduleHistory,
    sessions,
    attendances,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    cashClosings,
    paymentPromises,
    financialAdjustments,
    prospects,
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [clockText, setClockText] = useState(() => formatAbidjanHeaderClock());

  useEffect(() => {
    let active = true;
    const doSync = () => {
      void syncServerAbidjanTime().then((ok) => {
        if (ok && active) {
          setClockText(formatAbidjanHeaderClock());
        }
      });
    };
    doSync();
    const onOnline = () => doSync();
    window.addEventListener('online', onOnline);
    const syncTimer = window.setInterval(doSync, 300_000);
    const clockTimer = window.setInterval(() => {
      if (active) setClockText(formatAbidjanHeaderClock());
    }, 30_000);

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.clearInterval(syncTimer);
      window.clearInterval(clockTimer);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const today = getCurrentAbidjanDate();
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);
  const approachingCount = invoices.filter((inv) => isInvoiceApproachingDue(inv, today)).length;
  const unmarkedToday = useMemo(
    () =>
      findUnmarkedSessionsForDate({
        date: today,
        groups,
        groupScheduleHistory,
        sessions,
        attendances,
        students,
      }),
    [today, groups, groupScheduleHistory, sessions, attendances, students]
  );

  const notificationsSummary = useMemo(
    () =>
      buildSmartNotifications({
        today,
        centerSettings,
        students,
        groups,
        groupSeats,
        groupScheduleHistory,
        sessions,
        attendances,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        cashClosings,
        paymentPromises,
        financialAdjustments,
        prospects,
        offlineQueue,
      }),
    [
      today,
      centerSettings,
      students,
      groups,
      groupSeats,
      groupScheduleHistory,
      sessions,
      attendances,
      invoices,
      payments,
      paymentAllocations,
      refunds,
      cashClosings,
      paymentPromises,
      financialAdjustments,
      prospects,
      offlineQueue,
    ]
  );

  const conflictCount = offlineQueue.filter((o) => o.status === 'conflict').length;
  const pendingCount = offlineQueue.length;
  const activeItem = NAV_ITEMS.find((i) => i.id === activeTab);

  const handleClickNotification = (n: SmartNotification) => {
    setNotifOpen(false);
    if (n.openSyncModal) {
      onOpenSyncModal();
      return;
    }
    if (onNavigateNotification) {
      onNavigateNotification(n);
      return;
    }
    onSelectTab(n.targetTab);
  };

  const renderDesktopNavGroup = (section: 'core' | 'manage', heading: string) => (
    <div className="space-y-1">
      <p className="px-3 pb-1 text-xs font-semibold text-white/50">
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
            {item.id === 'presences' && unmarkedToday.length > 0 && (
              <span
                className="text-[11px] font-bold text-[#F28A45] tabular-nums whitespace-nowrap shrink-0"
                title={`${unmarkedToday.length} séance(s) à pointer aujourd’hui`}
              >
                {unmarkedToday.length} à pointer
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172B46] flex flex-col lg:flex-row">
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
            <p className="text-[11px] text-white/65 truncate tabular-nums">{clockText}</p>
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
            {pendingCount > 0 ? (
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
            ) : (
              <span className="text-[11px] font-semibold text-[#27856F]">Synchronisé</span>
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
        {/* Compact Top Bar: 44px on mobile (+ 52px bottom bar = 96px <= 15% of 667px) */}
        <header className="no-print sticky top-0 z-20 h-[44px] lg:h-14 bg-white/95 backdrop-blur-md text-[#172B46] border-b border-slate-200/80 px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 lg:hidden min-w-0">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-7 w-7 object-contain rounded-lg border border-slate-200/80 bg-white p-0.5 shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="text-sm font-extrabold text-[#172B46] tracking-tight truncate">
              {activeItem?.label || 'CAP SAVOIR'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-[#29445F]">
            <span className="text-[#29445F]/70">{centerSettings?.centerName || 'CAP SAVOIR'}</span>
            <span aria-hidden="true">/</span>
            <span className="font-bold text-[#172B46]">{activeItem?.label}</span>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <span className="hidden xl:inline text-xs text-[#29445F]/80 whitespace-nowrap tabular-nums">
              {clockText} · FCFA
            </span>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Recherche globale (Ctrl+K)"
              title="Recherche globale (Ctrl+K)"
              className="min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-[36px] lg:px-3 rounded-lg border border-transparent lg:border-slate-200/90 lg:bg-slate-50/90 inline-flex items-center justify-center gap-2 text-xs font-semibold text-[#172B46] hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 text-[#29445F]" />
              <span className="hidden lg:inline">Rechercher</span>
              <kbd className="hidden lg:inline text-[10px] font-mono text-[#29445F]/75">⌘K</kbd>
            </button>
            <div className="hidden sm:block">
              <PWAInstallButton variant="compact" />
            </div>

            {/* Unified Deduplicated Notification Center */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Centre de notifications (${notificationsSummary.totalCount})`}
                title="Centre de notifications"
                className="relative min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-[36px] lg:px-2.5 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#172B46] hover:bg-slate-100 transition-colors cursor-pointer tabular-nums"
              >
                <Bell
                  className={`w-4 h-4 ${
                    notificationsSummary.urgentCount > 0 ? 'text-[#c85e1b]' : 'text-[#29445F]'
                  }`}
                />
                <span className="hidden lg:inline">Alertes</span>
                {notificationsSummary.totalCount > 0 && (
                  <span
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-extrabold leading-none ${
                      notificationsSummary.urgentCount > 0
                        ? 'bg-[#F28A45] text-[#172B46]'
                        : 'bg-[#EEF4F8] border border-[#172B46]/20 text-[#172B46]'
                    }`}
                  >
                    {notificationsSummary.totalCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30 bg-[#172B46]/25 lg:bg-transparent"
                    onClick={() => setNotifOpen(false)}
                  />
                  <div className="fixed inset-x-3 top-[50px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[390px] max-h-[75vh] bg-white rounded-2xl border border-[#172B46]/15 shadow-xl z-40 flex flex-col overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-[#F7F8FA]">
                      <div>
                        <p className="text-sm font-extrabold text-[#172B46]">
                          Centre de notifications
                        </p>
                        <p className="text-[11px] text-[#29445F] tabular-nums">
                          {notificationsSummary.totalCount === 0
                            ? 'Aucune alerte active'
                            : `${notificationsSummary.totalCount} alerte(s) dédupliquée(s)${
                                notificationsSummary.urgentCount > 0
                                  ? ` · ${notificationsSummary.urgentCount} prioritaire(s)`
                                  : ''
                              }`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        aria-label="Fermer les notifications"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#29445F] hover:bg-slate-200/70"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="overflow-y-auto divide-y divide-slate-100">
                      {notificationsSummary.items.length === 0 ? (
                        <div className="p-6 text-center space-y-1.5">
                          <CheckCircle2 className="w-6 h-6 text-[#27856F] mx-auto" />
                          <p className="text-xs font-bold text-[#172B46]">Tout est en ordre</p>
                          <p className="text-[11px] text-[#29445F]">
                            Aucune séance non pointée, relance urgente ou anomalie détectée.
                          </p>
                        </div>
                      ) : (
                        notificationsSummary.items.map((n) => (
                          <button
                            key={n.eventKey}
                            type="button"
                            onClick={() => handleClickNotification(n)}
                            className="w-full text-left px-4 py-3 flex items-start justify-between gap-3 hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                  n.priority === 'urgent'
                                    ? 'bg-[#F28A45]/20 text-[#c85e1b]'
                                    : n.priority === 'action'
                                      ? 'bg-[#EEF4F8] text-[#172B46]'
                                      : 'bg-slate-100 text-[#29445F]'
                                }`}
                              >
                                {n.kind === 'coherence' || n.kind === 'sync_hors_ligne' ? (
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                ) : n.kind === 'seance_non_pointee' ? (
                                  <CalendarClock className="w-3.5 h-3.5" />
                                ) : (
                                  <BellRing className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#172B46] truncate">
                                  {n.title}
                                </p>
                                <p className="text-[11px] text-[#29445F] mt-0.5 line-clamp-2">
                                  {n.description}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#29445F]/70 shrink-0 mt-1" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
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
                <span className="hidden sm:inline">{pendingCount} en attente</span>
                <span className="sm:hidden">{pendingCount}</span>
              </button>
            )}
            <span
              className={`lg:hidden inline-flex items-center justify-center min-h-[44px] px-1.5 text-xs font-semibold ${
                isOnline ? 'text-[#27856F]' : 'text-[#F28A45]'
              }`}
              title={isOnline ? 'En ligne · Synchronisé' : 'Hors ligne'}
              aria-label={isOnline ? 'En ligne' : 'Hors ligne'}
            >
              {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
            </span>
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-[#172B46] hover:bg-slate-100 rounded-lg"
                aria-label="Verrouiller"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-3.5 py-4 sm:px-6 sm:py-6 max-w-7xl w-full mx-auto space-y-5">
          {/* Critical System Notices only */}
          {(deviceEnrollmentError ||
            backupAlertMessage ||
            (lastBillingSignal && lastBillingSignal.count > 0)) && (
            <div className="no-print space-y-2.5">
              {deviceEnrollmentError && (
                <BannerAlert
                  tone="danger"
                  action={
                    <button
                      type="button"
                      onClick={() => enrollCurrentDevice().catch(() => {})}
                      className="min-h-[36px] px-2 text-xs font-bold text-rose-900 underline hover:no-underline cursor-pointer"
                    >
                      Réessayer
                    </button>
                  }
                >
                  <strong>Appareil non autorisé :</strong> {deviceEnrollmentError}
                </BannerAlert>
              )}

              {backupAlertMessage && (
                <BannerAlert
                  tone="warning"
                  action={
                    <button
                      type="button"
                      onClick={() => onSelectTab('parametres')}
                      className="min-h-[36px] text-xs font-bold text-[#172B46] underline hover:no-underline cursor-pointer whitespace-nowrap"
                    >
                      Gérer les sauvegardes
                    </button>
                  }
                >
                  {backupAlertMessage}
                </BannerAlert>
              )}

              {lastBillingSignal && lastBillingSignal.count > 0 && (
                <BannerAlert
                  tone="info"
                  onClose={dismissBillingSignal}
                  action={
                    approachingCount > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenApproachingSignals
                            ? onOpenApproachingSignals()
                            : onSelectTab('finances')
                        }
                        className="min-h-[36px] text-xs font-bold text-[#172B46] underline hover:no-underline cursor-pointer whitespace-nowrap"
                      >
                        Voir ({approachingCount})
                      </button>
                    ) : undefined
                  }
                >
                  <strong>Échéances générées :</strong> {lastBillingSignal.count} nouvelle(s)
                  échéance(s) J-{leadDays} créée(s) aujourd’hui.
                </BannerAlert>
              )}
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Bottom 4-Tab Bar + Plus Sheet (52px + 44px top = 96px <= 15% of 667px) */}
      <nav
        className="no-print lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_20px_-8px_rgba(15,23,42,0.12)] z-30 pb-safe"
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
                className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors cursor-pointer ${
                  active ? 'text-[#172B46] font-bold' : 'text-slate-500 font-medium'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#F28A45]"
                  />
                )}
                <div className="relative">
                  <Icon className={`w-[19px] h-[19px] ${active ? 'text-[#F28A45]' : 'text-slate-500'}`} />
                  {tabId === 'finances' && approachingCount > 0 && (
                    <span className="absolute -top-1 -right-2 rounded bg-[#F28A45] text-[#172B46] text-[9px] font-extrabold px-1 leading-tight tabular-nums">
                      {approachingCount}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-full px-0.5">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors cursor-pointer ${
              moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                ? 'text-[#172B46] font-bold'
                : 'text-slate-500 font-medium'
            }`}
          >
            {(moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)) && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[3px] rounded-b-full bg-[#F28A45]"
              />
            )}
            <MoreHorizontal
              className={`w-[19px] h-[19px] ${
                moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab) ? 'text-[#F28A45]' : 'text-slate-500'
              }`}
            />
            <span>Plus</span>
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
            <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto" />
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <p className="text-sm font-bold text-[#172B46]">Administration & outils</p>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:bg-slate-100 rounded-xl"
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
                    className={`min-h-[82px] flex flex-col items-center justify-center gap-2 p-3 rounded-2xl border text-[13px] font-bold transition cursor-pointer ${
                      active
                        ? 'bg-[#172B46] text-white border-[#172B46]'
                        : 'bg-white text-[#172B46] border-slate-200/90 hover:border-[#172B46]/30 hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                        active ? 'bg-[#F28A45] text-[#172B46]' : 'bg-[#EEF4F8] text-[#172B46]'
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
              className="cs-btn-secondary w-full min-h-[44px] mt-1 text-[13px]"
            >
              <LogOut className="w-4 h-4" />
              Déconnexion ({user?.email})
            </button>
          </div>
        </div>
      )}

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectResult={(result) => {
          if (onGlobalSearchNavigate) {
            onGlobalSearchNavigate(result);
          } else {
            onSelectTab(result.targetTab);
          }
        }}
      />
    </div>
  );
};
