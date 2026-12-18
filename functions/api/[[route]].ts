import firebaseConfig from '../../firebase-applet-config.json';
import {
  isValidDeviceId,
  isValidEmailAddress,
  OWNER_EMAIL,
  type ServerDeviceState,
  validateDeviceEnrollRequest,
} from '../../src/lib/devicePolicy.ts';

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface Env {
  DEVICE_SESSION_SECRET?: string;
  CAP_SAVOIR_KV?: KVNamespaceLike;
}

interface PagesContext {
  request: Request;
  env: Env;
  params: { route?: string | string[] };
}

interface DeviceTokenPayload {
  deviceId: string;
  uid: string;
  email: string;
  sessionEpoch: number;
  issuedAt: number;
}

interface DecodedFirebaseToken {
  uid: string;
  email: string;
  email_verified: boolean;
  auth_time: number;
  aud: string;
  iss: string;
  sub: string;
  exp: number;
  iat: number;
}

interface GoogleJwk extends JsonWebKey {
  kid: string;
  alg?: string;
  use?: string;
}

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

// Fallback mémoire par isolat lorsque KV n'est pas encore lié
const memoryDevices = new Map<string, ServerDeviceState>();
const memoryAuthorizedEmails = new Set<string>([OWNER_EMAIL]);
const roleCache = new Map<string, { active: boolean; role: 'owner' | 'staff'; expiresAtMs: number }>();
let memoryMinAuthTimeSeconds = 0;
let lastSecuritySyncMs = 0;

let cachedJwks: { keys: GoogleJwk[]; expiresAtMs: number } | null = null;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

function getAbidjanNow(): { abidjanDate: string; abidjanDateTime: string } {
  const now = new Date();
  const abidjanDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Abidjan',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const timePart = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Abidjan',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
  return {
    abidjanDate,
    abidjanDateTime: `${abidjanDate} ${timePart} GMT`,
  };
}

function base64UrlToUint8Array(b64url: string): Uint8Array<ArrayBuffer> {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function fetchGoogleJwks(): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAtMs > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new Error('Impossible de récupérer les clés publiques Firebase.');
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = {
    keys,
    expiresAtMs: now + Math.max(60, maxAgeSec) * 1000,
  };
  return keys;
}

async function verifyFirebaseIdToken(idToken: string): Promise<DecodedFirebaseToken> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(headerB64))) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm');
  }

  const keys = await fetchGoogleJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    cachedJwks = null;
    const freshKeys = await fetchGoogleJwks();
    jwk = freshKeys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Matching Firebase JWK not found');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBytes = base64UrlToUint8Array(sigB64);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    sigBytes,
    signedBytes
  );
  if (!valid) {
    throw new Error('Invalid Firebase JWT signature');
  }

  const payload = JSON.parse(
    new TextDecoder().decode(base64UrlToUint8Array(payloadB64))
  ) as Partial<DecodedFirebaseToken>;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== PROJECT_ID) {
    throw new Error('Invalid aud');
  }
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) {
    throw new Error('Invalid iss');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Invalid sub');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid iat');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Invalid auth_time');
  }

  return {
    uid: payload.sub,
    email: String(payload.email || ''),
    email_verified: payload.email_verified === true,
    auth_time: payload.auth_time,
    aud: payload.aud,
    iss: payload.iss,
    sub: payload.sub,
    exp: payload.exp,
    iat: payload.iat,
  };
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signDeviceSessionToken(
  payload: DeviceTokenPayload,
  secret: string
): Promise<string> {
  const bodyBytes = new TextEncoder().encode(JSON.stringify(payload));
  const body = uint8ArrayToBase64Url(bodyBytes);
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const sig = uint8ArrayToBase64Url(new Uint8Array(sigBuf));
  return `${body}.${sig}`;
}

async function verifyDeviceSessionToken(
  token: string,
  secret: string
): Promise<DeviceTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToUint8Array(sig);
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(body)
    );
    if (!ok) return null;

    const parsed = JSON.parse(
      new TextDecoder().decode(base64UrlToUint8Array(body))
    ) as Partial<DeviceTokenPayload>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      typeof parsed.deviceId !== 'string' ||
      !parsed.deviceId ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.email !== 'string' ||
      !parsed.email ||
      typeof parsed.sessionEpoch !== 'number' ||
      !Number.isFinite(parsed.sessionEpoch)
    ) {
      return null;
    }
    return {
      deviceId: parsed.deviceId,
      uid: parsed.uid,
      email: parsed.email,
      sessionEpoch: parsed.sessionEpoch,
      issuedAt: typeof parsed.issuedAt === 'number' && Number.isFinite(parsed.issuedAt) ? parsed.issuedAt : 0,
    };
  } catch {
    return null;
  }
}

