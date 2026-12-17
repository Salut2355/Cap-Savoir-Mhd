import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import firebaseConfig from '../firebase-applet-config.json';
import { onRequest } from '../functions/api/[[route]].ts';
import { OWNER_EMAIL } from '../src/lib/devicePolicy.ts';

const PROJECT_ID = firebaseConfig.projectId;
const TEST_SECRET = 'cap-savoir-test-hmac-secret-32chars-minimum';
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface MockKVEntry {
  value: string;
}

class MockKVNamespace {
  public store = new Map<string, MockKVEntry>();
  public failGet = false;
  public failPut = false;
  public getCalls = 0;
  public putCalls = 0;

  async get(key: string): Promise<string | null> {
    this.getCalls += 1;
    if (this.failGet) {
      throw new Error('KV get failure simulated');
    }
    return this.store.get(key)?.value ?? null;
  }

  async put(key: string, value: string): Promise<void> {
    this.putCalls += 1;
    if (this.failPut) {
      throw new Error('KV put failure simulated');
    }
    this.store.set(key, { value });
  }
}

type FirestoreRouteHandler = (
  url: URL,
  init?: RequestInit
) => Response | Promise<Response>;

let rsaKeyPair: CryptoKeyPair;
let publicJwk: JsonWebKey & { kid: string; alg: string; use: string };
const originalFetch = globalThis.fetch;
let currentFirestoreHandler: FirestoreRouteHandler = () =>
  new Response(JSON.stringify({ error: { code: 404, message: 'Not Found' } }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  });

function b64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlEncodeString(value: string): string {
  return b64UrlEncodeBytes(new TextEncoder().encode(value));
}

async function signTestFirebaseJwt(claims: {
  uid: string;
  email: string;
  email_verified?: boolean;
  auth_time?: number;
}): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: 'p01-test-kid-1' };
  const payload = {
    aud: PROJECT_ID,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    sub: claims.uid,
    email: claims.email,
    email_verified: claims.email_verified ?? true,
    auth_time: claims.auth_time ?? nowSec - 60,
    iat: nowSec - 30,
    exp: nowSec + 3600,
  };
  const signingInput = `${b64UrlEncodeString(JSON.stringify(header))}.${b64UrlEncodeString(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    rsaKeyPair.privateKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${b64UrlEncodeBytes(new Uint8Array(sig))}`;
}

