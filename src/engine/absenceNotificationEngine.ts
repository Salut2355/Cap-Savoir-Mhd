import { addDaysToIsoDate, diffDaysIso, formatDateFr } from './abidjanDate';
import { findUpcomingGroupCourses } from './groupEngine';
import { formatCiPhoneForWhatsApp } from '../lib/whatsapp';
import type {
  AbsenceNotification,
  AbsenceNotificationConfig,
  AbsenceNotificationKind,
  AbsenceNotificationStatus,
  AttendanceRecord,
  AttendanceStatus,
  CenterSettings,
  CourseSession,
  Group,
  GroupScheduleHistory,
  Student,
} from '../types/domain';

export const ABSENCE_TEMPLATE_VARIABLES = [
  { key: '{parentName}', label: 'Prénom du parent' },
  { key: '{studentName}', label: 'Prénom de l’élève' },
  { key: '{absenceDate}', label: 'Date du cours manqué' },
  { key: '{startTime}', label: 'Heure de début' },
  { key: '{endTime}', label: 'Heure de fin' },
  { key: '{nextSessionDate}', label: 'Date du prochain cours' },
  { key: '{nextSessionTime}', label: 'Heure du prochain cours' },
] as const;

/**
 * Modèle officiel fourni pour l’absence injustifiée.
 */
export const DEFAULT_ABSENCE_TEMPLATE = [
  '>INFORMATION CAP SAVOIR',
  '📚Bonjour *{parentName}*,',
  'Nous souhaitons vous informer que *{studentName}* a été *absent(e)* au cours du *{absenceDate}*, qui s\'est déroulé de *{startTime}* à *{endTime}*.',
  'Nous espérons que tout va bien de votre côté.',
  'Si votre enfant avait un empêchement particulier, n\'hésitez pas à nous en informer.',
  '📚 Prochain cours : *{nextSessionDate}* à *{nextSessionTime}*.',
  'Merci pour votre confiance et votre collaboration.',
  '>Le responsable CAP SAVOIR.',
].join('\n');

/**
 * Modèle par défaut (administrable) pour la relance de suivi au seuil d’absences répétées.
 * Utilisé uniquement lorsqu’une alerte de seuil est éligible (jamais répété à chaque absence).
 */
export const DEFAULT_REPEAT_ABSENCE_TEMPLATE = [
  '>INFORMATION CAP SAVOIR — SUIVI ASSIDUITÉ',
  '📚Bonjour *{parentName}*,',
  'Nous vous contactons au sujet de *{studentName}*, absent(e) au cours du *{absenceDate}* (*{startTime}* à *{endTime}*).',
  'Plusieurs absences non justifiées ont été enregistrées récemment et nous souhaitons faire le point avec vous afin d’accompagner au mieux votre enfant.',
  '📚 Prochain cours : *{nextSessionDate}* à *{nextSessionTime}*.',
  'Merci de nous recontacter dès que possible.',
  '>Le responsable CAP SAVOIR.',
].join('\n');

export const DEFAULT_ABSENCE_NOTIFICATION_CONFIG: AbsenceNotificationConfig = {
  validationRequired: true,
  autoSendEnabled: false,
  alertThreshold: 3,
  followUpCooldownDays: 14,
  absenceTemplate: DEFAULT_ABSENCE_TEMPLATE,
  repeatTemplate: DEFAULT_REPEAT_ABSENCE_TEMPLATE,
};

export interface AbsenceMessageVariables {
  parentName: string;
  studentName: string;
  absenceDate: string;
  startTime: string;
  endTime: string;
  nextSessionDate: string;
  nextSessionTime: string;
}

export const ABSENCE_NOTIFICATION_STATUS_LABELS: Record<AbsenceNotificationStatus, string> = {
  en_attente_validation: 'En attente de validation',
  approuvee: 'Approuvée (prête à confirmer)',
  prete_envoi_auto: 'Prête (mode auto)',
  envoyee: 'Envoyée',
  erreur_envoi: 'Erreur d’envoi',
  annulee: 'Annulée',
};