class KvUnavailableError extends Error {
  constructor(message = 'Stockage KV temporairement indisponible.') {
    super(message);
    this.name = 'KvUnavailableError';
  }
}

class StoredDeviceCorruptedError extends Error {
  constructor(message = 'État d’appareil stocké corrompu.') {
    super(message);
    this.name = 'StoredDeviceCorruptedError';
  }
}

function isValidStoredDeviceState(value: unknown): value is ServerDeviceState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Partial<ServerDeviceState>;
  return (
    isValidDeviceId(v.deviceId) &&
    typeof v.uid === 'string' &&
    typeof v.email === 'string' &&
    typeof v.label === 'string' &&
    typeof v.sessionEpoch === 'number' &&
    Number.isInteger(v.sessionEpoch) &&
    v.sessionEpoch >= 1 &&
    (v.status === 'active' || v.status === 'revoked')
  );
}

async function getDeviceState(env: Env, deviceId: string): Promise<ServerDeviceState | null> {
  if (!isValidDeviceId(deviceId)) return null;
  if (env.CAP_SAVOIR_KV) {
    let raw: string | null;
    try {
      raw = await env.CAP_SAVOIR_KV.get(`device:${deviceId}`);
    } catch {
      throw new KvUnavailableError('Lecture KV impossible pour vérifier l’état de l’appareil.');
    }
    if (raw === null) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new StoredDeviceCorruptedError('Entrée KV appareil illisible.');
    }
    if (!isValidStoredDeviceState(parsed) || parsed.deviceId !== deviceId) {
      throw new StoredDeviceCorruptedError('Entrée KV appareil invalide.');
    }
    return parsed;
  }
  return memoryDevices.get(deviceId) || null;
}

async function saveDeviceState(env: Env, state: ServerDeviceState): Promise<void> {
  if (env.CAP_SAVOIR_KV) {
    try {
      await env.CAP_SAVOIR_KV.put(`device:${state.deviceId}`, JSON.stringify(state));
    } catch {
      throw new KvUnavailableError('Écriture KV impossible lors de la synchronisation de l’appareil.');
    }
  }
  memoryDevices.set(state.deviceId, state);
}

type SyncDeviceResult =
  | {
      ok: true;
      firestoreStatus: 'found' | 'not_found';
      state: ServerDeviceState | null;
    }
  | {
      ok: false;
      status: 403 | 503;
      code: string;
      error: string;
    };

