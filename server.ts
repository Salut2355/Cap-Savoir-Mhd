import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

// Secret HMAC en mémoire / variable d'environnement serveur (jamais exposé au client)
const DEVICE_SESSION_SECRET =
  process.env.DEVICE_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const OWNER_EMAIL = 'mb853724@gmail.com';
const PORT = Number(process.env.PORT || 3000);

interface ServerDeviceState {
  deviceId: string;
  uid: string;
  email: string;
  label: string;
  sessionEpoch: number;
  status: 'active' | 'revoked';
  enrolledAt: string;
  revokedAt?: string;
}

// Registre serveur actif (synchronisé avec l'état Firestore côté client)
const deviceRegistry = new Map<string, ServerDeviceState>();
const authorizedEmails = new Set<string>([OWNER_EMAIL]);
let serverMinAuthTimeSeconds = 0;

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

interface AuthenticatedRequest extends Request {
  decodedToken?: DecodedIdToken;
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
    if (!authorizedEmails.has(normalizedEmail)) {
      res.status(403).json({
        error: 'Accès refusé : ce compte Google n’est pas autorisé par le propriétaire.',
      });
      return;
    }
    if (decoded.auth_time < serverMinAuthTimeSeconds) {
      res.status(401).json({
        error: 'Session expirée suite à une coupure de sécurité. Veuillez vous reconnecter.',
        code: 'SESSION_CUTOFF',
      });
      return;
    }
    req.decodedToken = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Jeton d’authentification invalide ou expiré.' });
  }
}

function requireActiveDeviceSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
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

  if (req.decodedToken && payload.uid !== req.decodedToken.uid) {
    res.status(403).json({ error: 'Incohérence identité/appareil.' });
    return;
  }

  const state = deviceRegistry.get(payload.deviceId);
  if (state && (state.status === 'revoked' || state.sessionEpoch > payload.sessionEpoch)) {
    res.status(403).json({
      error: 'Cet appareil a été révoqué par le propriétaire.',
      code: 'DEVICE_REVOKED',
    });
    return;
  }

  req.deviceSession = payload;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    res.json({
      status: 'ok',
      timezone: 'Africa/Abidjan',
      abidjanDate,
      abidjanDateTime,
    });
  });

  // Enrôlement et émission du jeton de session d'appareil signé côté serveur
  app.post('/api/auth/device/enroll', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const { deviceId, label, minAuthTimeSeconds, revokedDeviceIds } = req.body as {
      deviceId?: string;
      label?: string;
      minAuthTimeSeconds?: number;
      revokedDeviceIds?: string[];
    };

    if (!deviceId || typeof deviceId !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(deviceId)) {
      res.status(400).json({ error: 'Identifiant d’appareil invalide.' });
      return;
    }

    if (typeof minAuthTimeSeconds === 'number' && minAuthTimeSeconds > serverMinAuthTimeSeconds) {
      serverMinAuthTimeSeconds = minAuthTimeSeconds;
      if (req.decodedToken && req.decodedToken.auth_time < serverMinAuthTimeSeconds) {
        res.status(401).json({
          error: 'Session antérieure à la coupure de sécurité. Reconnexion Google requise.',
          code: 'SESSION_CUTOFF',
        });
        return;
      }
    }

    if (Array.isArray(revokedDeviceIds)) {
      for (const revId of revokedDeviceIds) {
        if (typeof revId === 'string') {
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
      }
    }

    const existing = deviceRegistry.get(deviceId);
    if (existing && existing.status === 'revoked') {
      res.status(403).json({
        error: 'Cet appareil a été révoqué et ne peut plus accéder aux données.',
        code: 'DEVICE_REVOKED',
      });
      return;
    }

    const sessionEpoch = existing ? existing.sessionEpoch : 1;
    const email = req.decodedToken!.email!.toLowerCase();
    const uid = req.decodedToken!.uid;

    deviceRegistry.set(deviceId, {
      deviceId,
      uid,
      email,
      label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 100) : 'Appareil CAP SAVOIR',
      sessionEpoch,
      status: 'active',
      enrolledAt: existing?.enrolledAt || new Date().toISOString(),
    });

    const deviceSessionToken = signDeviceSessionToken({
      deviceId,
      uid,
      email,
      sessionEpoch,
      issuedAt: Math.floor(Date.now() / 1000),
    });

    const { abidjanDate, abidjanDateTime } = getAbidjanNow();
    res.json({
      deviceId,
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
      if (req.decodedToken?.email?.toLowerCase() !== OWNER_EMAIL) {
        res.status(403).json({ error: 'Seul le propriétaire peut révoquer un appareil.' });
        return;
      }

      const { targetDeviceId } = req.body as { targetDeviceId?: string };
      if (!targetDeviceId || typeof targetDeviceId !== 'string') {
        res.status(400).json({ error: 'Identifiant cible manquant.' });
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
      if (req.decodedToken?.email?.toLowerCase() !== OWNER_EMAIL) {
        res.status(403).json({ error: 'Action réservée au propriétaire.' });
        return;
      }

      const cutoff = req.decodedToken.auth_time;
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
      if (req.decodedToken?.email?.toLowerCase() !== OWNER_EMAIL) {
        res.status(403).json({ error: 'Action réservée au propriétaire.' });
        return;
      }
      const { activeEmails } = req.body as { activeEmails?: string[] };
      if (Array.isArray(activeEmails)) {
        authorizedEmails.clear();
        authorizedEmails.add(OWNER_EMAIL);
        for (const em of activeEmails) {
          if (typeof em === 'string' && em.includes('@')) {
            authorizedEmails.add(em.toLowerCase().trim());
          }
        }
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

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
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
