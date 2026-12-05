import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrateFeedbackSchema } from './feedbackSchema.ts';

test('feedback migration is repeatable and allows multiple categories or no order reference', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id)
    );
    INSERT INTO users (id) VALUES (17);
    INSERT INTO orders (id, user_id) VALUES ('ORD-LEGACY-1', 17);
  `);

  migrateFeedbackSchema(db);
  migrateFeedbackSchema(db);

  assert.equal(
    (db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count,
    1
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count,
    1
  );

  db.prepare(
    `INSERT INTO feedback_invitations
      (id, user_id, order_id, status, approved_url, created_at, expires_at)
     VALUES (?, ?, ?, 'PENDING', ?, ?, ?)`
  ).run(
    'invitation-1',
    17,
    'ORD-LEGACY-1',
    'https://shop.example.test/',
    '2026-12-04T00:00:00.000Z',
    '2027-01-03T00:00:00.000Z'
  );

  db.prepare(
    `INSERT INTO feedback_invitations
      (id, user_id, order_id, category, status, approved_url, created_at, expires_at)
     VALUES (?, ?, ?, 'PRODUCT_QUALITY', 'PENDING', ?, ?, ?)`
  ).run(
    'invitation-2',
    17,
    'ORD-LEGACY-1',
    'https://shop.example.test/?feedback_invitation=invitation-2',
    '2026-12-04T00:00:00.000Z',
    '2027-01-03T00:00:00.000Z'
  );
  db.prepare(
    `INSERT INTO feedback_invitations
      (id, user_id, order_id, category, status, approved_url, created_at, expires_at)
     VALUES (?, ?, NULL, 'WEBSITE_EXPERIENCE', 'PENDING', ?, ?, ?)`
  ).run(
    'invitation-no-order',
    17,
    'https://shop.example.test/?feedback_invitation=invitation-no-order',
    '2026-12-04T00:00:00.000Z',
    '2027-01-03T00:00:00.000Z'
  );

  assert.equal(
    (db.prepare('SELECT COUNT(*) AS count FROM feedback_invitations').get() as { count: number }).count,
    3
  );
  assert.equal(
    (db.prepare("SELECT order_id FROM feedback_invitations WHERE id = 'invitation-no-order'").get() as {
      order_id: string | null;
    }).order_id,
    null
  );
  db.close();
});

test('feedback migration adds the sending lease to an existing invitation table', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id)
    );
    INSERT INTO users (id) VALUES (17);
    INSERT INTO orders (id, user_id) VALUES ('ORD-LEGACY-2', 17);
    CREATE TABLE feedback_invitations (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      order_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      approved_url TEXT NOT NULL,
      created_at TEXT NOT NULL,
      sent_at TEXT,
      expires_at TEXT NOT NULL
    );
    INSERT INTO feedback_invitations
      (id, user_id, order_id, status, approved_url, created_at, expires_at)
    VALUES ('legacy-invitation', 17, 'ORD-LEGACY-2', 'SENDING', 'https://shop.example.test/',
      '2026-12-04T00:00:00.000Z', '2027-01-03T00:00:00.000Z');
    CREATE TABLE feedback_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invitation_id TEXT NOT NULL UNIQUE REFERENCES feedback_invitations(id),
      user_id INTEGER NOT NULL,
      order_id TEXT NOT NULL UNIQUE,
      rating INTEGER NOT NULL,
      feedback_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    INSERT INTO feedback_reviews
      (id, invitation_id, user_id, order_id, rating, feedback_text, created_at)
    VALUES (9, 'legacy-invitation', 17, 'ORD-LEGACY-2', 4, 'Legacy response', '2026-12-04T00:10:00.000Z');
  `);

  migrateFeedbackSchema(db);

  const columns = db.prepare('PRAGMA table_info(feedback_invitations)').all() as Array<{ name: string }>;
  assert.ok(columns.some((column) => column.name === 'sending_started_at'));
  assert.equal(
    (db.prepare('SELECT status FROM feedback_invitations WHERE id = ?').get('legacy-invitation') as { status: string }).status,
    'SENDING'
  );
  assert.equal(
    (db.prepare('SELECT feedback_text FROM feedback_reviews WHERE id = 9').get() as {
      feedback_text: string;
    }).feedback_text,
    'Legacy response'
  );
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  db.close();
});