async function syncDeviceStateFromFirestore(
  env: Env,
  idToken: string,
  deviceId: string
): Promise<SyncDeviceResult> {
  if (!isValidDeviceId(deviceId)) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_ID_INVALID',
      error: 'Identifiant d’appareil invalide.',
    };
  }

  let kvState: ServerDeviceState | null = null;
  try {
    kvState = await getDeviceState(env, deviceId);
  } catch (err) {
    if (err instanceof KvUnavailableError) {
      return {
        ok: false,
        status: 503,
        code: 'KV_UNAVAILABLE',
        error: err.message,
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: err instanceof Error ? err.message : 'État d’appareil invalide.',
    };
  }

  let res: Response;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/devices/${encodeURIComponent(deviceId)}`;
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error: 'Vérification de sécurité impossible : Firestore inaccessible ou délai dépassé.',
    };
  }

  if (res.status === 404) {
    return {
      ok: true,
      firestoreStatus: 'not_found',
      state: kvState,
    };
  }

  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      status: 403,
      code: 'FIRESTORE_ACCESS_DENIED',
      error: 'Accès refusé lors de la vérification de l’appareil dans Firestore.',
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error: `Vérification de sécurité impossible : Firestore indisponible (HTTP ${res.status}).`,
    };
  }

  let docJson: {
    fields?: {
      tenantId?: { stringValue?: string };
      deviceId?: { stringValue?: string };
      status?: { stringValue?: string };
      sessionEpoch?: { integerValue?: string | number; doubleValue?: number };
      ownerUid?: { stringValue?: string };
      ownerEmail?: { stringValue?: string };
      label?: { stringValue?: string };
      lastSeenAt?: { stringValue?: string };
      revokedAt?: { stringValue?: string };
    };
  };
  try {
    docJson = (await res.json()) as typeof docJson;
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'FIRESTORE_UNAVAILABLE',
      error: 'Réponse Firestore illisible lors de la vérification de l’appareil.',
    };
  }

  const fields = docJson?.fields;
  if (!fields || typeof fields !== 'object') {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: 'Document d’appareil Firestore vide ou invalide.',
    };
  }

  if (fields.tenantId?.stringValue !== 'cap_savoir') {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: 'Locataire d’appareil invalide ou absent dans Firestore.',
    };
  }

  const fsDeviceId = fields.deviceId?.stringValue;
  if (!isValidDeviceId(fsDeviceId) || fsDeviceId !== deviceId) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_ID_MISMATCH',
      error: 'Identifiant d’appareil incohérent dans Firestore.',
    };
  }

  const rawStatus = fields.status?.stringValue;
  if (rawStatus !== 'active' && rawStatus !== 'revoked') {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: 'Statut d’appareil absent ou invalide dans Firestore.',
    };
  }

  const fsUid = typeof fields.ownerUid?.stringValue === 'string' ? fields.ownerUid.stringValue.trim() : '';
  const fsEmail =
    typeof fields.ownerEmail?.stringValue === 'string'
      ? fields.ownerEmail.stringValue.trim().toLowerCase()
      : '';
  if (!fsUid || !isValidEmailAddress(fsEmail)) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: 'Identité propriétaire absente ou invalide sur le document d’appareil.',
    };
  }

  const rawEpochVal = fields.sessionEpoch?.integerValue ?? fields.sessionEpoch?.doubleValue;
  const fsEpoch = rawEpochVal === undefined ? NaN : Number(rawEpochVal);
  if (!Number.isInteger(fsEpoch) || fsEpoch < 1) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_INVALID_STATE',
      error: 'SessionEpoch absent ou invalide dans Firestore.',
    };
  }

  // Rejeter toute divergence de propriétaire entre KV (si présent avec identité) et Firestore
  if (
    kvState &&
    ((kvState.uid && kvState.uid !== fsUid) ||
      (kvState.email && kvState.email.toLowerCase() !== fsEmail))
  ) {
    return {
      ok: false,
      status: 403,
      code: 'DEVICE_OWNERSHIP_CONFLICT',
      error: 'Incohérence de propriété détectée entre le cache Edge et Firestore.',
    };
  }

  const effectiveStatus: 'active' | 'revoked' =
    kvState?.status === 'revoked' || rawStatus === 'revoked' ? 'revoked' : 'active';
  const effectiveEpoch = Math.max(kvState?.sessionEpoch || 0, fsEpoch);

  const merged: ServerDeviceState = {
    deviceId,
    uid: fsUid,
    email: fsEmail,
    label: fields.label?.stringValue || kvState?.label || 'Poste Cap Savoir',
    sessionEpoch: effectiveEpoch,
    status: effectiveStatus,
    enrolledAt: kvState?.enrolledAt || fields.lastSeenAt?.stringValue || new Date().toISOString(),
    ...(fields.revokedAt?.stringValue
      ? { revokedAt: fields.revokedAt.stringValue }
      : kvState?.revokedAt
        ? { revokedAt: kvState.revokedAt }
        : {}),
  };

  try {
    await saveDeviceState(env, merged);
  } catch (err) {
    if (err instanceof KvUnavailableError) {
      // Ne jamais autoriser un appareil actif si la persistance KV échoue ;
      // si l'appareil est déjà confirmé révoqué, retourner l'état révoqué pour bloquer immédiatement.
      if (effectiveStatus === 'revoked') {
        return {
          ok: true,
          firestoreStatus: 'found',
          state: merged,
        };
      }
      return {
        ok: false,
        status: 503,
        code: 'KV_UNAVAILABLE',
        error: err.message,
      };
    }
    throw err;
  }

  return {
    ok: true,
    firestoreStatus: 'found',
    state: merged,
  };
}

async function getAuthorizedEmails(env: Env): Promise<Set<string>> {
  if (env.CAP_SAVOIR_KV) {
    let raw: string | null;
    try {
      raw = await env.CAP_SAVOIR_KV.get('config:whitelist');
    } catch {
      throw new KvUnavailableError('Lecture KV impossible pour vérifier la liste autorisée.');
    }
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as string[];
        const s = new Set<string>([OWNER_EMAIL]);
        for (const em of parsed) {
          if (typeof em === 'string') {
            const cleaned = em.toLowerCase().trim();
            if (isValidEmailAddress(cleaned)) s.add(cleaned);
          }
        }
        return s;
      } catch {
        throw new KvUnavailableError('Liste autorisée KV corrompue.');
      }
    }
  }
  return memoryAuthorizedEmails;
}

async function saveAuthorizedEmails(env: Env, emails: string[]): Promise<number> {
  const nextSet = new Set<string>([OWNER_EMAIL]);
  for (const em of emails) {
    if (typeof em === 'string') {
      const cleaned = em.toLowerCase().trim();
      if (isValidEmailAddress(cleaned)) {
        nextSet.add(cleaned);
      }
    }
  }
  const list = Array.from(nextSet);
  if (env.CAP_SAVOIR_KV) {
    try {
      await env.CAP_SAVOIR_KV.put('config:whitelist', JSON.stringify(list));
    } catch {
      throw new KvUnavailableError('Écriture KV impossible pour la liste autorisée.');
    }
  }
  memoryAuthorizedEmails.clear();
  for (const em of nextSet) memoryAuthorizedEmails.add(em);
  roleCache.clear();
  return list.length;
}

async function getMinAuthTimeSeconds(env: Env): Promise<number> {
  if (env.CAP_SAVOIR_KV) {
    let raw: string | null;
    try {
      raw = await env.CAP_SAVOIR_KV.get('config:minAuthTime');
    } catch {
      throw new KvUnavailableError('Lecture KV impossible pour vérifier le seuil de session.');
    }
    if (raw && !Number.isNaN(Number(raw))) {
      return Math.max(memoryMinAuthTimeSeconds, Number(raw));
    }
  }
  return memoryMinAuthTimeSeconds;
}

async function setMinAuthTimeSeconds(env: Env, value: number): Promise<number> {
  const current = await getMinAuthTimeSeconds(env);
  const nextMin = Math.max(current, value);
  if (env.CAP_SAVOIR_KV) {
    try {
      await env.CAP_SAVOIR_KV.put('config:minAuthTime', String(nextMin));
    } catch {
      throw new KvUnavailableError('Écriture KV impossible pour le seuil de session.');
    }
  }
  memoryMinAuthTimeSeconds = nextMin;
  return memoryMinAuthTimeSeconds;
}

async function fetchFirestoreAccountRole(
  idToken: string,
  normalizedEmail: string
): Promise<{ active: boolean; role: 'owner' | 'staff' } | null> {
  if (!isValidEmailAddress(normalizedEmail)) return null;
  const cached = roleCache.get(normalizedEmail);
  if (cached && cached.expiresAtMs > Date.now()) {
    return { active: cached.active, role: cached.role };
  }

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/authorizedUsers/${encodeURIComponent(normalizedEmail)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (res.status === 404 || res.status === 403) {
      roleCache.set(normalizedEmail, { active: false, role: 'staff', expiresAtMs: Date.now() + 15_000 });
      return { active: false, role: 'staff' };
    }
    if (!res.ok) return null;
    const docJson = (await res.json()) as {
      fields?: { status?: { stringValue?: string }; role?: { stringValue?: string } };
    };
    const active = docJson.fields?.status?.stringValue === 'active';
    const role: 'owner' | 'staff' =
      docJson.fields?.role?.stringValue === 'owner' ? 'owner' : 'staff';
    roleCache.set(normalizedEmail, { active, role, expiresAtMs: Date.now() + 30_000 });
    return { active, role };
  } catch {
    return null;
  }
}

async function syncMinAuthTimeFromFirestore(env: Env, idToken: string): Promise<void> {
  if (Date.now() - lastSecuritySyncMs < 30_000) return;
  lastSecuritySyncMs = Date.now();
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/settings/security`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return;
    const docJson = (await res.json()) as {
      fields?: {
        minAuthTimeSeconds?: { integerValue?: string; doubleValue?: number };
      };
    };
    const rawVal =
      docJson.fields?.minAuthTimeSeconds?.integerValue ??
      docJson.fields?.minAuthTimeSeconds?.doubleValue;
    const parsed = Number(rawVal);
    const nowSec = Math.floor(Date.now() / 1000);
    const currentMin = await getMinAuthTimeSeconds(env);
    if (Number.isFinite(parsed) && parsed > currentMin && parsed <= nowSec + 120) {
      await setMinAuthTimeSeconds(env, Math.floor(parsed));
    }
  } catch {
    // Fallback silencieux sur KV / mémoire
  }
}

