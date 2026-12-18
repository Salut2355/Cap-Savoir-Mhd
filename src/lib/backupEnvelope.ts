import { getCurrentAbidjanDate, getCurrentAbidjanDateTime } from '../engine/abidjanDate.ts';
import { sha256Hex } from './localCrypto.ts';

export interface BackupEnvelope {
  format: 'CAP_SAVOIR_FULL_BACKUP';
  schemaVersion: number;
  exportedAtAbidjan: string;
  backupDate: string;
  recordCount: number;
  sha256: string;
  data: Record<string, Array<Record<string, unknown>>>;
}

export async function createSignedBackupEnvelope(
  collectionsData: Record<string, Array<Record<string, unknown>>>
): Promise<BackupEnvelope> {
  // Ne jamais inclure de secrets ou de jetons dans les sauvegardes
  const sanitizedData: Record<string, Array<Record<string, unknown>>> = {};
  let recordCount = 0;

  for (const [colName, docs] of Object.entries(collectionsData)) {
    if (colName === 'devices') {
      sanitizedData[colName] = docs.map((d) => ({
        id: d.id,
        tenantId: d.tenantId,
        deviceId: d.deviceId,
        label: d.label,
        ownerEmail: d.ownerEmail,
        status: d.status,
        sessionEpoch: d.sessionEpoch,
        lastSeenAt: d.lastSeenAt,
      }));
    } else {
      sanitizedData[colName] = docs;
    }
    recordCount += sanitizedData[colName].length;
  }

  const canonicalPayload = JSON.stringify(sanitizedData);
  const sha256 = await sha256Hex(canonicalPayload);

  return {
    format: 'CAP_SAVOIR_FULL_BACKUP',
    schemaVersion: 1,
    exportedAtAbidjan: getCurrentAbidjanDateTime(),
    backupDate: getCurrentAbidjanDate(),
    recordCount,
    sha256,
    data: sanitizedData,
  };
}

export async function verifyBackupEnvelopeIntegrity(rawJson: string): Promise<BackupEnvelope> {
  let parsed: BackupEnvelope;
  try {
    parsed = JSON.parse(rawJson) as BackupEnvelope;
  } catch {
    throw new Error('Le fichier sélectionné n’est pas un JSON valide.');
  }

  if (parsed.format !== 'CAP_SAVOIR_FULL_BACKUP' || typeof parsed.schemaVersion !== 'number' || !parsed.data) {
    throw new Error('Format de sauvegarde incompatible avec CAP SAVOIR MANAGER.');
  }

  const computedHash = await sha256Hex(JSON.stringify(parsed.data));
  if (computedHash !== parsed.sha256) {
    throw new Error(
      'Contrôle d’intégrité SHA-256 échoué : le fichier de sauvegarde est corrompu ou a été modifié.'
    );
  }

  return parsed;
}

export interface RestoreEnvelopeValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  normalizedData: Record<string, Array<Record<string, unknown>>>;
}

const OCCUPYING_RESTORE_STATUSES = new Set(['inscrit', 'actif', 'suspendu', 'en_pause']);
const ALLOWED_RESTORE_COLLECTIONS = [
  'centerSettings',
  'tuitionRates',
  'rateHistory',
  'groups',
  'groupSeats',
  'groupScheduleHistory',
  'students',
  'groupAssignments',
  'sessions',
  'attendances',
  'attendanceCorrections',
  'invoices',
  'payments',
  'paymentAllocations',
  'studentCredits',
  'refunds',
  'expenses',
  'otherRevenues',
  'financialAdjustments',
  'cashClosings',
  'prospects',
  'prospectFollowUps',
  'parentReminders',
  'paymentPromises',
  'paymentPromiseHistory',
  'studentDiscounts',
  'studentDiscountHistory',
] as const;

export function validateAndNormalizeRestoreEnvelope(
  envelope: BackupEnvelope
): RestoreEnvelopeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const normalizedData: Record<string, Array<Record<string, unknown>>> = {};

  if (!envelope || typeof envelope.data !== 'object' || envelope.data === null) {
    return {
      ok: false,
      errors: ['Enveloppe de sauvegarde invalide : bloc data manquant.'],
      warnings: [],
      normalizedData,
    };
  }

  for (const col of ALLOWED_RESTORE_COLLECTIONS) {
    const raw = envelope.data[col];
    if (raw === undefined) {
      normalizedData[col] = [];
      continue;
    }
    if (!Array.isArray(raw)) {
      errors.push(`Collection "${col}" invalide : un tableau est attendu.`);
      normalizedData[col] = [];
      continue;
    }

    const cleanedDocs: Array<Record<string, unknown>> = [];
    raw.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') {
        errors.push(`Document invalide dans "${col}" à l'index ${idx}.`);
        return;
      }
      const rec = { ...(entry as Record<string, unknown>) };
      const docId = String(rec.id || '').trim();
      if (!docId || !/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
        errors.push(`Identifiant invalide dans "${col}" à l'index ${idx} ("${docId}").`);
        return;
      }
      if (rec.tenantId !== undefined && rec.tenantId !== 'cap_savoir') {
        errors.push(`Tenant incompatible dans "${col}/${docId}" ("${String(rec.tenantId)}").`);
        return;
      }

      if (col === 'prospects') {
        const stage = String(rec.stage || '');
        const rawLoss = typeof rec.lossReason === 'string' ? rec.lossReason.trim() : '';
        if (stage === 'sans_suite' || stage === 'abandonne') {
          if (rawLoss.length < 3) {
            rec.lossReason = 'Archive historique sans motif';
            warnings.push(`Prospect historique "${docId}" (${stage}) normalisé avec un motif d'archive.`);
          } else {
            rec.lossReason = rawLoss.slice(0, 240);
          }
        } else if (!rawLoss) {
          delete rec.lossReason;
        }
      }

      if (col === 'groups') {
        const cap = Number(rec.capacity);
        if (!Number.isInteger(cap) || cap < 1 || cap > 500) {
          errors.push(`Capacité invalide pour le groupe "${docId}" (${String(rec.capacity)}).`);
          return;
        }
      }

      cleanedDocs.push(rec);
    });
    normalizedData[col] = cleanedDocs;
  }

  // Referential integrity check: occupying students must point to a known group in the backup
  const groupIds = new Set(normalizedData.groups.map((g) => String(g.id || '')));
  for (const stu of normalizedData.students) {
    const stuId = String(stu.id || '');
    const status = String(stu.status || '');
    const grpId = String(stu.groupId || '');
    if (OCCUPYING_RESTORE_STATUSES.has(status) && (!grpId || !groupIds.has(grpId))) {
      errors.push(
        `Intégrité référentielle rompue : l'élève "${stuId}" (${status}) référence un groupe absent de la sauvegarde ("${grpId}").`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    normalizedData,
  };
}

export function triggerFileDownload(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function toCsvString(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const isPureNumericString = (s: string) => /^-?\d+(?:[.,]\d+)?$/.test(s.trim());
  const escapeCell = (val: string | number | boolean | null | undefined) => {
    let str = val === null || val === undefined ? '' : String(val);
    if (
      typeof val === 'string' &&
      str.length > 0 &&
      /^[=+\-@\t\r]/.test(str) &&
      !isPureNumericString(str)
    ) {
      str = `'${str}`;
    }
    if (/[;"\n\r,]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(';'), ...rows.map((r) => r.map(escapeCell).join(';'))];
  // BOM UTF-8 pour ouverture propre dans Excel en français
  return `\uFEFF${lines.join('\r\n')}`;
}