export const ABSENCE_NOTIFICATION_KIND_LABELS: Record<AbsenceNotificationKind, string> = {
  absence_injustifiee: 'Absence injustifiée',
  alerte_seuil: 'Alerte de suivi (seuil)',
};

const ACTIVE_PENDING_STATUSES: ReadonlySet<AbsenceNotificationStatus> = new Set([
  'en_attente_validation',
  'approuvee',
  'prete_envoi_auto',
  'erreur_envoi',
]);

const VALID_TRANSITIONS: Record<AbsenceNotificationStatus, ReadonlySet<AbsenceNotificationStatus>> = {
  en_attente_validation: new Set([
    'en_attente_validation',
    'approuvee',
    'prete_envoi_auto',
    'envoyee',
    'erreur_envoi',
    'annulee',
  ]),
  approuvee: new Set(['approuvee', 'envoyee', 'erreur_envoi', 'annulee', 'en_attente_validation']),
  prete_envoi_auto: new Set([
    'prete_envoi_auto',
    'approuvee',
    'envoyee',
    'erreur_envoi',
    'annulee',
    'en_attente_validation',
  ]),
  erreur_envoi: new Set([
    'erreur_envoi',
    'en_attente_validation',
    'approuvee',
    'envoyee',
    'annulee',
  ]),
  envoyee: new Set<AbsenceNotificationStatus>(), // Immuable une fois envoyée
  annulee: new Set(['en_attente_validation']), // Réouverture possible uniquement si re-qualifiée après nouvelle correction
};

export function canTransitionAbsenceNotificationStatus(
  from: AbsenceNotificationStatus,
  to: AbsenceNotificationStatus
): boolean {
  return VALID_TRANSITIONS[from]?.has(to) ?? false;
}

export function normalizeAbsenceNotificationConfig(
  settings?: Partial<CenterSettings> | null
): AbsenceNotificationConfig {
  const autoSendEnabled = settings?.absenceNotifAutoSendEnabled === true;
  // Pendant la phase de test, la validation humaine reste active par défaut sauf désactivation explicite
  const validationRequired =
    settings?.absenceNotifValidationRequired !== undefined
      ? settings.absenceNotifValidationRequired
      : !autoSendEnabled;

  const rawThreshold = Number(settings?.absenceNotifAlertThreshold);
  const alertThreshold = Number.isFinite(rawThreshold)
    ? Math.min(20, Math.max(2, Math.round(rawThreshold)))
    : DEFAULT_ABSENCE_NOTIFICATION_CONFIG.alertThreshold;

  const rawCooldown = Number(settings?.absenceNotifFollowUpCooldownDays);
  const followUpCooldownDays = Number.isFinite(rawCooldown)
    ? Math.min(90, Math.max(1, Math.round(rawCooldown)))
    : DEFAULT_ABSENCE_NOTIFICATION_CONFIG.followUpCooldownDays;

  const absenceTemplate =
    typeof settings?.absenceNotifTemplate === 'string' && settings.absenceNotifTemplate.trim()
      ? settings.absenceNotifTemplate.trim().slice(0, 1500)
      : DEFAULT_ABSENCE_TEMPLATE;

  const repeatTemplate =
    typeof settings?.absenceNotifRepeatTemplate === 'string' &&
    settings.absenceNotifRepeatTemplate.trim()
      ? settings.absenceNotifRepeatTemplate.trim().slice(0, 1500)
      : DEFAULT_REPEAT_ABSENCE_TEMPLATE;

  return {
    validationRequired: validationRequired || !autoSendEnabled,
    autoSendEnabled,
    alertThreshold,
    followUpCooldownDays,
    absenceTemplate,
    repeatTemplate,
  };
}