async function signRawDeviceToken(
  payload: Record<string, unknown>,
  secret = TEST_SECRET
): Promise<string> {
  const body = b64UrlEncodeString(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return `${body}.${b64UrlEncodeBytes(new Uint8Array(sig))}`;
}

function makeFirestoreDeviceDoc(fields: {
  tenantId?: string;
  deviceId?: string;
  status?: string;
  ownerUid?: string;
  ownerEmail?: string;
  sessionEpoch?: number | string | null;
  label?: string;
  omitStatus?: boolean;
  omitEpoch?: boolean;
  revokedAt?: string;
}) {
  const docFields: Record<string, unknown> = {};
  if (fields.tenantId !== undefined) {
    docFields.tenantId = { stringValue: fields.tenantId };
  }
  if (fields.deviceId !== undefined) {
    docFields.deviceId = { stringValue: fields.deviceId };
  }
  if (!fields.omitStatus && fields.status !== undefined) {
    docFields.status = { stringValue: fields.status };
  }
  if (fields.ownerUid !== undefined) {
    docFields.ownerUid = { stringValue: fields.ownerUid };
  }
  if (fields.ownerEmail !== undefined) {
    docFields.ownerEmail = { stringValue: fields.ownerEmail };
  }
  if (fields.label !== undefined) {
    docFields.label = { stringValue: fields.label };
  }
  if (!fields.omitEpoch && fields.sessionEpoch !== undefined && fields.sessionEpoch !== null) {
    if (typeof fields.sessionEpoch === 'number' && !Number.isInteger(fields.sessionEpoch)) {
      docFields.sessionEpoch = { doubleValue: fields.sessionEpoch };
    } else {
      docFields.sessionEpoch = { integerValue: String(fields.sessionEpoch) };
    }
  }
  if (fields.revokedAt !== undefined) {
    docFields.revokedAt = { stringValue: fields.revokedAt };
  }
  return new Response(JSON.stringify({ fields: docFields }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function callApi(
  path: string,
  options: {
    method?: string;
    idToken?: string;
    deviceSessionToken?: string;
    body?: Record<string, unknown>;
    kv?: MockKVNamespace;
    omitKv?: boolean;
  } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers = new Headers();
  if (options.idToken) {
    headers.set('Authorization', `Bearer ${options.idToken}`);
  }
  if (options.deviceSessionToken) {
    headers.set('X-Device-Session', options.deviceSessionToken);
  }
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  const request = new Request(`https://app.capsavoir.test/api/${path}`, {
    method: options.method ?? 'POST',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const res = await onRequest({
    request,
    env: {
      DEVICE_SESSION_SECRET: TEST_SECRET,
      ...(options.omitKv ? {} : { CAP_SAVOIR_KV: options.kv ?? new MockKVNamespace() }),
    },
    params: { route: path.split('/') },
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

async function enrollAndCreateFirestoreDevice(params: {
  deviceId: string;
  uid: string;
  email: string;
  kv: MockKVNamespace;
  docs: Map<string, Response | (() => Response | Promise<Response>)>;
}): Promise<{ idToken: string; deviceSessionToken: string }> {
  const idToken = await signTestFirebaseJwt({ uid: params.uid, email: params.email });
  // Initial Firestore state: document does not exist yet
  params.docs.delete(params.deviceId);
  const enrollRes = await callApi('auth/device/enroll', {
    idToken,
    kv: params.kv,
    body: { deviceId: params.deviceId, label: 'Poste Test Direction' },
  });
  assert.equal(enrollRes.status, 200);
  assert.equal(typeof enrollRes.json.deviceSessionToken, 'string');

  // Client then persists the active device document in Firestore
  params.docs.set(params.deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId: params.deviceId,
      status: 'active',
      ownerUid: params.uid,
      ownerEmail: params.email,
      sessionEpoch: 1,
      label: 'Poste Test Direction',
    })
  );

  return {
    idToken,
    deviceSessionToken: String(enrollRes.json.deviceSessionToken),
  };
}

before(async () => {
  rsaKeyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const exported = await crypto.subtle.exportKey('jwk', rsaKeyPair.publicKey);
  publicJwk = {
    ...exported,
    kid: 'p01-test-kid-1',
    alg: 'RS256',
    use: 'sig',
  };

  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (rawUrl === FIREBASE_JWKS_URL) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
    const url = new URL(rawUrl);
    if (url.hostname === 'firestore.googleapis.com') {
      return currentFirestoreHandler(url, init);
    }
    return originalFetch(input, init);
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

function createFirestoreDocStore() {
  const docs = new Map<string, Response | (() => Response | Promise<Response>)>();
  currentFirestoreHandler = async (url: URL) => {
    const match = /\/documents\/([^/]+)\/([^/?]+)$/.exec(url.pathname);
    if (!match) {
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    const [, collection, rawId] = match;
    const docId = decodeURIComponent(rawId);
    if (collection === 'settings' && docId === 'security') {
      return new Response(JSON.stringify({ fields: {} }), { status: 200 });
    }
    if (collection === 'devices') {
      const entry = docs.get(docId);
      if (!entry) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), {
          status: 404,
        });
      }
      return typeof entry === 'function' ? entry() : entry.clone();
    }
    if (collection === 'authorizedUsers') {
      return new Response(
        JSON.stringify({
          fields: {
            status: { stringValue: 'active' },
            role: { stringValue: 'staff' },
          },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
  };
  return docs;
}

test('P0-01 [1/16] Appareil actif et identité correcte -> HTTP 200 sur verify & authorize', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_active_01';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  const verifyRes = await callApi('auth/device/verify', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.json.valid, true);

  const authOpRes = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId, operationId: 'op_pay_001' },
  });
  assert.equal(authOpRes.status, 200);
  assert.equal(authOpRes.json.authorized, true);
});

test('P0-01 [2/16] Appareil inconnu (non enrôlé, absent de KV et Firestore) -> HTTP 403', async () => {
  createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_unknown_02';
  const idToken = await signTestFirebaseJwt({ uid: 'uid_owner_p01', email: OWNER_EMAIL });
  const forgedValidHmacToken = await signRawDeviceToken({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    sessionEpoch: 1,
    issuedAt: Math.floor(Date.now() / 1000),
  });

  const res = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken: forgedValidHmacToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'DEVICE_UNKNOWN');
  assert.notEqual(res.json.authorized, true);
});

test('P0-01 [3/16] Appareil révoqué (dans Firestore ou KV) -> HTTP 403 DEVICE_REVOKED', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_revoked_03';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Simuler une révocation directe côté Firestore (même si KV indique encore active)
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'revoked',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 2,
      revokedAt: '2026-12-10T08:00:00.000Z',
    })
  );

  const res = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'DEVICE_REVOKED');
  assert.notEqual(res.json.authorized, true);
});

test('P0-01 [4/16] UID incorrect (jeton appareil vs Firebase UID ou Firestore ownerUid) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_uid_mismatch_04';

  const { deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Cas 4a : Appel avec un autre UID Firebase pour le même email
  const otherUidToken = await signTestFirebaseJwt({ uid: 'uid_attacker_99', email: OWNER_EMAIL });
  const resTokenUidMismatch = await callApi('operations/authorize', {
    idToken: otherUidToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(resTokenUidMismatch.status, 403);
  assert.equal(resTokenUidMismatch.json.code, 'IDENTITY_MISMATCH');

  // Cas 4b : Jeton appareil aligné sur uid_attacker_99 mais document Firestore détenu par uid_owner_p01
  const kvFresh = new MockKVNamespace();
  const attackerDeviceToken = await signRawDeviceToken({
    deviceId,
    uid: 'uid_attacker_99',
    email: OWNER_EMAIL,
    sessionEpoch: 1,
    issuedAt: Math.floor(Date.now() / 1000),
  });
  const resFirestoreUidMismatch = await callApi('auth/device/verify', {
    idToken: otherUidToken,
    deviceSessionToken: attackerDeviceToken,
    kv: kvFresh,
    body: { deviceId },
  });
  assert.equal(resFirestoreUidMismatch.status, 403);
  assert.equal(resFirestoreUidMismatch.json.code, 'DEVICE_OWNERSHIP_MISMATCH');
});

test('P0-01 [5/16] Email incorrect (jeton appareil vs Firebase email ou Firestore ownerEmail) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_email_mismatch_05';

  const { deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_staff_p01',
    email: 'secretaire@capsavoir.ci',
    kv,
    docs,
  });

  // Cas 5a : Même UID mais email Firebase différent du jeton appareil
  const wrongEmailJwt = await signTestFirebaseJwt({
    uid: 'uid_staff_p01',
    email: 'autre.compte@capsavoir.ci',
  });
  const res5a = await callApi('operations/authorize', {
    idToken: wrongEmailJwt,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res5a.status, 403);
  assert.equal(res5a.json.code, 'IDENTITY_MISMATCH');

  // Cas 5b : Jeton appareil avec autre.compte@capsavoir.ci vs Firestore ownerEmail=secretaire@capsavoir.ci
  const kvFresh = new MockKVNamespace();
  const forgedDevToken = await signRawDeviceToken({
    deviceId,
    uid: 'uid_staff_p01',
    email: 'autre.compte@capsavoir.ci',
    sessionEpoch: 1,
    issuedAt: Math.floor(Date.now() / 1000),
  });
  const res5b = await callApi('operations/authorize', {
    idToken: wrongEmailJwt,
    deviceSessionToken: forgedDevToken,
    kv: kvFresh,
    body: { deviceId },
  });
  assert.equal(res5b.status, 403);
  assert.equal(res5b.json.code, 'DEVICE_OWNERSHIP_MISMATCH');
});

test('P0-01 [6/16] Identifiant d’appareil incorrect (corps requête, champ Firestore ou format invalide) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_id_mismatch_06';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Cas 6a : body.deviceId ne correspond pas au deviceId de la session
  const resBodyMismatch = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId: 'dev_autre_appareil_999' },
  });
  assert.equal(resBodyMismatch.status, 403);
  assert.equal(resBodyMismatch.json.code, 'DEVICE_ID_MISMATCH');

  // Cas 6b : Le champ deviceId interne du document Firestore ne correspond pas à l'ID document
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId: 'dev_autre_doc',
      status: 'active',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 1,
    })
  );
  const resFirestoreIdMismatch = await callApi('auth/device/verify', {
    idToken,
    deviceSessionToken,
    kv,
  });
  assert.equal(resFirestoreIdMismatch.status, 403);
  assert.equal(resFirestoreIdMismatch.json.code, 'DEVICE_ID_MISMATCH');

  // Cas 6c : deviceId malformé dans un jeton HMAC signé
  const badIdToken = await signRawDeviceToken({
    deviceId: '../bad/id',
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    sessionEpoch: 1,
    issuedAt: Math.floor(Date.now() / 1000),
  });
  const resBadFormat = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken: badIdToken,
    kv,
  });
  assert.equal(resBadFormat.status, 403);
  assert.equal(resBadFormat.json.code, 'DEVICE_ID_INVALID');
});

