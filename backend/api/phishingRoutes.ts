import bcrypt from 'bcryptjs';
import express from 'express';
import multer from 'multer';
import { env } from '../config/env.ts';
import { phishingDb } from '../database/phishingDb.ts';
import {
  requirePhishingAdmin,
  requirePhishingAuth,
  signPhishingToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  analysisRateLimiter,
  authRateLimiter,
  smtpTestRateLimiter,
} from '../middleware/rateLimit.ts';
import { logPhishingSecurityEvent } from '../middleware/securityLogger.ts';
import { runFourCheckPhishingAnalysis } from '../services/decisionEngine.ts';
import { parseEmlBuffer, parseRawEmailText } from '../services/emailAnalyzerService.ts';
import { getSmtpStatusSummary, verifyAndSendSmtpTestEmail } from '../services/emailService.ts';
import { verifyFirebaseIdToken } from '../services/firebaseAuthService.ts';
import { getMlModelInfo } from '../services/mlInferenceService.ts';

export const phishingRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 1024 * 1024, // 1 MB max .eml size
  },
  fileFilter: (_req, file, cb) => {
    const nameOk = file.originalname.toLowerCase().endsWith('.eml');
    const mimeOk =
      file.mimetype === 'message/rfc822' ||
      file.mimetype === 'application/octet-stream' ||
      file.mimetype === 'text/plain' ||
      file.mimetype === '';
    if (!nameOk && !mimeOk) {
      cb(new Error('Only .eml email files are permitted.'));
      return;
    }
    if (!nameOk) {
      cb(new Error('Uploaded file must have a .eml extension.'));
      return;
    }
    cb(null, true);
  },
});

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// =========================================================================
// CUSTOMER & ADMIN AUTHENTICATION (Strict Separation)
// =========================================================================
phishingRouter.post('/auth/register', authRateLimiter, (req, res) => {
  const { name, email, password } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }
  if (!email || typeof email !== 'string' || !isValidEmail(email.trim())) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (!password || typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = phishingDb
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(normalizedEmail);

  if (existing) {
    res.status(409).json({ error: 'An AegisMail account with this email already exists.' });
    return;
  }

  const hash = bcrypt.hashSync(password, 10);
  const now = new Date().toISOString();

  // Strictly enforce role = 'customer'
  const insert = phishingDb
    .prepare(
      `INSERT INTO users (name, email, password_hash, role, created_at)
       VALUES (?, ?, ?, 'customer', ?)`
    )
    .run(name.trim(), normalizedEmail, hash, now);

  const user = {
    id: Number(insert.lastInsertRowid),
    name: name.trim(),
    email: normalizedEmail,
    role: 'customer' as const,
  };

  logPhishingSecurityEvent({
    actorUserId: user.id,
    actorEmail: user.email,
    eventType: 'CUSTOMER_REGISTERED',
    severity: 'INFO',
    details: 'New AegisMail customer account registered.',
    ipAddress: req.ip || '',
  });

  const token = signPhishingToken(user);
  res.status(201).json({ token, user });
});

phishingRouter.post('/auth/login', authRateLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const row = phishingDb
    .prepare(
      'SELECT id, name, email, password_hash, role, firebase_uid, photo_url, auth_provider FROM users WHERE email = ?'
    )
    .get(normalizedEmail) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        firebase_uid: string | null;
        photo_url: string;
        auth_provider: string;
      }
    | undefined;

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    logPhishingSecurityEvent({
      actorEmail: normalizedEmail,
      eventType: 'LOGIN_FAILED',
      severity: 'WARN',
      details: 'Failed customer login on AegisMail.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (row.role !== 'customer') {
    res.status(403).json({
      error: 'Security administrators must authenticate via the Admin Login page.',
    });
    return;
  }

  logPhishingSecurityEvent({
    actorUserId: row.id,
    actorEmail: row.email,
    eventType: 'CUSTOMER_LOGIN',
    severity: 'INFO',
    details: 'Customer logged into AegisMail.',
    ipAddress: req.ip || '',
  });

  const user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    firebase_uid: row.firebase_uid,
    photo_url: row.photo_url || '',
    auth_provider: row.auth_provider || 'password',
  };
  res.json({ token: signPhishingToken(user), user });
});

