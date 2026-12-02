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