async function parseJsonBody(
  request: Request
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  let raw = '';
  try {
    raw = await request.text();
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Corps de requête illisible.' }, 400) };
  }

  if (raw.length > 512 * 1024) {
    return { ok: false, response: jsonResponse({ error: 'Corps de requête trop volumineux.' }, 413) };
  }

  if (!raw.trim()) {
    return { ok: true, body: {} };
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: jsonResponse({ error: 'Corps de requête JSON invalide.' }, 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Corps de requête JSON invalide.' }, 400) };
  }
}

async function authenticateRequest(
  request: Request,
  env: Env
): Promise<{ decoded?: DecodedFirebaseToken; idToken?: string; userRole?: 'owner' | 'staff'; errorResponse?: Response }> {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { errorResponse: jsonResponse({ error: 'Authentification Google requise.' }, 401) };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await verifyFirebaseIdToken(idToken);
    if (!decoded.email || decoded.email_verified !== true) {
      return { errorResponse: jsonResponse({ error: 'Adresse Google non vérifiée.' }, 403) };
    }
    const normalizedEmail = decoded.email.toLowerCase();

    let resolvedRole: 'owner' | 'staff' = normalizedEmail === OWNER_EMAIL ? 'owner' : 'staff';
    if (normalizedEmail !== OWNER_EMAIL) {
      const liveAccount = await fetchFirestoreAccountRole(idToken, normalizedEmail);
      if (liveAccount !== null) {
        if (!liveAccount.active) {
          memoryAuthorizedEmails.delete(normalizedEmail);
          return {
            errorResponse: jsonResponse(
              { error: 'Accès refusé : ce compte Google n’est pas autorisé par le propriétaire.' },
              403
            ),
          };
        }
        memoryAuthorizedEmails.add(normalizedEmail);
        resolvedRole = liveAccount.role;
      } else {
        const whitelist = await getAuthorizedEmails(env);
        if (!whitelist.has(normalizedEmail)) {
          return {
            errorResponse: jsonResponse(
              { error: 'Accès refusé : ce compte Google n’est pas autorisé par le propriétaire.' },
              403
            ),
          };
        }
      }
    }

    await syncMinAuthTimeFromFirestore(env, idToken);

    const minAuthTime = await getMinAuthTimeSeconds(env);
    if (decoded.auth_time < minAuthTime) {
      return {
        errorResponse: jsonResponse(
          {
            error: 'Session expirée suite à une coupure de sécurité. Veuillez vous reconnecter.',
            code: 'SESSION_CUTOFF',
          },
          401
        ),
      };
    }
    return { decoded, idToken, userRole: resolvedRole };
  } catch (err) {
    if (err instanceof KvUnavailableError) {
      return {
        errorResponse: jsonResponse(
          { error: err.message, code: 'KV_UNAVAILABLE' },
          503
        ),
      };
    }
    return {
      errorResponse: jsonResponse({ error: 'Jeton d’authentification invalide ou expiré.' }, 401),
    };
  }
}

