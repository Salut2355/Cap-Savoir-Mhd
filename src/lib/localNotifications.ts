const ENABLED_KEY = 'cap_savoir_pwa_notif_enabled';
const LAST_SIG_KEY = 'cap_savoir_last_notif_sig';

export type LocalNotificationPermission = NotificationPermission | 'unsupported';

export function getLocalNotificationPermission(): LocalNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isLocalNotificationEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLocalNotificationEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export async function requestLocalNotificationPermission(): Promise<LocalNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const result = await Notification.requestPermission();
  if (result === 'granted') {
    setLocalNotificationEnabled(true);
  }
  return result;
}

export async function showLocalPwaNotification(
  title: string,
  body: string,
  tag?: string
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions = {
    body,
    tag: tag || 'cap-savoir-signal',
    icon: '/assets/aistudio/1001140628_858f34db.jpg',
    badge: '/assets/aistudio/1001140628_858f34db.jpg',
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fallback to Notification constructor below
  }

  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export async function maybeNotifyApproachingBilling(params: {
  today: string;
  leadDays: number;
  approachingCount: number;
  newlyCreatedCount: number;
  centerName?: string;
}): Promise<boolean> {
  if (params.approachingCount <= 0 && params.newlyCreatedCount <= 0) return false;
  if (getLocalNotificationPermission() !== 'granted' || !isLocalNotificationEnabled()) {
    return false;
  }

  const sig = `${params.today}:${params.approachingCount}:${params.newlyCreatedCount}`;
  try {
    const prev = window.localStorage.getItem(LAST_SIG_KEY);
    if (prev === sig) return false;
  } catch {
    // Continue if localStorage blocked
  }

  const title = `${params.centerName || 'CAP SAVOIR'} · Signal J-${params.leadDays}`;
  const parts: string[] = [];
  if (params.newlyCreatedCount > 0) {
    parts.push(`${params.newlyCreatedCount} nouvelle(s) échéance(s) générée(s) aujourd'hui.`);
  }
  if (params.approachingCount > 0) {
    parts.push(
      `${params.approachingCount} échéance(s) à ${params.leadDays} jour(s) ou moins de la fin de cycle à signaler aux parents.`
    );
  }

  const shown = await showLocalPwaNotification(title, parts.join(' '), `cap-savoir-j-${params.today}`);
  if (shown) {
    try {
      window.localStorage.setItem(LAST_SIG_KEY, sig);
    } catch {
      // Ignore
    }
  }
  return shown;
}
