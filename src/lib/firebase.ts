import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, type User } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  initializeFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  { experimentalAutoDetectLongPolling: true },
  firebaseConfig.firestoreDatabaseId,
);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
  path: string | null,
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

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function syncUserProfileClientSide(user: User): Promise<void> {
  if (!user.email || !user.emailVerified) return;

  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  const displayName = (user.displayName || user.email.split('@')[0] || 'Creator').slice(0, 120);
  const photoURL = user.photoURL ? user.photoURL.slice(0, 512) : undefined;

  if (!snap.exists()) {
    await setDoc(ref, {
      uid: user.uid,
      email: user.email.slice(0, 254),
      displayName,
      ...(photoURL ? { photoURL } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return;
  }

  const data = snap.data() || {};
  const nameChanged = data['displayName'] !== displayName;
  const photoChanged = Boolean(photoURL && data['photoURL'] !== photoURL);
  if (nameChanged || photoChanged) {
    await updateDoc(ref, {
      displayName,
      ...(photoURL ? { photoURL } : {}),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.uid || !user.email) return;

  try {
    await syncUserProfileClientSide(user);
  } catch (error) {
    console.warn(
      'User profile sync deferred:',
      error instanceof Error ? error.message : String(error),
    );
  }
}
