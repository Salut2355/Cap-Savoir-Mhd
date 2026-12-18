import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  isValidDeviceId,
  isValidEmailAddress,
  OWNER_EMAIL,
  type ServerDeviceState,
  validateDeviceEnrollRequest,
} from './src/lib/devicePolicy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

// Secret HMAC en mémoire / variable d'environnement serveur (jamais exposé au client)
const ENV_DEVICE_SECRET = process.env.DEVICE_SESSION_SECRET;
if (process.env.NODE_ENV === 'production' && (!ENV_DEVICE_SECRET || ENV_DEVICE_SECRET.length < 16)) {
  console.warn(
    '[CAP SAVOIR] DEVICE_SESSION_SECRET absent ou trop court en production : secret éphémère utilisé (les jetons d’appareil seront invalidés au redémarrage).'
  );
}
const DEVICE_SESSION_SECRET =
  ENV_DEVICE_SECRET && ENV_DEVICE_SECRET.length >= 16
    ? ENV_DEVICE_SECRET
    : crypto.randomBytes(32).toString('hex');

const PROJECT_ID = firebaseConfig.projectId;
const DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const PORT = Number(process.env.PORT || 3000);

// Registre serveur actif (synchronisé avec l'état Firestore)
const deviceRegistry = new Map<string, ServerDeviceState>();
const deviceFirestoreSyncMs = new Map<string, number>();
const authorizedEmails = new Set<string>([OWNER_EMAIL]);
const roleCache = new Map<string, { active: boolean; role: 'owner' | 'staff'; expiresAtMs: number }>();
let serverMinAuthTimeSeconds = 0;
let lastSecuritySyncMs = 0;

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

interface DeviceTokenPayload {
  deviceId: string;
  uid: string;
  email: string;
  sessionEpoch: number;
  issuedAt: number;
}

function signDeviceSessionToken(payload: DeviceTokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', DEVICE_SESSION_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyDeviceSessionToken(token: string): DeviceTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', DEVICE_SESSION_SECRET)
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DeviceTokenPayload;
    if (!parsed.deviceId || !parsed.uid || !parsed.email || !parsed.sessionEpoch) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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

async function syncMinAuthTimeFromFirestore(idToken: string): Promise<void> {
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
    if (Number.isFinite(parsed) && parsed > serverMinAuthTimeSeconds && parsed <= nowSec + 120) {
      serverMinAuthTimeSeconds = Math.floor(parsed);
    }
  } catch {
    // Fallback silencieux sur le seuil en mémoire
  }
}

async function syncDeviceStateFromFirestore(
  idToken: string,
  deviceId: string,
  forceRefresh = false
): Promise<ServerDeviceState | null> {
  if (!isValidDeviceId(deviceId)) return null;
  const cached = deviceRegistry.get(deviceId) || null;
  const lastSync = deviceFirestoreSyncMs.get(deviceId) || 0;
  if (cached && !forceRefresh && Date.now() - lastSync < 30_000) {
    return cached;
  }

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/devices/${encodeURIComponent(deviceId)}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    deviceFirestoreSyncMs.set(deviceId, Date.now());
    if (!res.ok) {
      return cached;
    }
    const docJson = (await res.json()) as {
      fields?: {
        status?: { stringValue?: string };
        sessionEpoch?: { integerValue?: string; doubleValue?: number };
        ownerUid?: { stringValue?: string };
        ownerEmail?: { stringValue?: string };
        label?: { stringValue?: string };
        lastSeenAt?: { stringValue?: string };
        revokedAt?: { stringValue?: string };
      };
    };
    const fields = docJson.fields;
    if (!fields) return cached;
    const rawStatus = fields.status?.stringValue;
    const status: 'active' | 'revoked' = rawStatus === 'revoked' ? 'revoked' : 'active';
    const rawEpoch = Number(
      fields.sessionEpoch?.integerValue ?? fields.sessionEpoch?.doubleValue ?? 1
    );
    const firestoreEpoch = Number.isFinite(rawEpoch) && rawEpoch >= 1 ? Math.floor(rawEpoch) : 1;
    const merged: ServerDeviceState = {
      deviceId,
      uid: fields.ownerUid?.stringValue || cached?.uid || '',
      email: (fields.ownerEmail?.stringValue || cached?.email || '').toLowerCase(),
      label: fields.label?.stringValue || cached?.label || 'Poste Cap Savoir',
      sessionEpoch: Math.max(cached?.sessionEpoch || 1, firestoreEpoch),
      status: cached?.status === 'revoked' || status === 'revoked' ? 'revoked' : 'active',
      enrolledAt: cached?.enrolledAt || fields.lastSeenAt?.stringValue || new Date().toISOString(),
      ...(fields.revokedAt?.stringValue
        ? { revokedAt: fields.revokedAt.stringValue }
        : cached?.revokedAt
          ? { revokedAt: cached.revokedAt }
          : {}),
    };
    deviceRegistry.set(deviceId, merged);
    return merged;
  } catch {
    return cached;
  }
}

