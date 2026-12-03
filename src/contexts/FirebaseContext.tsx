import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  browserLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  auth,
  BLUEPRINT_LIMITS,
  db,
  extractSenderDomain,
  googleProvider,
  handleFirestoreError,
  OperationType,
  sanitizeBlueprintId,
  truncateBlueprintString,
} from '../firebase.ts';

export interface CloudOrderRecord {
  orderId: string;
  uid: string;
  customerName: string;
  totalAmount: number;
  status:
    | 'ORDER_PLACED'
    | 'PAYMENT_CONFIRMED'
    | 'PROCESSING'
    | 'SHIPPED'
    | 'OUT_FOR_DELIVERY'
    | 'DELIVERED';
  paymentStatus: 'PENDING' | 'PAID';
  itemCount: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CloudPhishingAnalysisRecord {
  analysisId: string;
  uid: string;
  senderDomain: string;
  subject: string;
  finalResult: 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';
  mlLabel: 'SAFE' | 'PHISHING';
  mlProbability: number;
  urlRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  orderVerificationChecked: boolean;
  createdAt?: Timestamp | null;
}

interface SyncOrderInput {
  orderId: string;
  customerName: string;
  totalAmount: number;
  itemCount: number;
}

interface SyncPhishingInput {
  analysisId: string;
  senderEmail: string;
  subject: string;
  finalResult: 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';
  mlLabel: 'SAFE' | 'PHISHING';
  mlProbability: number;
  urlRiskLevel: string;
  orderVerificationChecked: boolean;
}

export type GoogleSignInOutcome =
  | { ok: true; user: User; idToken: string }
  | { ok: false; error: string; code?: string };

interface FirebaseContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  authError: string;
  googleSignInLoading: boolean;
  cloudOrders: CloudOrderRecord[];
  cloudAnalyses: CloudPhishingAnalysisRecord[];
  signInWithGoogle: () => Promise<GoogleSignInOutcome>;
  signOutFirebase: () => Promise<void>;
  syncAppUserProfile: (
    targetCollection: 'ecommerce_users' | 'phishing_users',
    user: User
  ) => Promise<void>;
  syncOrderCreated: (input: SyncOrderInput) => Promise<void>;
  syncOrderPaid: (orderId: string) => Promise<void>;
  syncPhishingAnalysis: (input: SyncPhishingInput) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function normalizeUrlRiskLevel(raw: string): 'LOW' | 'MEDIUM' | 'HIGH' {
  const upper = raw.toUpperCase();
  if (upper.includes('DANGER') || upper.includes('HIGH') || upper.includes('SUSPICIOUS')) {
    return 'HIGH';
  }
  if (upper.includes('LOW_RISK') || upper.includes('MEDIUM')) {
    return 'MEDIUM';
  }
  return 'LOW';
}

function formatFirebaseAuthError(error: unknown): { message: string; code?: string } {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Google Sign-In was cancelled before completing. Please try again when ready.',
      };
    case 'auth/cancelled-popup-request':
      return {
        code,
        message: 'Google Sign-In popup was superseded by another request. Please try again.',
      };
    case 'auth/popup-blocked':
      return {
        code,
        message:
          'Your browser blocked the Google Sign-In popup. Allow popups for this site and try again.',
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        message: `Domain "${host}" is not authorized for Google Sign-In. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains.`,
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        message:
          'Google Sign-In is disabled for this Firebase project. Enable the Google provider in Firebase Console → Authentication → Sign-in method.',
      };
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
    case 'auth/configuration-not-found':
      return {
        code,
        message:
          'Firebase configuration error. Verify your Firebase project credentials and OAuth settings in Firebase Console.',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message:
          'Network error while connecting to Google Sign-In. Check your internet connection and try again.',
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message: 'An account already exists with this email using a different sign-in method.',
      };
    default: {
      const raw = error instanceof Error ? error.message : 'Google Sign-In failed.';
      return {
        code: code || undefined,
        message: raw.replace(/^Firebase:\s*/i, '').trim() || 'Google Sign-In failed.',
      };
    }
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [googleSignInLoading, setGoogleSignInLoading] = useState(false);
  const signInInFlightRef = useRef(false);
  const [cloudOrders, setCloudOrders] = useState<CloudOrderRecord[]>([]);
  const [cloudAnalyses, setCloudAnalyses] = useState<CloudPhishingAnalysisRecord[]>([]);

  useEffect(() => {
    void setPersistence(auth, browserLocalPersistence).catch(() => {});
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setCloudOrders([]);
        setCloudAnalyses([]);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) {
      return;
    }

    const ordersQuery = query(
      collection(db, 'ecommerce_orders'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as CloudOrderRecord);
        items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setCloudOrders(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'ecommerce_orders');
      }
    );