test('P0-01 [7/16] SessionEpoch obsolète (jeton à epoch=1 alors que Firestore/KV est à epoch=2) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_epoch_stale_07';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Incrémenter sessionEpoch à 2 dans Firestore (par ex. rotation / ré-enrôlement plus récent)
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'active',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 2,
    })
  );

  const res = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken, // toujours epoch 1
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'DEVICE_REVOKED');
});

test('P0-01 [8/16] SessionEpoch incohérent (jeton > Firestore, epoch 0/négatif/absent dans Firestore) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_epoch_inconsistent_08';

  const { idToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Cas 8a : Jeton prétend sessionEpoch=5 alors que KV et Firestore ont 1
  const futureEpochToken = await signRawDeviceToken({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    sessionEpoch: 5,
    issuedAt: Math.floor(Date.now() / 1000),
  });
  const resFuture = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken: futureEpochToken,
    kv,
    body: { deviceId },
  });
  assert.equal(resFuture.status, 403);
  assert.equal(resFuture.json.code, 'DEVICE_SESSION_MISMATCH');

  // Cas 8b : Document Firestore sans sessionEpoch ou avec sessionEpoch=0
  const kvFresh = new MockKVNamespace();
  const tokenEpoch1 = await signRawDeviceToken({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    sessionEpoch: 1,
    issuedAt: Math.floor(Date.now() / 1000),
  });
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'active',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      omitEpoch: true,
    })
  );
  const resMissingEpoch = await callApi('auth/device/verify', {
    idToken,
    deviceSessionToken: tokenEpoch1,
    kv: kvFresh,
  });
  assert.equal(resMissingEpoch.status, 403);
  assert.equal(resMissingEpoch.json.code, 'DEVICE_INVALID_STATE');
});

