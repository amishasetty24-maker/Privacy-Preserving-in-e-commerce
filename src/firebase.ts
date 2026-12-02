import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  uidMaxLength: 128,
  displayNameMaxLength: 120,
  emailMaxLength: 254,
  photoUrlMaxLength: 1024,
  orderIdMinLength: 3,
  orderIdMaxLength: 64,
  analysisIdMinLength: 3,
  analysisIdMaxLength: 64,
  senderDomainMaxLength: 253,
  subjectMaxLength: 240,
  senderIdMinLength: 2,
  senderIdMaxLength: 128,
  organizationNameMaxLength: 120,
} as const;

export function sanitizeBlueprintId(raw: string, maxLength: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, maxLength);
  return cleaned.length >= 3 ? cleaned : `id-${Date.now()}`;
}

export function truncateBlueprintString(raw: string, maxLength: number, fallback = 'N/A'): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return fallback.slice(0, maxLength);
  }
  return trimmed.slice(0, maxLength);
}

export function extractSenderDomain(emailOrDomain: string): string {
  const trimmed = emailOrDomain.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  const domain = atIdx >= 0 ? trimmed.slice(atIdx + 1) : trimmed;
  return truncateBlueprintString(domain, BLUEPRINT_LIMITS.senderDomainMaxLength, 'unknown.invalid');
}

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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