interface AuthenticatedRequest extends Request {
  decodedToken?: DecodedIdToken;
  idToken?: string;
  userRole?: 'owner' | 'staff';
  deviceSession?: DeviceTokenPayload;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification Google requise.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email || decoded.email_verified !== true) {
      res.status(403).json({ error: 'Adresse Google non vérifiée.' });
      return;
    }
    const normalizedEmail = decoded.email.toLowerCase();

    let resolvedRole: 'owner' | 'staff' = normalizedEmail === OWNER_EMAIL ? 'owner' : 'staff';
    if (normalizedEmail !== OWNER_EMAIL) {
      const liveAccount = await fetchFirestoreAccountRole(idToken, normalizedEmail);
      if (liveAccount !== null) {
        if (!liveAccount.active) {
          authorizedEmails.delete(normalizedEmail);
          res.status(403).json({
            error: 'Accès refusé : ce compte Google n’est pas autorisé par le propriétaire.',
          });
          return;
        }
        authorizedEmails.add(normalizedEmail);
        resolvedRole = liveAccount.role;
      } else if (!authorizedEmails.has(normalizedEmail)) {
        res.status(403).json({
          error: 'Accès refusé : ce compte Google n’est pas autorisé par le propriétaire.',
        });
        return;
      }
    }

    await syncMinAuthTimeFromFirestore(idToken);

    if (decoded.auth_time < serverMinAuthTimeSeconds) {
      res.status(401).json({
        error: 'Session expirée suite à une coupure de sécurité. Veuillez vous reconnecter.',
        code: 'SESSION_CUTOFF',
      });
      return;
    }

    req.decodedToken = decoded;
    req.idToken = idToken;
    req.userRole = resolvedRole;
    next();
  } catch {
    res.status(401).json({ error: 'Jeton d’authentification invalide ou expiré.' });
  }
}