// Google Sign-In via Firebase ID Token (AegisMail customer accounts only, never grants admin)
phishingRouter.post('/auth/google', authRateLimiter, async (req, res) => {
  const { idToken } = req.body || {};
  if (!idToken || typeof idToken !== 'string') {
    res.status(400).json({ error: 'Firebase ID token is required for Google Sign-In.' });
    return;
  }

  let verified;
  try {
    verified = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    logPhishingSecurityEvent({
      eventType: 'GOOGLE_LOGIN_FAILED',
      severity: 'WARN',
      details: err instanceof Error ? err.message : 'Invalid Firebase Google token.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Unable to verify Google authentication token.',
    });
    return;
  }

  // Strictly block admin emails or admin accounts from signing in via Google
  if (verified.email === env.phishingAdminEmail) {
    logPhishingSecurityEvent({
      actorEmail: verified.email,
      eventType: 'GOOGLE_ADMIN_LOGIN_BLOCKED',
      severity: 'HIGH',
      details: 'Blocked Google Sign-In attempt for provisioned Security Admin email.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({
      error:
        'Security administrator accounts cannot sign in with Google. Please use the separate Security Admin portal.',
    });
    return;
  }

  const byEmail = phishingDb
    .prepare(
      'SELECT id, name, email, password_hash, role, firebase_uid, photo_url, auth_provider FROM users WHERE email = ?'
    )
    .get(verified.email) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        firebase_uid: string | null;
        photo_url: string;
        auth_provider: string;
      }
    | undefined;

  const byUid = phishingDb
    .prepare(
      'SELECT id, name, email, password_hash, role, firebase_uid, photo_url, auth_provider FROM users WHERE firebase_uid = ?'
    )
    .get(verified.uid) as typeof byEmail;

  const existing = byEmail || byUid;

  if (existing && existing.role !== 'customer') {
    logPhishingSecurityEvent({
      actorUserId: existing.id,
      actorEmail: existing.email,
      eventType: 'GOOGLE_ADMIN_LOGIN_BLOCKED',
      severity: 'HIGH',
      details: 'Blocked Google Sign-In attempt on a security administrator account.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({
      error:
        'Security administrator accounts cannot sign in with Google. Please use the separate Security Admin portal.',
    });
    return;
  }

  if (byEmail && byUid && byEmail.id !== byUid.id) {
    res.status(409).json({
      error: 'Google account conflict detected with an existing AegisMail account.',
    });
    return;
  }

  let userRow: {
    id: number;
    name: string;
    email: string;
    role: 'customer';
    firebase_uid: string | null;
    photo_url: string;
    auth_provider: string;
  };

  if (existing) {
    const nextProvider = existing.password_hash.startsWith('$2') ? 'password,google' : 'google';
    const nextName = existing.name.trim() || verified.name;
    const nextPhoto = verified.photoUrl || existing.photo_url || '';

    phishingDb
      .prepare(
        'UPDATE users SET firebase_uid = ?, photo_url = ?, auth_provider = ?, name = ? WHERE id = ?'
      )
      .run(verified.uid, nextPhoto, nextProvider, nextName, existing.id);

    userRow = {
      id: existing.id,
      name: nextName,
      email: existing.email,
      role: 'customer',
      firebase_uid: verified.uid,
      photo_url: nextPhoto,
      auth_provider: nextProvider,
    };

    logPhishingSecurityEvent({
      actorUserId: existing.id,
      actorEmail: existing.email,
      eventType: 'CUSTOMER_GOOGLE_LOGIN',
      severity: 'INFO',
      details: 'Existing customer signed into AegisMail with Google.',
      ipAddress: req.ip || '',
    });
  } else {
    const now = new Date().toISOString();
    const insert = phishingDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, firebase_uid, photo_url, auth_provider, created_at)
         VALUES (?, ?, '!GOOGLE_AUTH_ONLY', 'customer', ?, ?, 'google', ?)`
      )
      .run(verified.name, verified.email, verified.uid, verified.photoUrl, now);

    const newId = Number(insert.lastInsertRowid);
    userRow = {
      id: newId,
      name: verified.name,
      email: verified.email,
      role: 'customer',
      firebase_uid: verified.uid,
      photo_url: verified.photoUrl,
      auth_provider: 'google',
    };

    logPhishingSecurityEvent({
      actorUserId: newId,
      actorEmail: verified.email,
      eventType: 'CUSTOMER_GOOGLE_REGISTERED',
      severity: 'INFO',
      details: 'New AegisMail customer account created via Google Sign-In.',
      ipAddress: req.ip || '',
    });
  }

  const token = signPhishingToken({
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: 'customer',
  });

  res.json({ token, user: userRow });
});

phishingRouter.get('/admin/config-status', requirePhishingAdmin, (_req, res) => {
  const row = phishingDb
    .prepare('SELECT id, role, password_hash FROM users WHERE email = ?')
    .get(env.phishingAdminEmail) as
    | { id: number; role: string; password_hash: string }
    | undefined;
  const dbHashValid = Boolean(row && row.password_hash.startsWith('$2'));
  res.json({
    admin_email: env.phishingAdminEmail,
    email_secret_set: Boolean((process.env.PHISHING_ADMIN_EMAIL || '').trim()),
    password_secret_set: Boolean(env.phishingAdminPassword),
    password_secret_min_len_ok: env.phishingAdminPassword.length >= 8,
    db_account_exists: Boolean(row),
    db_role: row?.role || null,
    password_configured: dbHashValid,
    env_matches_db_hash: Boolean(
      row &&
        dbHashValid &&
        env.phishingAdminPassword &&
        bcrypt.compareSync(env.phishingAdminPassword, row.password_hash)
    ),
  });
});

phishingRouter.post('/admin/login', authRateLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Administrator email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const row = phishingDb
    .prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: number; name: string; email: string; password_hash: string; role: 'customer' | 'admin' }
    | undefined;

  if (row && row.role === 'admin' && !row.password_hash.startsWith('$2')) {
    res.status(403).json({
      error:
        'Security administrator password is not configured yet. Please set PHISHING_ADMIN_PASSWORD privately in AI Studio Secrets (or run npm run setup:admin-passwords) and restart the server.',
    });
    return;
  }

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    logPhishingSecurityEvent({
      actorEmail: normalizedEmail,
      eventType: 'ADMIN_LOGIN_FAILED',
      severity: 'HIGH',
      details: 'Failed security admin login attempt on AegisMail.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({ error: 'Invalid security administrator credentials.' });
    return;
  }

  if (row.role !== 'admin') {
    logPhishingSecurityEvent({
      actorUserId: row.id,
      actorEmail: row.email,
      eventType: 'NON_ADMIN_PORTAL_ATTEMPT',
      severity: 'HIGH',
      details: 'Customer attempted to log into AegisMail Admin Portal.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({ error: 'Account does not have security administrator permissions.' });
    return;
  }

  logPhishingSecurityEvent({
    actorUserId: row.id,
    actorEmail: row.email,
    eventType: 'ADMIN_LOGIN',
    severity: 'INFO',
    details: 'AegisMail security administrator authenticated.',
    ipAddress: req.ip || '',
  });

  const user = { id: row.id, name: row.name, email: row.email, role: row.role };
  res.json({ token: signPhishingToken(user), user });
});

phishingRouter.get('/auth/me', requirePhishingAuth, (req: AuthenticatedRequest, res) => {
  const row = phishingDb
    .prepare(
      'SELECT id, name, email, role, firebase_uid, photo_url, auth_provider, created_at FROM users WHERE id = ?'
    )
    .get(req.user!.id);
  res.json({ user: row || req.user });
});

// =========================================================================
// ML MODEL TELEMETRY & EMAIL ANALYSIS
// =========================================================================
phishingRouter.get('/model-info', (_req, res) => {
  res.json(getMlModelInfo());
});

phishingRouter.post('/analyze', requirePhishingAuth, analysisRateLimiter, async (req: AuthenticatedRequest, res) => {
  const { emailText } = req.body || {};
  if (!emailText || typeof emailText !== 'string' || emailText.trim().length < 10) {
    res.status(400).json({ error: 'Please paste a complete email (at least 10 characters) to analyze.' });
    return;
  }
  if (emailText.length > 200000) {
    res.status(400).json({ error: 'Email content exceeds the 200 KB analysis limit.' });
    return;
  }

  const parsed = parseRawEmailText(emailText);
  const result = await runFourCheckPhishingAnalysis({
    parsed,
    authenticatedCustomerEmail: req.user!.email,
    authenticatedUserId: req.user!.id,
    authenticatedUserRole: req.user!.role,
    sourceType: 'pasted_text',
    ipAddress: req.ip || '',
  });

  res.json({ analysis: result });
});

phishingRouter.post(
  '/analyze-eml',
  requirePhishingAuth,
  analysisRateLimiter,
  (req, res, next) => {
    upload.single('emlFile')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid .eml upload.' });
        return;
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res) => {
    if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
      res.status(400).json({ error: 'Please upload a valid non-empty .eml file.' });
      return;
    }

    try {
      const parsed = await parseEmlBuffer(req.file.buffer);
      const result = await runFourCheckPhishingAnalysis({
        parsed,
        authenticatedCustomerEmail: req.user!.email,
        authenticatedUserId: req.user!.id,
        authenticatedUserRole: req.user!.role,
        sourceType: 'eml_upload',
        ipAddress: req.ip || '',
      });
      res.json({ analysis: result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? `Failed to safely parse .eml file: ${err.message}` : 'Invalid .eml format.',
      });
    }
  }
);

phishingRouter.get('/history', requirePhishingAuth, (req: AuthenticatedRequest, res) => {
  const rows = phishingDb
    .prepare(
      `SELECT id, source_type, sender_email, recipient_email, subject, urls_json,
              order_id, claimed_status, actual_status, order_found, status_matches,
              sender_verified, ml_prediction, ml_confidence, url_risk_level,
              final_result, reasons_json, checks_json, communication_category, analyzed_at
       FROM analysis_history
       WHERE user_id = ?
       ORDER BY analyzed_at DESC
       LIMIT 50`
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const history = rows.map((r) => ({
    ...r,
    urls: JSON.parse(String(r.urls_json || '[]')),
    reasons: JSON.parse(String(r.reasons_json || '[]')),
    checks: JSON.parse(String(r.checks_json || '{}')),
  }));

  res.json({ history });
});

// =========================================================================
// PHISHING ADMIN PORTAL (RBAC Enforced, Privacy-Preserving)
// =========================================================================
phishingRouter.get('/admin/stats', requirePhishingAdmin, (_req, res) => {
  const totalUsers = (
    phishingDb.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'customer'").get() as {
      cnt: number;
    }
  ).cnt;
  const totalAnalyzed = (
    phishingDb.prepare('SELECT COUNT(*) as cnt FROM analysis_history').get() as { cnt: number }
  ).cnt;
  const verifiedCount = (
    phishingDb
      .prepare("SELECT COUNT(*) as cnt FROM analysis_history WHERE final_result = 'VERIFIED'")
      .get() as { cnt: number }
  ).cnt;
  const suspiciousCount = (
    phishingDb
      .prepare("SELECT COUNT(*) as cnt FROM analysis_history WHERE final_result = 'SUSPICIOUS'")
      .get() as { cnt: number }
  ).cnt;
  const unverifiedCount = (
    phishingDb
      .prepare("SELECT COUNT(*) as cnt FROM analysis_history WHERE final_result = 'UNVERIFIED'")
      .get() as { cnt: number }
  ).cnt;

  res.json({
    total_users: totalUsers,
    total_analyzed: totalAnalyzed,
    verified_count: verifiedCount,
    suspicious_count: suspiciousCount,
    unverified_count: unverifiedCount,
  });
});

// Metadata-only activity feed (never exposes full private email content)
phishingRouter.get('/admin/activity', requirePhishingAdmin, (_req, res) => {
  const rows = phishingDb
    .prepare(
      `SELECT a.id, u.email as user_email, a.source_type, a.sender_email, a.order_id,
              a.claimed_status, a.actual_status, a.ml_prediction, a.ml_confidence,
              a.url_risk_level, a.final_result, a.analyzed_at
       FROM analysis_history a
       JOIN users u ON a.user_id = u.id
       ORDER BY a.analyzed_at DESC
       LIMIT 40`
    )
    .all();

  res.json({ activity: rows });
});

phishingRouter.get('/admin/logs', requirePhishingAdmin, (_req, res) => {
  const logs = phishingDb
    .prepare('SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 80')
    .all();
  res.json({ logs });
});

phishingRouter.get('/admin/trusted-senders', requirePhishingAdmin, (_req, res) => {
  const senders = phishingDb
    .prepare('SELECT * FROM trusted_senders ORDER BY created_at DESC')
    .all();
  res.json({ trusted_senders: senders });
});

phishingRouter.post('/admin/trusted-senders', requirePhishingAdmin, (req: AuthenticatedRequest, res) => {
  const { email_address, organization_name } = req.body || {};
  if (!email_address || typeof email_address !== 'string' || !isValidEmail(email_address.trim())) {
    res.status(400).json({ error: 'Valid trusted sender email address is required.' });
    return;
  }
  if (!organization_name || typeof organization_name !== 'string' || organization_name.trim().length < 2) {
    res.status(400).json({ error: 'Organization name is required.' });
    return;
  }

  const normalized = email_address.trim().toLowerCase();
  const domain = normalized.split('@')[1];
  const now = new Date().toISOString();

  try {
    const insert = phishingDb
      .prepare(
        `INSERT INTO trusted_senders (email_address, domain, organization_name, added_by, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(normalized, domain, organization_name.trim(), req.user!.email, now);

    const created = phishingDb
      .prepare('SELECT * FROM trusted_senders WHERE id = ?')
      .get(Number(insert.lastInsertRowid));

    logPhishingSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: 'TRUSTED_SENDER_ADDED',
      severity: 'INFO',
      details: `Added trusted sender ${normalized} (${organization_name.trim()}).`,
      ipAddress: req.ip || '',
    });

    res.status(201).json({ trusted_sender: created });
  } catch {
    res.status(409).json({ error: 'This sender email is already in the trusted senders list.' });
  }
});