const CIVILITY_PREFIXES = new Set([
  'm',
  'm.',
  'mr',
  'mr.',
  'mme',
  'mme.',
  'mlle',
  'mlle.',
  'dr',
  'dr.',
  'pr',
  'pr.',
  'me',
  'me.',
  'papa',
  'maman',
  'parent',
  'tuteur',
]);

/**
 * Extrait un prénom exploitable depuis un nom complet (ex. "M. KOUAME Jean" -> "Jean",
 * "Aya Kouame" -> "Aya").
 */
export function extractFirstName(fullName?: string | null): string {
  if (!fullName) return '';
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const parts = cleaned.split(' ').filter(Boolean);
  let idx = 0;
  while (idx < parts.length && CIVILITY_PREFIXES.has(parts[idx].toLowerCase())) {
    idx += 1;
  }
  const remaining = parts.slice(idx);
  if (remaining.length === 0) return parts[0];
  if (remaining.length === 1) return remaining[0];
  // Si le premier jeton après civilité est entièrement en majuscules (ex. "KOUAME Jean"),
  // on prend le second jeton comme prénom.
  const first = remaining[0];
  const second = remaining[1];
  const isFirstAllCaps = first.length >= 2 && first === first.toUpperCase() && first !== first.toLowerCase();
  const isSecondMixed = second !== second.toUpperCase();
  if (isFirstAllCaps && isSecondMixed) {
    return second;
  }
  return first;
}

export function renderAbsenceMessage(
  template: string,
  vars: AbsenceMessageVariables
): string {
  const safeTemplate = (template || DEFAULT_ABSENCE_TEMPLATE).trim();
  const replacements: Record<string, string> = {
    '{parentName}': vars.parentName.trim() || 'Parent',
    '{studentName}': vars.studentName.trim() || 'Votre enfant',
    '{absenceDate}': vars.absenceDate.trim() || '—',
    '{startTime}': vars.startTime.trim() || '—',
    '{endTime}': vars.endTime.trim() || '—',
    '{nextSessionDate}': vars.nextSessionDate.trim() || 'à confirmer',
    '{nextSessionTime}': vars.nextSessionTime.trim() || 'à confirmer',
  };
  let output = safeTemplate;
  for (const [token, value] of Object.entries(replacements)) {
    output = output.split(token).join(value);
  }
  return output.slice(0, 1800);
}

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Identifiant déterministe empêchant la création de notifications en double
 * pour une même absence (séance + élève).
 */
export function makeAbsenceNotificationId(sessionId: string, studentId: string): string {
  const safeSess = sanitizeIdPart(sessionId);
  const safeStu = sanitizeIdPart(studentId);
  const combined = `absnotif_${safeSess}_${safeStu}`;
  return combined.length <= 128 ? combined : combined.slice(0, 128);
}

/**
 * Recherche le prochain cours planifié du groupe (réutilise `findUpcomingGroupCourses`
 * du moteur de groupes existant sans logique dupliquée).
 */
export function findNextSessionForGroup(params: {
  group?: Group | null;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: ReadonlyArray<CourseSession>;
  afterDate: string;
  lookAheadDays?: number;
}): { date: string; startTime: string; endTime: string } | null {
  const { group, groupScheduleHistory, sessions, afterDate, lookAheadDays = 30 } = params;
  if (!group) return null;
  try {
    const startDate = addDaysToIsoDate(afterDate, 1);
    const endDate = addDaysToIsoDate(afterDate, Math.max(1, Math.min(30, lookAheadDays)));
    const upcoming = findUpcomingGroupCourses({
      startDate,
      endDate,
      groups: [group],
      groupScheduleHistory,
      sessions,
    });
    const first = upcoming[0];
    if (!first) return null;
    return {
      date: first.date,
      startTime: first.startTime,
      endTime: first.endTime,
    };
  } catch {
    return null;
  }
}

/**
 * Compte uniquement les absences non justifiées DISTINCTES (par sessionId) et confirmées,
 * en excluant strictement les séances annulées ou reportées.
 */