test('P0-01 [9/16] Statut absent ou invalide dans Firestore (jamais traité comme active) -> HTTP 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_invalid_status_09';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Cas 9a : Statut absent
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      omitStatus: true,
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 1,
    })
  );
  const resMissingStatus = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
  });
  assert.equal(resMissingStatus.status, 403);
  assert.equal(resMissingStatus.json.code, 'DEVICE_INVALID_STATE');

  // Cas 9b : Statut arbitraire non valide ('suspended' / 'pending')
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'pending',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 1,
    })
  );
  const resInvalidStatus = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
  });
  assert.equal(resInvalidStatus.status, 403);
  assert.equal(resInvalidStatus.json.code, 'DEVICE_INVALID_STATE');
});

test('P0-01 [10/16] Document Firestore inexistant (HTTP 404 Firestore) -> HTTP 403 DEVICE_UNKNOWN', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_deleted_fs_10';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Supprimer le document Firestore tout en laissant KV peuplé
  docs.delete(deviceId);

  const res = await callApi('auth/device/verify', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.code, 'DEVICE_UNKNOWN');
  assert.notEqual(res.json.valid, true);
});

test('P0-01 [11/16] Firestore indisponible (HTTP 500/503 Firestore) -> HTTP 503', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_fs_down_11';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  docs.set(deviceId, () => new Response('Service Unavailable', { status: 503 }));

  const res = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 503);
  assert.equal(res.json.code, 'FIRESTORE_UNAVAILABLE');
  assert.notEqual(res.json.authorized, true);
});