async function requireActiveDeviceSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const rawDeviceToken = req.headers['x-device-session'];
  if (typeof rawDeviceToken !== 'string' || !rawDeviceToken) {
    res.status(401).json({ error: 'Jeton de session d’appareil manquant.' });
    return;
  }

  const payload = verifyDeviceSessionToken(rawDeviceToken);
  if (!payload) {
    res.status(401).json({ error: 'Jeton de session d’appareil invalide.' });
    return;
  }

  if (req.decodedToken) {
    const tokenEmail = (req.decodedToken.email || '').toLowerCase();
    if (payload.uid !== req.decodedToken.uid || payload.email.toLowerCase() !== tokenEmail) {
      res.status(403).json({ error: 'Incohérence identité/appareil.' });
      return;
    }
  }

  const state = req.idToken
    ? await syncDeviceStateFromFirestore(req.idToken, payload.deviceId)
    : deviceRegistry.get(payload.deviceId) || null;
  if (state && (state.status === 'revoked' || state.sessionEpoch > payload.sessionEpoch)) {
    res.status(403).json({
      error: 'Cet appareil a été révoqué par le propriétaire.',
      code: 'DEVICE_REVOKED',
    });
    return;
  }

  if (state && state.uid && req.decodedToken && state.uid !== req.decodedToken.uid) {
    res.status(403).json({ error: 'Incohérence propriétaire de l’appareil.' });
    return;
  }

  req.deviceSession = payload;
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    res.json({
      status: 'ok',
      runtime: 'express-node',
      deviceSecretConfigured: Boolean(ENV_DEVICE_SECRET && ENV_DEVICE_SECRET.length >= 16),
      timezone: 'Africa/Abidjan',
      abidjanDate,
      abidjanDateTime,
      epochMs: Date.now(),
    });
  });

  // Enrôlement et émission du jeton de session d'appareil signé côté serveur
  app.post('/api/auth/device/enroll', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body || {}) as {
      deviceId?: unknown;
      label?: unknown;
      minAuthTimeSeconds?: unknown;
      revokedDeviceIds?: unknown;
    };

    const email = req.decodedToken!.email!.toLowerCase();
    const uid = req.decodedToken!.uid;
    const isOwner = req.userRole === 'owner';
    const existing =
      typeof body.deviceId === 'string'
        ? (req.idToken
            ? await syncDeviceStateFromFirestore(req.idToken, body.deviceId, true)
            : deviceRegistry.get(body.deviceId) || null)
        : null;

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
      res.status(validation.status).json({
        error: validation.error,
        ...(validation.code ? { code: validation.code } : {}),
      });
      return;
    }

    if (validation.validMinAuthTimeSeconds !== null && validation.validMinAuthTimeSeconds > serverMinAuthTimeSeconds) {
      serverMinAuthTimeSeconds = validation.validMinAuthTimeSeconds;
      if (req.decodedToken && req.decodedToken.auth_time < serverMinAuthTimeSeconds) {
        res.status(401).json({
          error: 'Session antérieure à la coupure de sécurité. Reconnexion Google requise.',
          code: 'SESSION_CUTOFF',
        });
        return;
      }
    }

    for (const revId of validation.validRevokedDeviceIds) {
      const prev = deviceRegistry.get(revId);
      deviceRegistry.set(revId, {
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

    // Re-check after applying owner's revocation list in case current device was in revokedDeviceIds
    const postRevokeExisting = deviceRegistry.get(validation.deviceId);
    if (postRevokeExisting && postRevokeExisting.status === 'revoked') {
      res.status(403).json({
        error: 'Cet appareil a été révoqué et ne peut plus accéder aux données.',
        code: 'DEVICE_REVOKED',
      });
      return;
    }

    const sessionEpoch = postRevokeExisting ? postRevokeExisting.sessionEpoch : 1;

    deviceRegistry.set(validation.deviceId, {
      deviceId: validation.deviceId,
      uid,
      email,
      label: validation.sanitizedLabel,
      sessionEpoch,
      status: 'active',
      enrolledAt: postRevokeExisting?.enrolledAt || new Date().toISOString(),
    });

    const deviceSessionToken = signDeviceSessionToken({
      deviceId: validation.deviceId,
      uid,
      email,
      sessionEpoch,
      issuedAt: Math.floor(Date.now() / 1000),
    });

    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    res.json({
      deviceId: validation.deviceId,
      sessionEpoch,
      deviceSessionToken,
      abidjanDate,
      abidjanDateTime,
    });
  });

  app.post(
    '/api/auth/device/verify',
    requireFirebaseAuth,
    requireActiveDeviceSession,
    (_req: AuthenticatedRequest, res: Response) => {
      const { abidjanDate, abidjanDateTime } = getAbidjanNow();
      res.json({
        valid: true,
        abidjanDate,
        abidjanDateTime,
      });
    }
  );

  app.post(
    '/api/auth/device/revoke',
    requireFirebaseAuth,
    requireActiveDeviceSession,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.userRole !== 'owner') {
        res.status(403).json({ error: 'Seul le propriétaire peut révoquer un appareil.' });
        return;
      }

      const { targetDeviceId } = (req.body || {}) as { targetDeviceId?: unknown };
      if (!isValidDeviceId(targetDeviceId)) {
        res.status(400).json({ error: 'Identifiant cible invalide ou manquant.' });
        return;
      }

      const existing = deviceRegistry.get(targetDeviceId);
      const nextEpoch = (existing?.sessionEpoch || 1) + 1;
      deviceRegistry.set(targetDeviceId, {
        deviceId: targetDeviceId,
        uid: existing?.uid || '',
        email: existing?.email || OWNER_EMAIL,
        label: existing?.label || 'Appareil révoqué',
        sessionEpoch: nextEpoch,
        status: 'revoked',
        enrolledAt: existing?.enrolledAt || new Date().toISOString(),
        revokedAt: new Date().toISOString(),
      });

      res.json({ revoked: true, targetDeviceId, sessionEpoch: nextEpoch });
    }
  );

  app.post(
    '/api/auth/device/cut-all-sessions',
    requireFirebaseAuth,
    requireActiveDeviceSession,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.userRole !== 'owner') {
        res.status(403).json({ error: 'Action réservée au propriétaire.' });
        return;
      }

      const cutoff = req.decodedToken!.auth_time;
      serverMinAuthTimeSeconds = Math.max(serverMinAuthTimeSeconds, cutoff);

      res.json({
        ok: true,
        minAuthTimeSeconds: serverMinAuthTimeSeconds,
      });
    }
  );

  app.post(
    '/api/auth/users/sync-whitelist',
    requireFirebaseAuth,
    requireActiveDeviceSession,
    (req: AuthenticatedRequest, res: Response) => {
      if (req.userRole !== 'owner') {
        res.status(403).json({ error: 'Action réservée au propriétaire.' });
        return;
      }
      const { activeEmails } = (req.body || {}) as { activeEmails?: unknown };
      if (Array.isArray(activeEmails)) {
        authorizedEmails.clear();
        authorizedEmails.add(OWNER_EMAIL);
        for (const em of activeEmails) {
          if (typeof em === 'string') {
            const cleaned = em.toLowerCase().trim();
            if (isValidEmailAddress(cleaned)) {
              authorizedEmails.add(cleaned);
            }
          }
        }
        roleCache.clear();
      }
      res.json({ ok: true, count: authorizedEmails.size });
    }
  );

  app.post(
    '/api/operations/authorize',
    requireFirebaseAuth,
    requireActiveDeviceSession,
    (_req: AuthenticatedRequest, res: Response) => {
      const { abidjanDate, abidjanDateTime } = getAbidjanNow();
      res.json({
        authorized: true,
        abidjanDate,
        abidjanDateTime,
      });
    }
  );

  // Gestionnaire propre des erreurs de corps JSON malformés (évite les traces HTML par défaut)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Corps de requête JSON invalide.' });
      return;
    }
    if (req.path.startsWith('/api')) {
      res.status(500).json({ error: 'Erreur interne du serveur API.' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        forwardConsole: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });

    // HMR/WS sont désactivés en mode Aperçu : servir un client Vite sans WebSocket
    // tout en conservant updateStyle/removeStyle/createHotContext/injectQuery pour CSS et modules.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay extends (typeof HTMLElement !== 'undefined' ? HTMLElement : Object) {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*path}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CAP SAVOIR MANAGER actif sur http://0.0.0.0:${PORT}`);
  });
}

startServer();