export function countDistinctConfirmedUnjustifiedAbsences(
  studentId: string,
  sessions: ReadonlyArray<Pick<CourseSession, 'id' | 'date' | 'status'>>,
  attendances: ReadonlyArray<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>>,
  options?: {
    upToDate?: string;
    overrideMark?: { sessionId: string; status: AttendanceStatus };
  }
): number {
  const activeSessionIds = new Set<string>();
  for (const s of sessions) {
    if (s.status === 'annulee' || s.status === 'reportee') continue;
    if (options?.upToDate && s.date > options.upToDate) continue;
    activeSessionIds.add(s.id);
  }

  const distinctSessionIds = new Set<string>();
  for (const a of attendances) {
    if (a.studentId !== studentId) continue;
    if (!activeSessionIds.has(a.sessionId)) continue;
    if (options?.overrideMark && a.sessionId === options.overrideMark.sessionId) continue;
    if (a.status === 'absent_non_justifie') {
      distinctSessionIds.add(a.sessionId);
    }
  }

  if (
    options?.overrideMark &&
    activeSessionIds.has(options.overrideMark.sessionId) &&
    options.overrideMark.status === 'absent_non_justifie'
  ) {
    distinctSessionIds.add(options.overrideMark.sessionId);
  }

  return distinctSessionIds.size;
}

export interface RepeatAlertEvaluation {
  kind: AbsenceNotificationKind;
  isRepeatThresholdAlert: boolean;
  followUpSuppressed: boolean;
  followUpSuppressedReason?: string;
  lastAlertDate?: string;
  daysSinceLastAlert?: number;
}

/**
 * Règle anti-spam après la 3e absence (ou le seuil configuré) :
 * - En dessous du seuil : notification standard `absence_injustifiee`.
 * - Au seuil ou au-delà : si aucune `alerte_seuil` active/envoyée n’existe encore, déclenche `alerte_seuil`.
 * - Si une `alerte_seuil` a déjà été enregistrée : NE PAS la renvoyer automatiquement à chaque
 *   nouvelle absence. On la bloque jusqu’à ce que le délai de suivi configuré soit écoulé.
 */
export function evaluateRepeatAlertEligibility(params: {
  absenceCount: number;
  alertThreshold: number;
  followUpCooldownDays: number;
  absenceDate: string;
  currentNotificationId?: string;
  existingNotifications: ReadonlyArray<
    Pick<AbsenceNotification, 'id' | 'studentId' | 'kind' | 'status' | 'absenceDate'>
  >;
  studentId: string;
}): RepeatAlertEvaluation {
  const {
    absenceCount,
    alertThreshold,
    followUpCooldownDays,
    absenceDate,
    currentNotificationId,
    existingNotifications,
    studentId,
  } = params;

  if (absenceCount < alertThreshold) {
    return {
      kind: 'absence_injustifiee',
      isRepeatThresholdAlert: false,
      followUpSuppressed: false,
    };
  }

  const priorThresholdAlerts = existingNotifications
    .filter(
      (n) =>
        n.studentId === studentId &&
        n.kind === 'alerte_seuil' &&
        n.status !== 'annulee' &&
        n.id !== currentNotificationId
    )
    .sort((a, b) => b.absenceDate.localeCompare(a.absenceDate));

  if (priorThresholdAlerts.length === 0) {
    return {
      kind: 'alerte_seuil',
      isRepeatThresholdAlert: true,
      followUpSuppressed: false,
    };
  }

  const lastAlert = priorThresholdAlerts[0];
  let daysSince = 0;
  try {
    daysSince = diffDaysIso(lastAlert.absenceDate, absenceDate);
  } catch {
    daysSince = 0;
  }

  if (daysSince >= followUpCooldownDays) {
    return {
      kind: 'alerte_seuil',
      isRepeatThresholdAlert: true,
      followUpSuppressed: false,
      lastAlertDate: lastAlert.absenceDate,
      daysSinceLastAlert: daysSince,
    };
  }

  const remainingDays = Math.max(1, followUpCooldownDays - Math.max(0, daysSince));
  return {
    kind: 'absence_injustifiee',
    isRepeatThresholdAlert: false,
    followUpSuppressed: true,
    followUpSuppressedReason: `Alerte de seuil déjà enregistrée le ${formatDateFr(lastAlert.absenceDate)} (nouveau suivi possible dans ${remainingDays} j).`,
    lastAlertDate: lastAlert.absenceDate,
    daysSinceLastAlert: daysSince,
  };
}

