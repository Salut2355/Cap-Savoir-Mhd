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
  description?: string;
  section: 'core' | 'manage';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'accueil', label: 'Accueil', section: 'core', icon: LayoutDashboard },
  { id: 'eleves', label: 'Élèves', section: 'core', icon: Users },
  { id: 'presences', label: 'Présences', section: 'core', icon: CalendarCheck },
  { id: 'finances', label: 'Finances', section: 'core', icon: Wallet },
  { id: 'groupes', label: 'Groupes', description: 'Horaires, planning, fermetures', section: 'manage', icon: Layers },
  { id: 'prospects', label: 'Prospects', description: 'Suivi et inscriptions', section: 'manage', icon: UserPlus },
  { id: 'rapports', label: 'Rapports', description: 'Synthèses et exports', section: 'manage', icon: BarChart3 },
  { id: 'parametres', label: 'Paramètres', description: 'Centre, tarifs, sauvegardes', section: 'manage', icon: Settings },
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
    userRole,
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
        setMoreOpen(false);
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
  const userDisplayName = (user?.displayName || '').trim() || (user?.email || 'CAP SAVOIR').split('@')[0];
  const userRoleLabel = userRole === 'owner' ? 'Propriétaire' : 'Collaborateur';
  const userInitials = useMemo(() => {
    const parts = userDisplayName.split(/[\s.@_-]+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return userDisplayName.slice(0, 2).toUpperCase();
  }, [userDisplayName]);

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
      <p className="px-3 pb-1 text-[11px] font-semibold text-[#525B76]">
        {heading}
      </p>
      {NAV_ITEMS.filter((i) => i.section === section).map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        const navCount =
          item.id === 'presences'
            ? unmarkedToday.length
            : item.id === 'finances'
              ? approachingCount
              : 0;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelectTab(item.id)}
            className={`relative w-full min-h-[44px] flex items-center gap-3 px-3 rounded-xl text-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5288EE]/45 ${
              active
                ? 'bg-[#FFF3E6] text-[#202A55] font-bold'
                : 'text-[#525B76] font-medium hover:bg-[#F5F6F9] hover:text-[#202A55]'
            }`}
          >
            {active && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#F47214]"
              />
            )}
            <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? 'text-[#F47214]' : 'text-[#525B76]'}`} />
            <span className="flex-1 text-left truncate">{item.label}</span>
            {navCount > 0 && (
              <span
                className="text-xs font-bold text-[#B84A00] tabular-nums whitespace-nowrap shrink-0"
                title={
                  item.id === 'presences'
                    ? `${navCount} séance(s) à pointer aujourd’hui`
                    : `${navCount} échéance(s) à signaler (J-${leadDays})`
                }
              >
                {navCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F6F9] text-[#202A55] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (240px, clean white v1.0 surface) */}
      <aside className="no-print hidden lg:flex lg:w-[240px] lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#DFE0E1] text-[#202A55] z-30">
        <div className="px-4 py-4 border-b border-[#DFE0E1] bg-[#202A55] text-white flex items-center gap-3">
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
            <p className="text-[11px] text-white/75 truncate tabular-nums">{clockText}</p>
          </div>
        </div>

        <div className="px-3.5 py-3 border-b border-[#DFE0E1] flex items-center gap-2.5 bg-[#F5F6F9]/70">
          <div className="w-8 h-8 rounded-full bg-[#063199] text-white text-xs font-bold flex items-center justify-center shrink-0">
            {userInitials}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#202A55] truncate">{userDisplayName}</p>
            <p className="text-[11px] font-semibold text-[#B84A00] truncate">{userRoleLabel}</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto" aria-label="Navigation principale">
          {renderDesktopNavGroup('core', 'Quotidien')}
          {renderDesktopNavGroup('manage', 'Gestion')}
        </nav>

        <div className="p-3.5 border-t border-[#DFE0E1] space-y-3 bg-[#F5F6F9]/60">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-[#202A55]">
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-[#129D20]" />
                  En ligne
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-[#F47214]" />
                  Hors ligne
                </>
              )}
            </span>
            {pendingCount > 0 ? (
              <button
                type="button"
                onClick={onOpenSyncModal}
                aria-label={`${pendingCount} opération(s) en attente de synchronisation`}
                title={`${pendingCount} opération(s) en attente de synchronisation`}
                className={`inline-flex items-center gap-1 min-h-[28px] text-[11px] font-bold px-2 py-0.5 rounded-md cursor-pointer tabular-nums ${
                  conflictCount > 0
                    ? 'bg-[#E74C3C] text-white'
                    : 'bg-[#FFF3E6] text-[#B84A00] border border-[#F47214]/40'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {pendingCount}
              </button>
            ) : null}
          </div>

          <p className="text-[11px] text-[#525B76] truncate">{user?.email}</p>

          <div className="flex items-center gap-2">
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={lockAppNow}
                className="cs-btn-secondary flex-1 min-h-[40px] text-xs px-2.5"
                title="Verrouiller l’application"
              >
                <Lock className="w-3.5 h-3.5" />
                Verrouiller
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="cs-btn-secondary flex-1 min-h-[40px] text-xs px-2.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Quitter
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[240px] flex flex-col min-h-screen pb-[calc(58px+env(safe-area-inset-bottom,0px))] lg:pb-0">
        {/* Top Bar (compact 46px Navy #202A55 on mobile so sticky chrome stays <15% even on 667px screens) */}
        <header className="no-print sticky top-0 z-20 h-[46px] lg:h-14 bg-[#202A55] text-white lg:bg-white/95 lg:backdrop-blur-md lg:text-[#202A55] border-b border-[#202A55] lg:border-[#DFE0E1] px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 lg:hidden min-w-0">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR"
              className="h-7 w-7 object-contain rounded-lg border border-white/20 bg-white p-0.5 shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="text-[15px] font-bold text-white tracking-tight truncate">
              {activeItem?.label || 'CAP SAVOIR'}
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-sm text-[#525B76]">
            <span>{centerSettings?.centerName || 'CAP SAVOIR'}</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-[#202A55]">{activeItem?.label}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Rechercher (Ctrl+K)"
              title="Rechercher (Ctrl+K)"
              className="min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-[38px] lg:px-3 rounded-xl border border-transparent lg:border-[#DFE0E1] lg:bg-[#F5F6F9] inline-flex items-center justify-center gap-2 text-xs font-medium text-white lg:text-[#202A55] hover:bg-white/10 lg:hover:bg-[#F5F6F9] transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 text-white lg:text-[#525B76]" />
              <span className="hidden lg:inline">Rechercher</span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Alertes (${notificationsSummary.totalCount})`}
                title="Alertes"
                className="relative min-h-[44px] min-w-[44px] lg:min-w-0 lg:min-h-[38px] lg:px-2.5 rounded-xl inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white lg:text-[#202A55] hover:bg-white/10 lg:hover:bg-[#F5F6F9] transition-colors cursor-pointer tabular-nums"
              >
                <Bell
                  className={`w-4 h-4 ${
                    notificationsSummary.urgentCount > 0
                      ? 'text-[#F47214] lg:text-[#B84A00]'
                      : 'text-white lg:text-[#525B76]'
                  }`}
                />
                <span className="hidden lg:inline">Alertes</span>
                {notificationsSummary.totalCount > 0 && (
                  <span
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-bold leading-none ${
                      notificationsSummary.urgentCount > 0
                        ? 'bg-[#F47214] text-[#202A55]'
                        : 'bg-white/20 text-white lg:bg-[#DFE0E1] lg:text-[#202A55]'
                    }`}
                  >
                    {notificationsSummary.totalCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30 bg-[#202A55]/20 lg:bg-transparent"
                    onClick={() => setNotifOpen(false)}
                  />
                  <div className="fixed inset-x-3 top-[52px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[360px] max-h-[75dvh] bg-white rounded-2xl border border-[#DFE0E1] shadow-xl z-40 flex flex-col overflow-hidden text-[#202A55]">
                    <div className="px-4 py-3 border-b border-[#DFE0E1] flex items-center justify-between gap-2 bg-[#F5F6F9]">
                      <div>
                        <p className="text-sm font-bold text-[#202A55]">Alertes</p>
                        <p className="text-xs text-[#525B76] tabular-nums">
                          {notificationsSummary.totalCount === 0
                            ? 'Rien à signaler'
                            : `${notificationsSummary.totalCount} point(s) à voir`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        aria-label="Fermer"
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#525B76] hover:bg-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="overflow-y-auto divide-y divide-[#DFE0E1]/70">
                      {notificationsSummary.items.length === 0 ? (
                        <div className="p-6 text-center space-y-1.5">
                          <CheckCircle2 className="w-6 h-6 text-[#0C7516] mx-auto" />
                          <p className="text-sm font-semibold text-[#202A55]">Tout est à jour</p>
                          <p className="text-xs text-[#525B76]">
                            Aucune alerte active pour le moment.
                          </p>
                        </div>
                      ) : (
                        notificationsSummary.items.map((n) => (
                          <button
                            key={n.eventKey}
                            type="button"
                            onClick={() => handleClickNotification(n)}
                            className="w-full text-left px-4 py-3 flex items-start justify-between gap-3 hover:bg-[#F5F6F9] transition-colors cursor-pointer"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                  n.priority === 'urgent'
                                    ? 'bg-[#FFF3E6] text-[#B84A00]'
                                    : n.priority === 'action'
                                      ? 'bg-[#F0F4FD] text-[#063199]'
                                      : 'bg-[#F5F6F9] text-[#525B76]'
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
                                <p className="text-xs font-bold text-[#202A55] truncate">
                                  {n.title}
                                </p>
                                <p className="text-xs text-[#525B76] mt-0.5 line-clamp-2">
                                  {n.description}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0 mt-1" />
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
                aria-label={`${pendingCount} opération(s) en attente de synchronisation`}
                title={`${pendingCount} opération(s) en attente de synchronisation`}
                className={`cs-btn min-h-[44px] lg:min-h-[38px] px-2.5 text-xs tabular-nums ${
                  conflictCount > 0
                    ? 'bg-[#E74C3C] text-white'
                    : 'bg-[#F47214] text-[#202A55]'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                <span>{pendingCount}</span>
              </button>
            )}

            <span
              className={`lg:hidden inline-flex items-center justify-center gap-1 min-h-[44px] px-1 text-[11px] font-semibold whitespace-nowrap ${
                isOnline ? 'text-[#5CE66B]' : 'text-[#F47214]'
              }`}
              title={isOnline ? 'En ligne' : 'Hors ligne'}
              aria-label={isOnline ? 'En ligne' : 'Hors ligne'}
            >
              {isOnline ? <Wifi className="w-4 h-4 shrink-0" /> : <WifiOff className="w-4 h-4 shrink-0" />}
              <span className={isOnline ? 'hidden min-[430px]:inline' : 'inline'}>
                {isOnline ? 'En ligne' : 'Hors ligne'}
              </span>
            </span>
          </div>
        </header>

        <main className="flex-1 px-3.5 py-4 sm:px-6 sm:py-6 lg:px-7 lg:py-7 max-w-6xl w-full mx-auto space-y-5 sm:space-y-6">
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
                      className="min-h-[44px] sm:min-h-[36px] px-1 text-xs font-bold text-[#B42318] underline hover:no-underline cursor-pointer"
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
                      className="min-h-[44px] sm:min-h-[36px] text-xs font-bold text-[#202A55] underline hover:no-underline cursor-pointer whitespace-nowrap"
                    >
                      Sauvegarder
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
                        className="min-h-[44px] sm:min-h-[36px] text-xs font-bold text-[#063199] underline hover:no-underline cursor-pointer whitespace-nowrap"
                      >
                        Voir ({approachingCount})
                      </button>
                    ) : undefined
                  }
                >
                  {lastBillingSignal.count} nouvelle(s) échéance(s) générée(s) aujourd’hui.
                </BannerAlert>
              )}
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (5 tabs: Accueil, Élèves, Présences, Finances, Plus) */}
      <nav
        className="no-print lg:hidden fixed bottom-0 inset-x-0 bg-white/95 backdrop-blur-md border-t border-[#DFE0E1] z-30 pb-safe"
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
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onSelectTab(tabId);
                  setMoreOpen(false);
                }}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#5288EE]/45 ${
                  active ? 'text-[#202A55] font-bold' : 'text-[#525B76] font-medium'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[2.5px] rounded-b-full bg-[#F47214]"
                  />
                )}
                <Icon className={`w-[18px] h-[18px] ${active ? 'text-[#F47214]' : 'text-[#525B76]'}`} />
                <span className="truncate max-w-full px-0.5">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-label="Plus d’options"
            onClick={() => setMoreOpen((v) => !v)}
            className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] leading-tight transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#5288EE]/45 ${
              moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)
                ? 'text-[#202A55] font-bold'
                : 'text-[#525B76] font-medium'
            }`}
          >
            {(moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab)) && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-[2.5px] rounded-b-full bg-[#F47214]"
              />
            )}
            <MoreHorizontal
              className={`w-[18px] h-[18px] ${
                moreOpen || !MOBILE_PRIMARY_TABS.includes(activeTab) ? 'text-[#F47214]' : 'text-[#525B76]'
              }`}
            />
            <span>Plus</span>
          </button>
        </div>
      </nav>

      {/* Mobile More Sheet (mockup-inspired navy profile header + clean menu rows) */}
      {moreOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-40 bg-[#202A55]/45 backdrop-blur-[2px] flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full max-h-[88dvh] overflow-y-auto bg-white rounded-t-2xl border-t border-[#DFE0E1] shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-br from-[#202A55] to-[#063199] px-4 pt-3 pb-4 text-white">
              <div className="w-10 h-1 bg-white/30 rounded-full mx-auto mb-3" />
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-white text-[#202A55] text-sm font-bold flex items-center justify-center shrink-0">
                    {userInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{userDisplayName}</p>
                    <p className="text-xs text-white/80 truncate">{user?.email}</p>
                    <p className="mt-0.5 text-[11px] font-semibold text-[#FFD1A6] truncate">
                      {userRoleLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-white/85 hover:bg-white/15 rounded-xl cursor-pointer shrink-0"
                  aria-label="Fermer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#DFE0E1]/70 px-2 pt-1">
              {NAV_ITEMS.filter((i) => !MOBILE_PRIMARY_TABS.includes(i.id)).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      onSelectTab(item.id);
                      setMoreOpen(false);
                    }}
                    className={`w-full min-h-[56px] px-3 py-2 flex items-center justify-between gap-3 rounded-xl text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#FFF3E6] text-[#202A55]'
                        : 'text-[#202A55] hover:bg-[#F5F6F9]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          active ? 'bg-[#F47214]/20 text-[#B84A00]' : 'bg-[#F0F4FD] text-[#063199]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold truncate">{item.label}</span>
                        {item.description && (
                          <span className="block text-xs text-[#525B76] truncate">
                            {item.description}
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0" />
                  </button>
                );
              })}
            </div>

            <div className="px-4 pt-3 mt-2 border-t border-[#DFE0E1] flex flex-col gap-2">
              <PWAInstallButton variant="card" />
              {pinConfig?.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    lockAppNow();
                  }}
                  className="cs-btn-secondary w-full min-h-[48px] text-sm"
                >
                  <Lock className="w-4 h-4" />
                  Verrouiller l’application
                </button>
              )}
              <button
                type="button"
                onClick={signOutUser}
                className="cs-btn w-full min-h-[48px] text-sm font-semibold text-[#B42318] bg-[#FEF2F2] border border-[#E74C3C]/30 hover:bg-[#FEE2E2]"
              >
                <LogOut className="w-4 h-4" />
                Déconnexion
              </button>
            </div>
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
