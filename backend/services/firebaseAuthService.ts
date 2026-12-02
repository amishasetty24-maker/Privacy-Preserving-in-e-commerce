import fs from 'fs';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import path from 'path';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  photoUrl: string;
  signInProvider: string;
}

interface FirebaseTokenClaims extends JwtPayload {
  sub?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  auth_time?: number;
  firebase?: {
    sign_in_provider?: string;
  };
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedProjectId: string | null = null;
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function getFirebaseProjectId(): string {
  if (cachedProjectId) {
    return cachedProjectId;
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('Firebase configuration file (firebase-applet-config.json) is missing on the server.');
  }

  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
  if (!raw.projectId || typeof raw.projectId !== 'string' || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId is not configured in firebase-applet-config.json.');
  }

  cachedProjectId = raw.projectId.trim();
  return cachedProjectId;
}

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedCerts).length > 0 && now < certsExpiresAt) {
    return cachedCerts;
  }

  const response = await fetch(GOOGLE_CERTS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Unable to fetch Google public certificates (HTTP ${response.status}).`);
  }

  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;

  cachedCerts = certs;
  certsExpiresAt = now + Math.max(60, maxAgeSeconds) * 1000;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!idToken || typeof idToken !== 'string' || idToken.trim().length < 20) {
    throw new Error('Missing or invalid Firebase authentication token.');
  }

  const token = idToken.trim();
  const projectId = getFirebaseProjectId();
  const decodedComplete = jwt.decode(token, { complete: true });

  if (!decodedComplete || typeof decodedComplete === 'string') {
    throw new Error('Malformed Firebase authentication token.');
  }

  const header = decodedComplete.header as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase token signature algorithm or key ID.');
  }

  let certs = await fetchGoogleSecureTokenCerts(false);
  let publicCert = certs[header.kid];
  if (!publicCert) {
    certs = await fetchGoogleSecureTokenCerts(true);
    publicCert = certs[header.kid];
  }

  if (!publicCert) {
    throw new Error('Unable to match Firebase token key ID with Google public certificates.');
  }

  const verified = jwt.verify(token, publicCert, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer: `https://securetoken.google.com/${projectId}`,
  }) as FirebaseTokenClaims;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof verified.auth_time === 'number' && verified.auth_time > nowSeconds + 300) {
    throw new Error('Firebase authentication timestamp is invalid.');
  }

  const uid = (verified.sub || verified.user_id || '').trim();
  if (!uid || uid.length > 128) {
    throw new Error('Firebase token does not contain a valid user UID.');
  }

  const rawEmail = typeof verified.email === 'string' ? verified.email.trim().toLowerCase() : '';
  if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw new Error('Google account did not provide a valid email address.');
  }

  if (verified.email_verified !== true) {
    throw new Error('Google account email is not verified.');
  }

  const fallbackName = rawEmail.split('@')[0] || 'Customer';
  const displayName =
    typeof verified.name === 'string' && verified.name.trim().length >= 1
      ? verified.name.trim().slice(0, 120)
      : fallbackName;

  const photoUrl =
    typeof verified.picture === 'string' && /^https?:\/\//i.test(verified.picture.trim())
      ? verified.picture.trim().slice(0, 1024)
      : '';

  return {
    uid,
    email: rawEmail,
    emailVerified: true,
    name: displayName,
    photoUrl,
    signInProvider: verified.firebase?.sign_in_provider || 'google.com',
  };
}
