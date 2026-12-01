import type { OfflineOperation } from '../types/domain';
import {
  decryptJsonWithKey,
  deriveAesKeyFromSecret,
  encryptJsonWithKey,
  generateSaltBase64,
  hashPin,
} from './localCrypto';

const DB_NAME = 'cap_savoir_local_vault';
const DB_VERSION = 1;
const STORE_KV = 'kv_store';
const STORE_QUEUE = 'offline_queue';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'operationId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const store = tx.objectStore(STORE_KV);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    const store = tx.objectStore(STORE_KV);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getOrCreateLocalDeviceId(): Promise<string> {
  const existing = await kvGet<string>('device_id');
  if (existing) return existing;
  const generated = `dev_${crypto.randomUUID().replace(/-/g, '')}`;
  await kvSet('device_id', generated);
  return generated;
}

export interface PinConfigRecord {
  enabled: boolean;
  salt: string;
  verifierHash: string;
  autoLockMinutes: number;
}

export async function getPinConfig(): Promise<PinConfigRecord | null> {
  return kvGet<PinConfigRecord>('pin_config');
}

export async function setLocalPin(pin: string, autoLockMinutes: number = 5): Promise<CryptoKey> {
  const salt = generateSaltBase64();
  const verifierHash = await hashPin(pin, salt);
  await kvSet<PinConfigRecord>('pin_config', {
    enabled: true,
    salt,
    verifierHash,
    autoLockMinutes,
  });
  const deviceId = await getOrCreateLocalDeviceId();
  return deriveAesKeyFromSecret(`${pin}:${deviceId}`, salt);
}

export async function disableLocalPin(): Promise<void> {
  await kvSet<PinConfigRecord | null>('pin_config', null);
}

export async function verifyAndUnlockPin(pin: string): Promise<CryptoKey | null> {
  const cfg = await getPinConfig();
  if (!cfg || !cfg.enabled) return null;
  const computed = await hashPin(pin, cfg.salt);
  if (computed !== cfg.verifierHash) return null;
  const deviceId = await getOrCreateLocalDeviceId();
  return deriveAesKeyFromSecret(`${pin}:${deviceId}`, cfg.salt);
}

async function getQueueCipherKey(pinKey?: CryptoKey | null): Promise<CryptoKey> {
  if (pinKey) return pinKey;
  let salt = await kvGet<string>('device_vault_salt');
  if (!salt) {
    salt = generateSaltBase64();
    await kvSet('device_vault_salt', salt);
  }
  const deviceId = await getOrCreateLocalDeviceId();
  return deriveAesKeyFromSecret(`vault:${deviceId}`, salt);
}

export async function enqueueOfflineOperation(
  op: OfflineOperation,
  pinKey?: CryptoKey | null
): Promise<void> {
  const key = await getQueueCipherKey(pinKey);
  const cipherPayload = await encryptJsonWithKey(op, key);
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).put({
      operationId: op.operationId,
      createdAtAbidjan: op.createdAtAbidjan,
      cipherPayload,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOfflineOperations(
  pinKey?: CryptoKey | null
): Promise<OfflineOperation[]> {
  const db = await openVaultDb();
  const rawRows: Array<{ operationId: string; createdAtAbidjan: string; cipherPayload: string }> =
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

  if (rawRows.length === 0) return [];
  const key = await getQueueCipherKey(pinKey);
  const fallbackKey = pinKey ? await getQueueCipherKey(null) : null;

  const ops: OfflineOperation[] = [];
  for (const row of rawRows) {
    try {
      ops.push(await decryptJsonWithKey<OfflineOperation>(row.cipherPayload, key));
    } catch {
      if (fallbackKey) {
        try {
          ops.push(await decryptJsonWithKey<OfflineOperation>(row.cipherPayload, fallbackKey));
        } catch {
          // Ignore corrupted row safely
        }
      }
    }
  }
  return ops.sort((a, b) => a.createdAtAbidjan.localeCompare(b.createdAtAbidjan));
}

export async function removeOfflineOperation(operationId: string): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    tx.objectStore(STORE_QUEUE).delete(operationId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function purgeLocalVaultOnRevocation(): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_KV, STORE_QUEUE], 'readwrite');
    tx.objectStore(STORE_KV).clear();
    tx.objectStore(STORE_QUEUE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearLocalQueueAndPin(): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_KV, STORE_QUEUE], 'readwrite');
    tx.objectStore(STORE_KV).delete('pin_config');
    tx.objectStore(STORE_KV).delete('device_vault_salt');
    tx.objectStore(STORE_QUEUE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
