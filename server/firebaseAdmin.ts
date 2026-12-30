import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve('firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

export const firebaseConfig = loadFirebaseConfig();

const isPlaceholderProject =
  !firebaseConfig.projectId || firebaseConfig.projectId === 'remixed-project-id';

const adminApp = isPlaceholderProject
  ? null
  : getApps().length > 0
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId });

export const adminAuth = adminApp ? getAuth(adminApp) : null;

export const adminDb = adminApp
  ? firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(adminApp)
  : null;

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: number | string; message?: string };
  if (record.code === 7 || record.code === 'permission-denied' || record.code === 'PERMISSION_DENIED') {
    return true;
  }
  const msg = typeof record.message === 'string' ? record.message : '';
  return msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions');
}

export function formatServerFirestoreError(err: unknown): { status: number; message: string } {
  if (isPermissionDeniedError(err)) {
    return {
      status: 503,
      message:
        `Server-side Firestore access was denied for project "${firebaseConfig.projectId}". ` +
        'Grant the IAM role "roles/datastore.user" to the runtime service account in Google Cloud IAM, then refresh.',
    };
  }
  const msg = err instanceof Error ? err.message : 'Unexpected database error';
  return { status: 500, message: msg };
}