test('P0-01 [12/16] Erreur réseau lors de la lecture Firestore -> HTTP 503', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_net_err_12';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  docs.set(deviceId, () => {
    throw new TypeError('fetch failed: ECONNRESET');
  });

  const res = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(res.status, 503);
  assert.equal(res.json.code, 'FIRESTORE_UNAVAILABLE');
  assert.notEqual(res.json.authorized, true);
});

test('P0-01 [13/16] KV indisponible -> HTTP 503 sans jamais autoriser via un fallback mémoire', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_kv_down_13';

  // Premier appel valide pour peupler memoryDevices + KV
  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });
  const okFirst = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(okFirst.status, 200);

  // Panne KV en lecture : ne doit PAS retomber sur memoryDevices
  kv.failGet = true;
  const resReadFail = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(resReadFail.status, 503);
  assert.equal(resReadFail.json.code, 'KV_UNAVAILABLE');
  assert.notEqual(resReadFail.json.authorized, true);

  // Panne KV en écriture lors de la synchronisation Firestore -> 503 également
  kv.failGet = false;
  kv.failPut = true;
  const resWriteFail = await callApi('auth/device/verify', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(resWriteFail.status, 503);
  assert.equal(resWriteFail.json.code, 'KV_UNAVAILABLE');
});

test('P0-01 [14/16] Cache contenant une ancienne autorisation ne permet pas de contourner une révocation ni une panne Firestore', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_stale_cache_14';

  const { idToken, deviceSessionToken } = await enrollAndCreateFirestoreDevice({
    deviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });

  // Appel T0 : succès -> met KV + mémoire à "active"
  const t0 = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(t0.status, 200);
  assert.ok(kv.store.get(`device:${deviceId}`)?.value.includes('"active"'));

  // Appel T1 (< 1s après T0, dans l'ancienne fenêtre de 30s) : Firestore indique indisponibilité (500)
  // Ne doit surtout PAS utiliser l'ancien statut actif en cache pour autoriser !
  docs.set(deviceId, () => new Response('Internal Error', { status: 500 }));
  const t1 = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(t1.status, 503);
  assert.notEqual(t1.json.authorized, true);

  // Appel T2 (toujours < 1s après T0) : Firestore révoque l'appareil -> bloqué immédiatement sans délai 30s
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'revoked',
      ownerUid: 'uid_owner_p01',
      ownerEmail: OWNER_EMAIL,
      sessionEpoch: 2,
    })
  );
  const t2 = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken,
    kv,
    body: { deviceId },
  });
  assert.equal(t2.status, 403);
  assert.equal(t2.json.code, 'DEVICE_REVOKED');
});

test('P0-01 [15/16] Enrôlement initial légitime préservé même quand le document Firestore n’existe pas encore', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const deviceId = 'dev_p01_fresh_enroll_15';
  const idToken = await signTestFirebaseJwt({ uid: 'uid_staff_enroll', email: 'secretaire@capsavoir.ci' });

  // 1. Avant création du doc Firestore : l'enrôlement initial est légitime (200)
  const enrollRes = await callApi('auth/device/enroll', {
    idToken,
    kv,
    body: { deviceId, label: 'Tablette Accueil' },
  });
  assert.equal(enrollRes.status, 200);
  assert.equal(enrollRes.json.deviceId, deviceId);
  assert.equal(enrollRes.json.sessionEpoch, 1);
  const token = String(enrollRes.json.deviceSessionToken);
  assert.ok(token.includes('.'));

  // 2. Avant écriture Firestore, une route protégée refuse encore (403 DEVICE_UNKNOWN)
  const beforeDocRes = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken: token,
    kv,
    body: { deviceId },
  });
  assert.equal(beforeDocRes.status, 403);
  assert.equal(beforeDocRes.json.code, 'DEVICE_UNKNOWN');

  // 3. Une fois le document créé dans Firestore (flux normal client), la route protégée autorise (200)
  docs.set(deviceId, () =>
    makeFirestoreDeviceDoc({
      tenantId: 'cap_savoir',
      deviceId,
      status: 'active',
      ownerUid: 'uid_staff_enroll',
      ownerEmail: 'secretaire@capsavoir.ci',
      sessionEpoch: 1,
      label: 'Tablette Accueil',
    })
  );
  const afterDocRes = await callApi('operations/authorize', {
    idToken,
    deviceSessionToken: token,
    kv,
    body: { deviceId },
  });
  assert.equal(afterDocRes.status, 200);
  assert.equal(afterDocRes.json.authorized, true);
});