export interface BuildDraftResult {
  draft: AbsenceNotification;
  isRequalification: boolean;
}

/**
 * Qualifie une absence et prépare un brouillon de notification prêt pour validation humaine
 * (ou marqué `prete_envoi_auto` si le mode automatisation est explicitement activé ET que
 * les contrôles de cohérence, numéro parent et anti-doublon sont valides).
 */
export function buildAbsenceNotificationDraft(params: {
  student: Pick<Student, 'id' | 'firstName' | 'lastName' | 'guardianName' | 'guardianPhone' | 'status'>;
  session: CourseSession;
  group?: Group | null;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: ReadonlyArray<CourseSession>;
  attendances: ReadonlyArray<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>>;
  existingNotifications: ReadonlyArray<AbsenceNotification>;
  attendanceStatus: AttendanceStatus;
  attendanceVersion: number;
  config: AbsenceNotificationConfig;
  actorEmail: string;
  nowAbidjan: string;
  deviceId: string;
  tenantId: string;
}): BuildDraftResult | null {
  const {
    student,
    session,
    group,
    groupScheduleHistory,
    sessions,
    attendances,
    existingNotifications,
    attendanceStatus,
    attendanceVersion,
    config,
    actorEmail,
    nowAbidjan,
    deviceId,
    tenantId,
  } = params;

  // Règle B : qualifier uniquement les absences explicitement NON justifiées et confirmées
  if (attendanceStatus !== 'absent_non_justifie') return null;
  if (session.status === 'annulee' || session.status === 'reportee') return null;
  if (student.status === 'preinscrit' || student.status === 'parti' || student.status === 'archive') {
    return null;
  }

  const notifId = makeAbsenceNotificationId(session.id, student.id);
  const existing = existingNotifications.find((n) => n.id === notifId);

  // Règle B : ne jamais générer de doublon pour une même absence déjà active ou envoyée
  if (existing && existing.status !== 'annulee') {
    return null;
  }

  const absenceCount = countDistinctConfirmedUnjustifiedAbsences(
    student.id,
    sessions,
    attendances,
    {
      upToDate: session.date,
      overrideMark: { sessionId: session.id, status: attendanceStatus },
    }
  );

  const repeatEval = evaluateRepeatAlertEligibility({
    absenceCount,
    alertThreshold: config.alertThreshold,
    followUpCooldownDays: config.followUpCooldownDays,
    absenceDate: session.date,
    currentNotificationId: notifId,
    existingNotifications,
    studentId: student.id,
  });

  const nextCourse = findNextSessionForGroup({
    group: group || null,
    groupScheduleHistory,
    sessions,
    afterDate: session.date,
  });

  const rawParentFirstName = extractFirstName(student.guardianName);
  const rawStudentFirstName = extractFirstName(student.firstName) || student.firstName.trim();
  const normalizedPhone = formatCiPhoneForWhatsApp(student.guardianPhone);

  const missingFields: string[] = [];
  if (!rawParentFirstName) missingFields.push('Nom/prénom du parent');
  if (!normalizedPhone) missingFields.push('Téléphone parent invalide ou manquant');
  if (!session.startTime?.trim() || !session.endTime?.trim()) {
    missingFields.push('Horaires de séance');
  }
  if (!nextCourse) {
    missingFields.push('Prochain cours non planifié');
  }

  const vars: AbsenceMessageVariables = {
    parentName: rawParentFirstName || 'Parent',
    studentName: rawStudentFirstName || 'Votre enfant',
    absenceDate: formatDateFr(session.date),
    startTime: session.startTime?.trim() || '—',
    endTime: session.endTime?.trim() || '—',
    nextSessionDate: nextCourse ? formatDateFr(nextCourse.date) : 'à confirmer',
    nextSessionTime: nextCourse ? nextCourse.startTime : 'à confirmer',
  };

  const chosenTemplate =
    repeatEval.kind === 'alerte_seuil' ? config.repeatTemplate : config.absenceTemplate;
  const messageBody = renderAbsenceMessage(chosenTemplate, vars);

  const hasFatalMissingPhone = !normalizedPhone;
  // Pendant la phase de test (validationRequired = true) ou si le numéro est manquant,
  // le message reste impérativement en attente de validation humaine.
  const initialStatus: AbsenceNotificationStatus =
    !config.validationRequired && config.autoSendEnabled && !hasFatalMissingPhone
      ? 'prete_envoi_auto'
      : 'en_attente_validation';

  const draft: AbsenceNotification = {
    id: notifId,
    tenantId,
    sessionId: session.id,
    groupId: session.groupId,
    groupCode: session.groupCode,
    studentId: student.id,
    studentName: `${student.lastName.toUpperCase()} ${student.firstName}`.trim(),
    absenceDate: session.date,
    startTime: session.startTime?.trim() || '—',
    endTime: session.endTime?.trim() || '—',
    ...(nextCourse ? { nextSessionDate: nextCourse.date, nextSessionTime: nextCourse.startTime } : {}),
    recipientName: student.guardianName?.trim() || 'Parent',
    ...(student.guardianPhone?.trim() ? { recipientPhone: student.guardianPhone.trim() } : {}),
    attendanceStatus: 'absent_non_justifie',
    attendanceVersion: Math.max(1, attendanceVersion),
    absenceCount: Math.max(1, absenceCount),
    kind: repeatEval.kind,
    status: initialStatus,
    messageBody,
    ...(missingFields.length > 0 ? { missingFields } : {}),
    ...(repeatEval.followUpSuppressed
      ? {
          followUpSuppressed: true,
          followUpSuppressedReason: repeatEval.followUpSuppressedReason,
        }
      : {}),
    createdBy: actorEmail.toLowerCase(),
    createdAtAbidjan: nowAbidjan,
    deviceId,
  };

  return {
    draft,
    isRequalification: Boolean(existing && existing.status === 'annulee'),
  };
}