phishingRouter.delete('/admin/trusted-senders/:id', requirePhishingAdmin, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = phishingDb
    .prepare('SELECT id, email_address FROM trusted_senders WHERE id = ?')
    .get(id) as { id: number; email_address: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Trusted sender record not found.' });
    return;
  }

  phishingDb.prepare('DELETE FROM trusted_senders WHERE id = ?').run(id);

  logPhishingSecurityEvent({
    actorUserId: req.user!.id,
    actorEmail: req.user!.email,
    eventType: 'TRUSTED_SENDER_REMOVED',
    severity: 'WARN',
    details: `Removed trusted sender ${existing.email_address}.`,
    ipAddress: req.ip || '',
  });

  res.json({ deleted: true });
});

phishingRouter.get('/admin/smtp-status', requirePhishingAdmin, (_req, res) => {
  res.json({ smtp: getSmtpStatusSummary() });
});

phishingRouter.post(
  '/admin/smtp-test',
  requirePhishingAdmin,
  smtpTestRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    const { recipientEmail } = req.body || {};
    if (
      !recipientEmail ||
      typeof recipientEmail !== 'string' ||
      !isValidEmail(recipientEmail.trim())
    ) {
      res.status(400).json({ error: 'Please provide a valid recipient email address.' });
      return;
    }

    const normalizedRecipient = recipientEmail.trim().toLowerCase();
    const result = await verifyAndSendSmtpTestEmail(
      normalizedRecipient,
      'AegisMail',
      req.user!.email
    );

    logPhishingSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: result.success ? 'SMTP_TEST_SUCCEEDED' : 'SMTP_TEST_FAILED',
      severity: result.success ? 'INFO' : 'WARN',
      details: result.success
        ? `Security admin verified SMTP and mail server accepted test email to ${normalizedRecipient}.`
        : `Security admin SMTP test to ${normalizedRecipient} failed: ${result.error || 'Unknown error'}`,
      ipAddress: req.ip || '',
    });

    res.json(result);
  }
);
