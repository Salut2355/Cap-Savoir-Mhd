import { signInWithPopup, GoogleAuthProvider } from 'firebase/auth';
import { driveAuth, driveOAuthProvider } from './firebase';
import {
  createSignedBackupEnvelope,
  toCsvString,
  triggerFileDownload,
  validateAndNormalizeRestoreEnvelope,
  verifyBackupEnvelopeIntegrity,
  type BackupEnvelope,
  type RestoreEnvelopeValidationResult,
} from './backupEnvelope';

export {
  createSignedBackupEnvelope,
  toCsvString,
  triggerFileDownload,
  validateAndNormalizeRestoreEnvelope,
  verifyBackupEnvelopeIntegrity,
  type BackupEnvelope,
  type RestoreEnvelopeValidationResult,
};

// Jeton OAuth Google Drive conservé EXCLUSIVEMENT en mémoire vive (jamais en localStorage/sessionStorage)
let cachedDriveAccessToken: string | null = null;

export const DRIVE_BACKUP_FOLDER_NAME = 'CAP_SAVOIR_BACKUPS';

export function getCachedDriveToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearCachedDriveToken(): void {
  cachedDriveAccessToken = null;
}

export async function authorizeGoogleDriveForBackups(): Promise<string> {
  const result = await signInWithPopup(driveAuth, driveOAuthProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Impossible d’obtenir l’autorisation Google Drive.');
  }

  // Vérification best-effort que la case d'autorisation Drive (drive.file) a bien été cochée
  try {
    const infoRes = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(credential.accessToken)}`
    );
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { scope?: string };
      if (info.scope && !info.scope.includes('drive.file') && !info.scope.includes('/auth/drive')) {
        cachedDriveAccessToken = null;
        throw new Error(
          'Autorisation Google Drive non cochée : veuillez cocher la case « Google Drive » dans la fenêtre de consentement Google.'
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Autorisation Google Drive non cochée')) {
      throw err;
    }
  }

  cachedDriveAccessToken = credential.accessToken;
  return cachedDriveAccessToken;
}

async function parseDriveApiError(res: Response, fallbackContext: string): Promise<string> {
  try {
    const body = (await res.json()) as {
      error?: {
        code?: number;
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
        details?: Array<{ reason?: string }>;
      };
    };
    const reason = body.error?.errors?.[0]?.reason || body.error?.details?.[0]?.reason || '';
    const msg = body.error?.message || '';

    if (
      reason === 'accessNotConfigured' ||
      reason === 'SERVICE_DISABLED' ||
      msg.includes('has not been used in project') ||
      msg.includes('is disabled')
    ) {
      return 'API Google Drive désactivée sur le projet Google Cloud (gen-lang-client-0252562266 / 929600484806). Activez « Google Drive API » dans Google Cloud Console puis réessayez.';
    }
    if (
      reason === 'insufficientPermissions' ||
      reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
      msg.toLowerCase().includes('insufficient')
    ) {
      cachedDriveAccessToken = null;
      return 'Permission Google Drive manquante (403) : reconnectez Google Drive et cochez la case d’accès aux fichiers Drive dans la fenêtre Google.';
    }
    if (msg) {
      return `${fallbackContext} (${res.status}) : ${msg}`;
    }
  } catch {
    // Ignore JSON parse error
  }
  return `${fallbackContext} (${res.status}).`;
}

async function ensureDriveBackupFolder(accessToken: string): Promise<string> {
  const query = encodeURIComponent(
    `name='${DRIVE_BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&spaces=drive`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (listRes.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!listRes.ok) {
    throw new Error(await parseDriveApiError(listRes, 'Erreur Google Drive lors de la recherche du dossier'));
  }
  const listJson = (await listRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (listJson.files && listJson.files.length > 0) {
    return listJson.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: DRIVE_BACKUP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (createRes.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!createRes.ok) {
    throw new Error(
      await parseDriveApiError(createRes, `Impossible de créer le dossier ${DRIVE_BACKUP_FOLDER_NAME} sur Google Drive`)
    );
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export interface DriveBackupFileMeta {
  id: string;
  name: string;
  createdTime: string;
  size: number;
}

export async function listDriveBackups(accessToken: string): Promise<DriveBackupFileMeta[]> {
  const folderId = await ensureDriveBackupFolder(accessToken);
  const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=createdTime desc&fields=files(id,name,createdTime,size)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(await parseDriveApiError(res, 'Erreur Google Drive lors de la liste des sauvegardes'));
  }
  const json = (await res.json()) as {
    files?: Array<{ id: string; name: string; createdTime: string; size?: string }>;
  };
  return (json.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    createdTime: f.createdTime,
    size: Number(f.size || 0),
  }));
}

export async function downloadDriveBackup(accessToken: string, fileId: string): Promise<string> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(await parseDriveApiError(res, 'Impossible de télécharger la sauvegarde Drive'));
  }
  return res.text();
}

export async function uploadBackupToGoogleDrive(
  accessToken: string,
  envelope: BackupEnvelope,
  retentionDays: number = 30
): Promise<{
  driveFileId: string;
  fileName: string;
  sizeBytes: number;
  prunedCount: number;
}> {
  const folderId = await ensureDriveBackupFolder(accessToken);
  const fileName = `cap_savoir_backup_${envelope.backupDate}_${Date.now()}.json`;
  const content = JSON.stringify(envelope, null, 2);

  const boundary = '-------CapSavoirBackupBoundary';
  const metadata = JSON.stringify({
    name: fileName,
    parents: [folderId],
    mimeType: 'application/json',
  });

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (uploadRes.status === 401) {
    cachedDriveAccessToken = null;
    throw new Error('DRIVE_TOKEN_EXPIRED');
  }
  if (!uploadRes.ok) {
    throw new Error(await parseDriveApiError(uploadRes, 'Échec de l’envoi sur Google Drive'));
  }

  const uploaded = (await uploadRes.json()) as { id: string; name: string; size?: string };

  // Rétention glissante des 30 derniers jours : uniquement si au moins une sauvegarde récente valide existe
  let prunedCount = 0;
  try {
    const allFiles = await listDriveBackups(accessToken);
    const cutoffMs = Date.now() - retentionDays * 86_400_000;
    const newerFiles = allFiles.filter((f) => new Date(f.createdTime).getTime() >= cutoffMs);
    if (newerFiles.length >= 1) {
      const expired = allFiles.filter(
        (f) => f.id !== uploaded.id && new Date(f.createdTime).getTime() < cutoffMs
      );
      for (const oldFile of expired) {
        const delRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(oldFile.id)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
          }
        );
        if (delRes.ok) prunedCount += 1;
      }
    }
  } catch {
    // Ne jamais faire échouer une sauvegarde réussie si la purge de rétention échoue
  }

  return {
    driveFileId: uploaded.id,
    fileName,
    sizeBytes: Number(uploaded.size || content.length),
    prunedCount,
  };
}