async function verifyActiveDeviceRequest(
  request: Request,
  env: Env,
  decoded: DecodedFirebaseToken,
  idToken: string,
  secret: string
): Promise<{ deviceSession?: DeviceTokenPayload; errorResponse?: Response }> {
  const rawDeviceToken = request.headers.get('x-device-session');
  if (!rawDeviceToken) {
    return { errorResponse: jsonResponse({ error: 'Jeton de session d’appareil manquant.' }, 401) };
  }

  const payload = await verifyDeviceSessionToken(rawDeviceToken, secret);
  if (!payload) {
    return { errorResponse: jsonResponse({ error: 'Jeton de session d’appareil invalide.' }, 401) };
  }

  if (!isValidDeviceId(payload.deviceId)) {
    return {
      errorResponse: jsonResponse(
        { error: 'Identifiant d’appareil invalide.', code: 'DEVICE_ID_INVALID' },
        403
      ),
    };
  }

  if (!Number.isInteger(payload.sessionEpoch) || payload.sessionEpoch < 1) {
    return {
      errorResponse: jsonResponse(
        { error: 'SessionEpoch d’appareil invalide.', code: 'DEVICE_SESSION_MISMATCH' },
        403
      ),
    };
  }

  const tokenEmail = decoded.email.toLowerCase();
  if (payload.uid !== decoded.uid || payload.email.toLowerCase() !== tokenEmail) {
    return {
      errorResponse: jsonResponse(
        { error: 'Incohérence identité/appareil.', code: 'IDENTITY_MISMATCH' },
        403
      ),
    };
  }

  // 1. Contrôle barrière KV préalable (bloque immédiatement toute révocation Edge enregistrée)
  let kvState: ServerDeviceState | null = null;
  try {
    kvState = await getDeviceState(env, payload.deviceId);
  } catch (err) {
    if (err instanceof KvUnavailableError) {
      return {
        errorResponse: jsonResponse(
          { error: err.message, code: 'KV_UNAVAILABLE' },
          503
        ),
      };
    }
    return {
      errorResponse: jsonResponse(
        { error: 'État d’appareil invalide dans le stockage Edge.', code: 'DEVICE_INVALID_STATE' },
        403
      ),
    };
  }

  if (kvState) {
    if (kvState.status === 'revoked') {
      return {
        errorResponse: jsonResponse(
          {
            error: 'Cet appareil a été révoqué par le propriétaire.',
            code: 'DEVICE_REVOKED',
          },
          403
        ),
      };
    }
    if (kvState.status !== 'active') {
      return {
        errorResponse: jsonResponse(
          { error: 'Statut d’appareil non actif.', code: 'DEVICE_INVALID_STATE' },
          403
        ),
      };
    }
    if (kvState.deviceId !== payload.deviceId) {
      return {
        errorResponse: jsonResponse(
          { error: 'Identifiant d’appareil incohérent.', code: 'DEVICE_ID_MISMATCH' },
          403
        ),
      };
    }
    if (!kvState.uid || kvState.uid !== decoded.uid || !kvState.email || kvState.email.toLowerCase() !== tokenEmail) {
      return {
        errorResponse: jsonResponse(
          { error: 'Incohérence propriétaire de l’appareil.', code: 'DEVICE_OWNERSHIP_MISMATCH' },
          403
        ),
      };
    }
    if (kvState.sessionEpoch > payload.sessionEpoch) {
      return {
        errorResponse: jsonResponse(
          {
            error: 'Cet appareil a été révoqué ou sa session est obsolète.',
            code: 'DEVICE_REVOKED',
          },
          403
        ),
      };
    }
    if (kvState.sessionEpoch !== payload.sessionEpoch) {
      return {
        errorResponse: jsonResponse(
          {
            error: 'SessionEpoch d’appareil incohérent.',
            code: 'DEVICE_SESSION_MISMATCH',
          },
          403
        ),
      };
    }
  }

  // 2. Vérification autoritaire en direct contre Firestore (jamais de fallback positif sur cache expiré/erreur)
  const syncResult = await syncDeviceStateFromFirestore(env, idToken, payload.deviceId);
  if (!syncResult.ok) {
    return {
      errorResponse: jsonResponse(
        { error: syncResult.error, code: syncResult.code },
        syncResult.status
      ),
    };
  }

  if (syncResult.firestoreStatus === 'not_found' || !syncResult.state) {
    return {
      errorResponse: jsonResponse(
        {
          error: 'Appareil inconnu ou document Firestore inexistant.',
          code: 'DEVICE_UNKNOWN',
        },
        403
      ),
    };
  }

  const state = syncResult.state;
  if (state.status === 'revoked') {
    return {
      errorResponse: jsonResponse(
        {
          error: 'Cet appareil a été révoqué par le propriétaire.',
          code: 'DEVICE_REVOKED',
        },
        403
      ),
    };
  }

  if (state.status !== 'active') {
    return {
      errorResponse: jsonResponse(
        { error: 'Statut d’appareil invalide ou non actif.', code: 'DEVICE_INVALID_STATE' },
        403
      ),
    };
  }

  if (state.deviceId !== payload.deviceId) {
    return {
      errorResponse: jsonResponse(
        { error: 'Identifiant d’appareil incohérent.', code: 'DEVICE_ID_MISMATCH' },
        403
      ),
    };
  }

  if (!state.uid || state.uid !== decoded.uid || !state.email || state.email.toLowerCase() !== tokenEmail) {
    return {
      errorResponse: jsonResponse(
        { error: 'Incohérence propriétaire de l’appareil.', code: 'DEVICE_OWNERSHIP_MISMATCH' },
        403
      ),
    };
  }

  if (state.sessionEpoch > payload.sessionEpoch) {
    return {
      errorResponse: jsonResponse(
        {
          error: 'Cet appareil a été révoqué ou sa session est obsolète.',
          code: 'DEVICE_REVOKED',
        },
        403
      ),
    };
  }

  if (state.sessionEpoch !== payload.sessionEpoch) {
    return {
      errorResponse: jsonResponse(
        {
          error: 'SessionEpoch d’appareil incohérent.',
          code: 'DEVICE_SESSION_MISMATCH',
        },
        403
      ),
    };
  }

  return { deviceSession: payload };
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api\/?/, '');
  const method = request.method.toUpperCase();

  if (method === 'GET' && subPath === 'health') {
    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    return jsonResponse({
      status: 'ok',
      runtime: 'cloudflare-pages-functions',
      deviceSecretConfigured: Boolean(env.DEVICE_SESSION_SECRET && env.DEVICE_SESSION_SECRET.length >= 16),
      timezone: 'Africa/Abidjan',
      abidjanDate,
      abidjanDateTime,
      epochMs: Date.now(),
    });
  }

  if (method !== 'POST') {
    return jsonResponse({ error: 'Méthode non autorisée.' }, 405);
  }

  const secret = env.DEVICE_SESSION_SECRET;
  if (!secret || secret.length < 16) {
    return jsonResponse(
      {
        error:
          'Configuration serveur incomplète : définissez la variable secrète DEVICE_SESSION_SECRET dans Cloudflare Pages.',
      },
      500
    );
  }

  const authResult = await authenticateRequest(request, env);
  if (authResult.errorResponse || !authResult.decoded || !authResult.userRole || !authResult.idToken) {
    return authResult.errorResponse!;
  }
  const decoded = authResult.decoded;
  const idToken = authResult.idToken;
  const userRole = authResult.userRole;

  if (subPath === 'auth/device/enroll') {
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.body;

    const email = decoded.email.toLowerCase();
    const uid = decoded.uid;
    const isOwner = userRole === 'owner';

    let existing: ServerDeviceState | null = null;
    if (typeof body.deviceId === 'string' && isValidDeviceId(body.deviceId)) {
      const syncResult = await syncDeviceStateFromFirestore(env, idToken, body.deviceId);
      if (!syncResult.ok) {
        return jsonResponse(
          { error: syncResult.error, code: syncResult.code },
          syncResult.status
        );
      }
      existing = syncResult.state;
    }

    const validation = validateDeviceEnrollRequest({
      deviceId: body.deviceId,
      label: body.label,
      minAuthTimeSeconds: body.minAuthTimeSeconds,
      revokedDeviceIds: body.revokedDeviceIds,
      actorUid: uid,
      actorEmail: email,
      isOwner,
      existingDevice: existing,
    });

    if (!validation.ok) {
      return jsonResponse(
        {
          error: validation.error,
          ...(validation.code ? { code: validation.code } : {}),
        },
        validation.status
      );
    }

    try {
      if (validation.validMinAuthTimeSeconds !== null) {
        const currentMin = await getMinAuthTimeSeconds(env);
        if (validation.validMinAuthTimeSeconds > currentMin) {
          const updatedMin = await setMinAuthTimeSeconds(env, validation.validMinAuthTimeSeconds);
          if (decoded.auth_time < updatedMin) {
            return jsonResponse(
              {
                error: 'Session antérieure à la coupure de sécurité. Reconnexion Google requise.',
                code: 'SESSION_CUTOFF',
              },
              401
            );
          }
        }
      }

      for (const revId of validation.validRevokedDeviceIds) {
        const prev = await getDeviceState(env, revId).catch((err) => {
          if (err instanceof KvUnavailableError) throw err;
          return null;
        });
        await saveDeviceState(env, {
          deviceId: revId,
          uid: prev?.uid || '',
          email: prev?.email || '',
          label: prev?.label || 'Appareil révoqué',
          sessionEpoch: (prev?.sessionEpoch || 1) + 1,
          status: 'revoked',
          enrolledAt: prev?.enrolledAt || new Date().toISOString(),
          revokedAt: new Date().toISOString(),
        });
      }

      const postRevokeExisting = await getDeviceState(env, validation.deviceId);
      if (postRevokeExisting && postRevokeExisting.status === 'revoked') {
        return jsonResponse(
          {
            error: 'Cet appareil a été révoqué et ne peut plus accéder aux données.',
            code: 'DEVICE_REVOKED',
          },
          403
        );
      }

      const sessionEpoch = postRevokeExisting ? postRevokeExisting.sessionEpoch : 1;

      await saveDeviceState(env, {
        deviceId: validation.deviceId,
        uid,
        email,
        label: validation.sanitizedLabel,
        sessionEpoch,
        status: 'active',
        enrolledAt: postRevokeExisting?.enrolledAt || new Date().toISOString(),
      });

      const deviceSessionToken = await signDeviceSessionToken(
        {
          deviceId: validation.deviceId,
          uid,
          email,
          sessionEpoch,
          issuedAt: Math.floor(Date.now() / 1000),
        },
        secret
      );

      const { abidjanDate, abidjanDateTime } = getAbidjanNow();
      return jsonResponse({
        deviceId: validation.deviceId,
        sessionEpoch,
        deviceSessionToken,
        abidjanDate,
        abidjanDateTime,
      });
    } catch (err) {
      if (err instanceof KvUnavailableError) {
        return jsonResponse({ error: err.message, code: 'KV_UNAVAILABLE' }, 503);
      }
      if (err instanceof StoredDeviceCorruptedError) {
        return jsonResponse({ error: err.message, code: 'DEVICE_INVALID_STATE' }, 403);
      }
      throw err;
    }
  }

  // Routes protégées par jeton de session d'appareil actif
  const devResult = await verifyActiveDeviceRequest(request, env, decoded, idToken, secret);
  if (devResult.errorResponse || !devResult.deviceSession) {
    return devResult.errorResponse!;
  }

  if (subPath === 'auth/device/verify' || subPath === 'operations/authorize') {
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    if (
      parsedBody.body.deviceId !== undefined &&
      parsedBody.body.deviceId !== devResult.deviceSession.deviceId
    ) {
      return jsonResponse(
        {
          error: 'Identifiant d’appareil incohérent avec la session.',
          code: 'DEVICE_ID_MISMATCH',
        },
        403
      );
    }

    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    if (subPath === 'auth/device/verify') {
      return jsonResponse({
        valid: true,
        abidjanDate,
        abidjanDateTime,
      });
    }
    return jsonResponse({
      authorized: true,
      abidjanDate,
      abidjanDateTime,
    });
  }

  if (subPath === 'auth/device/revoke') {
    if (userRole !== 'owner') {
      return jsonResponse({ error: 'Seul le propriétaire peut révoquer un appareil.' }, 403);
    }
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const { targetDeviceId } = parsedBody.body as { targetDeviceId?: unknown };

    if (!isValidDeviceId(targetDeviceId)) {
      return jsonResponse({ error: 'Identifiant cible invalide ou manquant.' }, 400);
    }

    try {
      const syncTarget = await syncDeviceStateFromFirestore(env, idToken, targetDeviceId);
      const existing = syncTarget.ok
        ? syncTarget.state
        : await getDeviceState(env, targetDeviceId).catch((err) => {
            if (err instanceof KvUnavailableError) throw err;
            return null;
          });
      const nextEpoch = (existing?.sessionEpoch || 1) + 1;
      await saveDeviceState(env, {
        deviceId: targetDeviceId,
        uid: existing?.uid || '',
        email: existing?.email || OWNER_EMAIL,
        label: existing?.label || 'Appareil révoqué',
        sessionEpoch: nextEpoch,
        status: 'revoked',
        enrolledAt: existing?.enrolledAt || new Date().toISOString(),
        revokedAt: new Date().toISOString(),
      });

      return jsonResponse({ revoked: true, targetDeviceId, sessionEpoch: nextEpoch });
    } catch (err) {
      if (err instanceof KvUnavailableError) {
        return jsonResponse({ error: err.message, code: 'KV_UNAVAILABLE' }, 503);
      }
      throw err;
    }
  }

  if (subPath === 'auth/device/cut-all-sessions') {
    if (userRole !== 'owner') {
      return jsonResponse({ error: 'Action réservée au propriétaire.' }, 403);
    }
    try {
      const updated = await setMinAuthTimeSeconds(env, decoded.auth_time);
      return jsonResponse({ ok: true, minAuthTimeSeconds: updated });
    } catch (err) {
      if (err instanceof KvUnavailableError) {
        return jsonResponse({ error: err.message, code: 'KV_UNAVAILABLE' }, 503);
      }
      throw err;
    }
  }

  if (subPath === 'auth/users/sync-whitelist') {
    if (userRole !== 'owner') {
      return jsonResponse({ error: 'Action réservée au propriétaire.' }, 403);
    }
    const parsedBody = await parseJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const { activeEmails } = parsedBody.body as { activeEmails?: unknown };
    try {
      const count = await saveAuthorizedEmails(env, Array.isArray(activeEmails) ? activeEmails : []);
      return jsonResponse({ ok: true, count });
    } catch (err) {
      if (err instanceof KvUnavailableError) {
        return jsonResponse({ error: err.message, code: 'KV_UNAVAILABLE' }, 503);
      }
      throw err;
    }
  }

  return jsonResponse({ error: 'Point de terminaison API introuvable.' }, 404);
}
