import bcrypt from 'bcryptjs';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { env } from '../config/env.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'phishing.db');
export const phishingDb = new DatabaseSync(DB_PATH);

phishingDb.exec('PRAGMA journal_mode = WAL;');
phishingDb.exec('PRAGMA foreign_keys = ON;');

phishingDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trusted_senders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_address TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL,
    organization_name TEXT NOT NULL,
    added_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS analysis_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    source_type TEXT NOT NULL CHECK(source_type IN ('pasted_text', 'eml_upload')),
    sender_email TEXT NOT NULL DEFAULT '',
    recipient_email TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    urls_json TEXT NOT NULL DEFAULT '[]',
    order_id TEXT DEFAULT '',
    claimed_status TEXT DEFAULT '',
    actual_status TEXT DEFAULT '',
    order_found INTEGER,
    status_matches INTEGER,
    sender_verified INTEGER NOT NULL DEFAULT 0,
    ml_prediction TEXT NOT NULL,
    ml_confidence REAL,
    url_risk_level TEXT NOT NULL,
    final_result TEXT NOT NULL CHECK(final_result IN ('VERIFIED', 'SUSPICIOUS', 'UNVERIFIED')),
    reasons_json TEXT NOT NULL DEFAULT '[]',
    checks_json TEXT NOT NULL DEFAULT '{}',
    communication_category TEXT NOT NULL DEFAULT 'UNKNOWN'
      CHECK(communication_category IN (
        'ORDER_AND_DELIVERY',
        'FEEDBACK_AND_REVIEWS',
        'PAYMENTS_AND_INVOICES',
        'UNKNOWN'
      )),
    analyzed_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS security_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    actor_email TEXT DEFAULT '',
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'INFO',
    details TEXT NOT NULL,
    ip_address TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

function ensurePhishingColumn(table: string, column: string, definition: string): void {
  const cols = phishingDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    phishingDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensurePhishingColumn('users', 'firebase_uid', 'TEXT');
ensurePhishingColumn('users', 'photo_url', "TEXT DEFAULT ''");
ensurePhishingColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'password'");
ensurePhishingColumn(
  'analysis_history',
  'communication_category',
  "TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK(communication_category IN ('ORDER_AND_DELIVERY', 'FEEDBACK_AND_REVIEWS', 'PAYMENTS_AND_INVOICES', 'UNKNOWN'))"
);
phishingDb.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_phishing_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL AND firebase_uid != ''"
);

export function seedPhishingDatabase(): void {
  const now = new Date().toISOString();

  // 1. Provision or sync secure Phishing Admin account from PHISHING_ADMIN_PASSWORD env var
  const existingAdmin = phishingDb
    .prepare('SELECT id, password_hash, role FROM users WHERE email = ?')
    .get(env.phishingAdminEmail) as
    | { id: number; password_hash: string; role: 'customer' | 'admin' }
    | undefined;

  if (env.phishingAdminPassword) {
    if (env.phishingAdminPassword.length < 8) {
      console.warn(
        '[AegisMail] Notice: PHISHING_ADMIN_PASSWORD is shorter than 8 characters. Syncing hash so admin login remains functional; consider updating to 8+ characters in AI Studio Secrets.'
      );
    }

    const needsUpdate =
      !existingAdmin ||
      existingAdmin.role !== 'admin' ||
      !existingAdmin.password_hash.startsWith('$2') ||
      !bcrypt.compareSync(env.phishingAdminPassword, existingAdmin.password_hash);

    if (needsUpdate) {
      const hash = bcrypt.hashSync(env.phishingAdminPassword, 10);
      if (existingAdmin) {
        phishingDb
          .prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?")
          .run(hash, existingAdmin.id);
        phishingDb
          .prepare(
            `INSERT INTO security_logs (actor_user_id, actor_email, event_type, severity, details, ip_address, created_at)
             VALUES (?, ?, 'ADMIN_PASSWORD_UPDATED', 'INFO', 'AegisMail administrator password synced from environment configuration.', 'localhost', ?)`
          )
          .run(existingAdmin.id, env.phishingAdminEmail, now);
      } else {
        phishingDb
          .prepare(
            `INSERT INTO users (name, email, password_hash, role, created_at)
             VALUES (?, ?, ?, 'admin', ?)`
          )
          .run('AegisMail Security Admin', env.phishingAdminEmail, hash, now);
      }
    }

    // Remove stale unconfigured placeholder admin rows from initial setup if another email is configured
    phishingDb
      .prepare(
        "DELETE FROM users WHERE role = 'admin' AND password_hash = '!PASSWORD_NOT_CONFIGURED' AND email != ?"
      )
      .run(env.phishingAdminEmail);
  } else if (!existingAdmin) {
    phishingDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, created_at)
         VALUES (?, ?, '!PASSWORD_NOT_CONFIGURED', 'admin', ?)`
      )
      .run('AegisMail Security Admin', env.phishingAdminEmail, now);
  }

  // 2. Seed matching demo customer for seamless cross-app testing
  const customerCount = phishingDb
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'customer'")
    .get() as { cnt: number };

  if (customerCount.cnt === 0) {
    const custHash = bcrypt.hashSync('SecurityPass!2026', 10);
    phishingDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, created_at)
         VALUES (?, ?, ?, 'customer', ?)`
      )
      .run('Alex Rivera', 'alex.rivera@example.com', custHash, now);
  }

  // 3. Seed approved trusted senders for E-Commerce verification
  const trustedCount = phishingDb
    .prepare('SELECT COUNT(*) as cnt FROM trusted_senders')
    .get() as { cnt: number };

  if (trustedCount.cnt === 0) {
    const defaults = [
      {
        email: 'orders@kansogoods.com',
        domain: 'kansogoods.com',
        org: 'Kanso Goods — Official Order Notifications',
      },
      {
        email: 'notifications@kansogoods.com',
        domain: 'kansogoods.com',
        org: 'Kanso Goods — Dispatch Updates',
      },
      {
        email: 'support@kansogoods.com',
        domain: 'kansogoods.com',
        org: 'Kanso Goods — Customer Support',
      },
    ];

    const insertTrusted = phishingDb.prepare(
      `INSERT INTO trusted_senders (email_address, domain, organization_name, added_by, created_at)
       VALUES (?, ?, ?, 'system_seed', ?)`
    );

    for (const t of defaults) {
      insertTrusted.run(t.email, t.domain, t.org, now);
    }
  }
}
