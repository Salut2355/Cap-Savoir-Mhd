/**
 * Moteur calendaire strictement basé sur le fuseau Africa/Abidjan (UTC+0 permanent).
 * Ne dépend jamais du fuseau horaire local de l'appareil.
 */

export const ABIDJAN_TIMEZONE = 'Africa/Abidjan';

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year: number, month1To12: number): number {
  switch (month1To12) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseIsoDate(isoDate: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`Format de date invalide (attendu YYYY-MM-DD) : ${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > getDaysInMonth(year, month)) {
    throw new Error(`Date calendaire invalide : ${isoDate}`);
  }
  return { year, month, day };
}

export function formatIsoDateParts(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calcule une date future en conservant le jour d'ancrage initial (29, 30, 31).
 * Exemple : ancrage 31 sur janvier 2024 -> 29 février 2024 -> 31 mars 2024 -> 30 avril 2024 -> 31 mai 2024.
 */
export function addMonthsWithAnchor(
  startYear: number,
  startMonth: number,
  anchorDay: number,
  monthsToAdd: number
): string {
  const totalMonths = startYear * 12 + (startMonth - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  const clampedDay = Math.min(anchorDay, maxDay);
  return formatIsoDateParts(targetYear, targetMonth, clampedDay);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const { year, month, day } = parseIsoDate(isoDate);
  const utc = Date.UTC(year, month - 1, day + days);
  const d = new Date(utc);
  return formatIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function diffDaysIso(fromIsoDate: string, toIsoDate: string): number {
  const a = parseIsoDate(fromIsoDate);
  const b = parseIsoDate(toIsoDate);
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

export function getDayOfWeekAbidjan(isoDate: string): number {
  const { year, month, day } = parseIsoDate(isoDate);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Dim .. 6=Sam
}

let serverTimeOffsetMs = 0;
let lastServerSyncAtMs = 0;

export function syncServerOffset(serverEpochMs: number, rttMs: number = 0): void {
  const numeric = Number(serverEpochMs);
  if (!Number.isFinite(numeric)) return;
  const safeRtt = Math.max(0, Number.isFinite(rttMs) ? rttMs : 0);
  const clientMidpoint = Date.now() - safeRtt / 2;
  serverTimeOffsetMs = numeric - clientMidpoint;
  lastServerSyncAtMs = Date.now();
}

export function resetServerOffsetForTests(): void {
  serverTimeOffsetMs = 0;
  lastServerSyncAtMs = 0;
}

export function getServerTimeOffsetMs(): number {
  return serverTimeOffsetMs;
}

export function getLastServerSyncAtMs(): number {
  return lastServerSyncAtMs;
}

export function getAbidjanNowDate(): Date {
  return new Date(Date.now() + serverTimeOffsetMs);
}

export async function syncServerAbidjanTime(): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  try {
    const t0 = Date.now();
    const res = await fetch('/api/health', { cache: 'no-store' });
    const t1 = Date.now();
    if (!res.ok) return false;
    const data = (await res.json()) as { epochMs?: number };
    if (typeof data?.epochMs === 'number' && Number.isFinite(data.epochMs)) {
      syncServerOffset(data.epochMs, t1 - t0);
      return true;
    }
    const dateHeader = res.headers?.get?.('date');
    if (dateHeader) {
      const parsed = Date.parse(dateHeader);
      if (Number.isFinite(parsed)) {
        syncServerOffset(parsed, t1 - t0);
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function getCurrentAbidjanDate(now: Date = getAbidjanNowDate()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: ABIDJAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function getCurrentAbidjanDateTime(now: Date = getAbidjanNowDate()): string {
  const datePart = getCurrentAbidjanDate(now);
  const timePart = new Intl.DateTimeFormat('fr-FR', {
    timeZone: ABIDJAN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
  return `${datePart} ${timePart} GMT`;
}

export function formatAbidjanHeaderClock(now: Date = getAbidjanNowDate()): string {
  const weekday = new Intl.DateTimeFormat('fr-FR', {
    timeZone: ABIDJAN_TIMEZONE,
    weekday: 'short',
  }).format(now);
  const cleanDay = weekday.replace('.', '');
  const capDay = cleanDay ? cleanDay.charAt(0).toUpperCase() + cleanDay.slice(1) : '';
  const dateFr = formatDateFr(getCurrentAbidjanDate(now));
  const timePart = new Intl.DateTimeFormat('fr-FR', {
    timeZone: ABIDJAN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  return `${capDay} ${dateFr} · ${timePart} GMT`;
}

export function formatDateFr(isoDate?: string | null): string {
  if (!isoDate) return '—';
  try {
    const { year, month, day } = parseIsoDate(isoDate);
    return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  } catch {
    return isoDate;
  }
}

export function formatFCFA(amount: number): string {
  const rounded = Math.round(amount);
  return `${rounded.toLocaleString('fr-FR')} FCFA`;
}

export const DAY_LABELS_FR: Record<number, string> = {
  0: 'Dimanche',
  1: 'Lundi',
  2: 'Mardi',
  3: 'Mercredi',
  4: 'Jeudi',
  5: 'Vendredi',
  6: 'Samedi',
};

export const DAY_SHORT_FR: Record<number, string> = {
  0: 'Dim',
  1: 'Lun',
  2: 'Mar',
  3: 'Mer',
  4: 'Jeu',
  5: 'Ven',
  6: 'Sam',
};
