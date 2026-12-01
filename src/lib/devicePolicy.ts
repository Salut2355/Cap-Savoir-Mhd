export const OWNER_EMAIL = 'mb853724@gmail.com';

export const DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;
export const EMAIL_DOC_ID_REGEX = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;

export interface ServerDeviceState {
  deviceId: string;
  uid: string;
  email: string;
  label: string;
  sessionEpoch: number;
  status: 'active' | 'revoked';
  enrolledAt: string;
  revokedAt?: string;
}

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_REGEX.test(value);
}

export function isValidEmailAddress(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 5 &&
    value.length <= 120 &&
    EMAIL_DOC_ID_REGEX.test(value)
  );
}

export interface ValidateEnrollInput {
  deviceId: unknown;
  label: unknown;
  minAuthTimeSeconds: unknown;
  revokedDeviceIds: unknown;
  actorUid: string;
  actorEmail: string;
  isOwner: boolean;
  existingDevice: ServerDeviceState | null;
  nowSeconds?: number;
}

export type ValidateEnrollResult =
  | {
      ok: true;
      deviceId: string;
      sanitizedLabel: string;
      validMinAuthTimeSeconds: number | null;
      validRevokedDeviceIds: string[];
    }
  | {
      ok: false;
      status: 400 | 403;
      code?: string;
      error: string;
    };

export function validateDeviceEnrollRequest(input: ValidateEnrollInput): ValidateEnrollResult {
  if (!isValidDeviceId(input.deviceId)) {
    return { ok: false, status: 400, error: 'Identifiant d’appareil invalide.' };
  }

  const normalizedActorEmail = input.actorEmail.trim().toLowerCase();

  if (input.existingDevice) {
    if (input.existingDevice.status === 'revoked') {
      return {
        ok: false,
        status: 403,
        code: 'DEVICE_REVOKED',
        error: 'Cet appareil a été révoqué et ne peut plus accéder aux données.',
      };
    }

    const existingEmail = (input.existingDevice.email || '').trim().toLowerCase();
    if (
      (input.existingDevice.uid && input.existingDevice.uid !== input.actorUid) ||
      (existingEmail && existingEmail !== normalizedActorEmail)
    ) {
      return {
        ok: false,
        status: 403,
        code: 'DEVICE_OWNERSHIP_CONFLICT',
        error: 'Cet identifiant d’appareil appartient déjà à un autre compte utilisateur.',
      };
    }
  }

  const hasPrivilegedMinAuth =
    typeof input.minAuthTimeSeconds === 'number' && input.minAuthTimeSeconds > 0;
  const hasInvalidMinAuthType =
    input.minAuthTimeSeconds !== undefined && typeof input.minAuthTimeSeconds !== 'number';
  const hasPrivilegedRevokeList =
    Array.isArray(input.revokedDeviceIds) && input.revokedDeviceIds.length > 0;
  const hasInvalidRevokeType =
    input.revokedDeviceIds !== undefined && !Array.isArray(input.revokedDeviceIds);

  if (hasInvalidMinAuthType || hasInvalidRevokeType) {
    return { ok: false, status: 400, error: 'Paramètres de synchronisation de sécurité invalides.' };
  }

  if (!input.isOwner && (hasPrivilegedMinAuth || hasPrivilegedRevokeList)) {
    return {
      ok: false,
      status: 403,
      code: 'PRIVILEGED_POLICY_FORBIDDEN',
      error: 'Seul un compte propriétaire peut synchroniser la politique de sécurité globale.',
    };
  }

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  let validMinAuthTimeSeconds: number | null = null;

  if (input.isOwner && typeof input.minAuthTimeSeconds === 'number') {
    if (
      !Number.isFinite(input.minAuthTimeSeconds) ||
      input.minAuthTimeSeconds < 0 ||
      input.minAuthTimeSeconds > nowSeconds + 120
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Seuil temporel de coupure de session invalide ou hors bornes.',
      };
    }
    if (input.minAuthTimeSeconds > 0) {
      validMinAuthTimeSeconds = Math.floor(input.minAuthTimeSeconds);
    }
  }

  const validRevokedDeviceIds: string[] = [];
  if (input.isOwner && Array.isArray(input.revokedDeviceIds)) {
    if (input.revokedDeviceIds.length > 500) {
      return {
        ok: false,
        status: 400,
        error: 'Liste de révocation d’appareils trop volumineuse.',
      };
    }
    for (const revId of input.revokedDeviceIds) {
      if (!isValidDeviceId(revId)) {
        return {
          ok: false,
          status: 400,
          error: 'Identifiant d’appareil révoqué invalide dans la liste.',
        };
      }
      validRevokedDeviceIds.push(revId);
    }
  }

  const sanitizedLabel =
    typeof input.label === 'string' && input.label.trim()
      ? input.label.trim().slice(0, 100)
      : 'Appareil CAP SAVOIR';

  return {
    ok: true,
    deviceId: input.deviceId,
    sanitizedLabel,
    validMinAuthTimeSeconds,
    validRevokedDeviceIds,
  };
}