/**
 * Lors d’une correction de pointage (ex. absent_non_justifie -> present ou absent_justifie),
 * identifie les notifications non envoyées à annuler automatiquement.
 * Les notifications déjà envoyées (`envoyee`) ne sont JAMAIS modifiées ni supprimées.
 */
export function findNotificationsToCancelAfterCorrection(
  notifications: ReadonlyArray<AbsenceNotification>,
  params: {
    sessionId: string;
    studentId: string;
    newStatus: AttendanceStatus;
  }
): AbsenceNotification[] {
  if (params.newStatus === 'absent_non_justifie') return [];
  return notifications.filter(
    (n) =>
      n.sessionId === params.sessionId &&
      n.studentId === params.studentId &&
      ACTIVE_PENDING_STATUSES.has(n.status)
  );
}

/**
 * Construit un résumé compact compatible avec `parentReminders` (<= 400 caractères).
 */
export function buildReminderSummaryFromNotification(
  notif: Pick<AbsenceNotification, 'kind' | 'groupCode' | 'absenceDate' | 'absenceCount'>
): string {
  const kindLabel =
    notif.kind === 'alerte_seuil'
      ? `Alerte assiduité (${notif.absenceCount} abs. non just.)`
      : `Absence non justifiée (${notif.absenceCount}e)`;
  return `${kindLabel} · ${notif.groupCode} · ${formatDateFr(notif.absenceDate)}`.slice(0, 380);
}