    const analysesQuery = query(
      collection(db, 'phishing_analyses'),
      where('uid', '==', firebaseUser.uid),
      limit(50)
    );
    const unsubAnalyses = onSnapshot(
      analysesQuery,
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as CloudPhishingAnalysisRecord);
        items.sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setCloudAnalyses(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'phishing_analyses');
      }
    );

    return () => {
      unsubOrders();
      unsubAnalyses();
    };
  }, [authReady, firebaseUser]);

  const syncAppUserProfile = useCallback(
    async (targetCollection: 'ecommerce_users' | 'phishing_users', user: User) => {
      if (!user.emailVerified) {
        return;
      }
      const uid = sanitizeBlueprintId(user.uid, BLUEPRINT_LIMITS.uidMaxLength);
      const displayName = truncateBlueprintString(
        user.displayName || user.email?.split('@')[0] || 'Customer',
        BLUEPRINT_LIMITS.displayNameMaxLength,
        'Customer'
      );
      const email = truncateBlueprintString(
        (user.email || '').trim().toLowerCase(),
        BLUEPRINT_LIMITS.emailMaxLength,
        'user@example.com'
      );
      const photoUrl = (user.photoURL || '').trim().slice(0, BLUEPRINT_LIMITS.photoUrlMaxLength);

      const path = `${targetCollection}/${uid}`;
      const docRef = doc(db, targetCollection, uid);
      try {
        const existing = await getDoc(docRef);
        if (!existing.exists()) {
          await setDoc(docRef, {
            uid,
            email,
            displayName,
            photoUrl,
            role: 'customer',
            provider: 'google.com',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(docRef, {
            email,
            displayName,
            photoUrl,
            provider: 'google.com',
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    []
  );

  const signInWithGoogle = useCallback(async (): Promise<GoogleSignInOutcome> => {
    if (signInInFlightRef.current) {
      return {
        ok: false,
        code: 'auth/in-flight',
        error: 'Google Sign-In is already in progress. Please complete or close the open popup.',
      };
    }

    signInInFlightRef.current = true;
    setGoogleSignInLoading(true);
    setAuthError('');

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const idToken = await result.user.getIdToken();
      return { ok: true, user: result.user, idToken };
    } catch (error) {
      const formatted = formatFirebaseAuthError(error);
      setAuthError(formatted.message);
      return { ok: false, error: formatted.message, code: formatted.code };
    } finally {
      signInInFlightRef.current = false;
      setGoogleSignInLoading(false);
    }
  }, []);

  const signOutFirebase = useCallback(async () => {
    setAuthError('');
    await signOut(auth);
  }, []);

  const syncOrderCreated = useCallback(
    async (input: SyncOrderInput) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        return;
      }
      const orderId = sanitizeBlueprintId(input.orderId, BLUEPRINT_LIMITS.orderIdMaxLength);
      const path = `ecommerce_orders/${orderId}`;
      try {
        await setDoc(doc(db, 'ecommerce_orders', orderId), {
          orderId,
          uid: firebaseUser.uid,
          customerName: truncateBlueprintString(
            input.customerName,
            BLUEPRINT_LIMITS.displayNameMaxLength,
            'Customer'
          ),
          totalAmount: Math.max(0, Math.min(1000000, Number(input.totalAmount) || 0)),
          status: 'ORDER_PLACED',
          paymentStatus: 'PENDING',
          itemCount: Math.max(1, Math.min(500, Math.round(input.itemCount) || 1)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [firebaseUser]
  );

  const syncOrderPaid = useCallback(
    async (rawOrderId: string) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        return;
      }
      const orderId = sanitizeBlueprintId(rawOrderId, BLUEPRINT_LIMITS.orderIdMaxLength);
      const path = `ecommerce_orders/${orderId}`;
      try {
        const orderRef = doc(db, 'ecommerce_orders', orderId);
        const snap = await getDoc(orderRef);
        if (!snap.exists()) {
          return;
        }
        await updateDoc(orderRef, {
          status: 'PAYMENT_CONFIRMED',
          paymentStatus: 'PAID',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [firebaseUser]
  );

  const syncPhishingAnalysis = useCallback(
    async (input: SyncPhishingInput) => {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        return;
      }
      const analysisId = sanitizeBlueprintId(input.analysisId, BLUEPRINT_LIMITS.analysisIdMaxLength);
      const path = `phishing_analyses/${analysisId}`;
      try {
        await setDoc(doc(db, 'phishing_analyses', analysisId), {
          analysisId,
          uid: firebaseUser.uid,
          senderDomain: extractSenderDomain(input.senderEmail || 'unknown.invalid'),
          subject: truncateBlueprintString(
            input.subject,
            BLUEPRINT_LIMITS.subjectMaxLength,
            '(No Subject)'
          ),
          finalResult: input.finalResult,
          mlLabel: input.mlLabel,
          mlProbability: Math.max(0, Math.min(1, Number(input.mlProbability) || 0)),
          urlRiskLevel: normalizeUrlRiskLevel(input.urlRiskLevel),
          orderVerificationChecked: Boolean(input.orderVerificationChecked),
          createdAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [firebaseUser]
  );

  return (
    <FirebaseContext.Provider
      value={{
        firebaseUser,
        authReady,
        authError,
        googleSignInLoading,
        cloudOrders,
        cloudAnalyses,
        signInWithGoogle,
        signOutFirebase,
        syncAppUserProfile,
        syncOrderCreated,
        syncOrderPaid,
        syncPhishingAnalysis,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used within a FirebaseProvider');
  }
  return ctx;
}
