import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Application Firebase principale (Firestore + Authentification propriétaire)
const existingPrimary = getApps().find((a) => a.name === '[DEFAULT]');
export const app: FirebaseApp = existingPrimary || initializeApp(firebaseConfig);

let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
      experimentalAutoDetectLongPolling: true,
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch {
  firestoreInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db: Firestore = firestoreInstance;
export const auth = getAuth(app);

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

// Application OAuth secondaire dédiée exclusivement au scope minimal Google Drive (drive.file)
// sur le projet OAuth configuré pour les sauvegardes indépendantes (0 FCFA).
const driveOAuthConfig = {
  apiKey: import.meta.env.VITE_DRIVE_API_KEY || 'AIzaSyAlCCdp9iSbnEov3hSE4iPVCVSIjNDF99Y',
  authDomain: import.meta.env.VITE_DRIVE_AUTH_DOMAIN || 'gen-lang-client-0252562266.firebaseapp.com',
  projectId: import.meta.env.VITE_DRIVE_PROJECT_ID || 'gen-lang-client-0252562266',
  appId: import.meta.env.VITE_DRIVE_APP_ID || '1:929600484806:web:f374b6688fabae0a8daec7',
};

const existingDriveApp = getApps().find((a) => a.name === 'drive-backup');
export const driveBackupApp: FirebaseApp =
  existingDriveApp || initializeApp(driveOAuthConfig, 'drive-backup');
export const driveAuth = getAuth(driveBackupApp);
export const driveOAuthProvider = new GoogleAuthProvider();
driveOAuthProvider.addScope('https://www.googleapis.com/auth/drive.file');
driveOAuthProvider.setCustomParameters({
  login_hint: 'mb853724@gmail.com',
  prompt: 'consent',
  include_granted_scopes: 'true',
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{ online: boolean; configError: boolean }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { online: true, configError: false };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      return { online: false, configError: false };
    }
    return { online: true, configError: false };
  }
}