test('P0-01 [16/16] Révocation d’un appareil suivie d’une nouvelle requête -> rejet immédiat 403', async () => {
  const docs = createFirestoreDocStore();
  const kv = new MockKVNamespace();
  const ownerDeviceId = 'dev_p01_owner_admin_16';
  const targetDeviceId = 'dev_p01_target_staff_16';

  // Enrôler le poste propriétaire et le poste cible
  const ownerCreds = await enrollAndCreateFirestoreDevice({
    deviceId: ownerDeviceId,
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    kv,
    docs,
  });
  const targetCreds = await enrollAndCreateFirestoreDevice({
    deviceId: targetDeviceId,
    uid: 'uid_staff_target',
    email: 'caisse@capsavoir.ci',
    kv,
    docs,
  });

  // Vérifier que le poste cible est initialement autorisé
  const beforeRevoke = await callApi('operations/authorize', {
    idToken: targetCreds.idToken,
    deviceSessionToken: targetCreds.deviceSessionToken,
    kv,
    body: { deviceId: targetDeviceId },
  });
  assert.equal(beforeRevoke.status, 200);

  // Le propriétaire révoque le poste cible via /api/auth/device/revoke
  const revokeRes = await callApi('auth/device/revoke', {
    idToken: ownerCreds.idToken,
    deviceSessionToken: ownerCreds.deviceSessionToken,
    kv,
    body: { targetDeviceId },
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.json.revoked, true);

  // Même si la mise à jour Firestore du client tarde encore (doc toujours 'active' côté Firestore),
  // la nouvelle requête du poste révoqué doit être immédiatement refusée en 403 DEVICE_REVOKED
  const afterRevokeImmediate = await callApi('operations/authorize', {
    idToken: targetCreds.idToken,
    deviceSessionToken: targetCreds.deviceSessionToken,
    kv,
    body: { deviceId: targetDeviceId },
  });
  assert.equal(afterRevokeImmediate.status, 403);
  assert.equal(afterRevokeImmediate.json.code, 'DEVICE_REVOKED');
  assert.notEqual(afterRevokeImmediate.json.authorized, true);

  // Vérifier également qu'un ré-enrôlement du poste révoqué est bloqué en 403
  const reEnrollBlocked = await callApi('auth/device/enroll', {
    idToken: targetCreds.idToken,
    kv,
    body: { deviceId: targetDeviceId, label: 'Tentative contournement' },
  });
  assert.equal(reEnrollBlocked.status, 403);
  assert.equal(reEnrollBlocked.json.code, 'DEVICE_REVOKED');

  // Vérifier la préservation de cut-all-sessions par le propriétaire
  const nowSec = Math.floor(Date.now() / 1000);
  const freshOwnerJwt = await signTestFirebaseJwt({
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    auth_time: nowSec,
  });
  const cutRes = await callApi('auth/device/cut-all-sessions', {
    idToken: freshOwnerJwt,
    deviceSessionToken: ownerCreds.deviceSessionToken,
    kv,
    body: {},
  });
  assert.equal(cutRes.status, 200);
  assert.equal(cutRes.json.ok, true);

  // Une session Google antérieure au cut-all-sessions est rejetée (401 SESSION_CUTOFF)
  const oldAuthJwt = await signTestFirebaseJwt({
    uid: 'uid_owner_p01',
    email: OWNER_EMAIL,
    auth_time: nowSec - 120,
  });
  const blockedOldSession = await callApi('operations/authorize', {
    idToken: oldAuthJwt,
    deviceSessionToken: ownerCreds.deviceSessionToken,
    kv,
    body: { deviceId: ownerDeviceId },
  });
  assert.equal(blockedOldSession.status, 401);
  assert.equal(blockedOldSession.json.code, 'SESSION_CUTOFF');

  // La session ré-authentifiée après le seuil reste autorisée (200)
  const allowedFreshSession = await callApi('operations/authorize', {
    idToken: freshOwnerJwt,
    deviceSessionToken: ownerCreds.deviceSessionToken,
    kv,
    body: { deviceId: ownerDeviceId },
  });
  assert.equal(allowedFreshSession.status, 200);
  assert.equal(allowedFreshSession.json.authorized, true);
});
