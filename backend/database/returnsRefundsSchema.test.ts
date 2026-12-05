import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrateReturnsRefundsSchema } from './returnsRefundsSchema.ts';

test('returns and refunds migration is repeatable and preserves existing commerce data', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL);
    CREATE TABLE orders (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id));
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id));
    CREATE TABLE payment_transactions (
      transaction_reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
      order_id TEXT NOT NULL REFERENCES orders(id)
    );
    CREATE TABLE feedback_invitations (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
    INSERT INTO users VALUES (1, 'Existing customer', 'customer@example.test');
    INSERT INTO orders VALUES ('ORD-EXISTING', 1);
    INSERT INTO order_items VALUES (1, 'ORD-EXISTING');
    INSERT INTO payment_transactions VALUES ('KG-TXN-EXISTING', 'ORD-EXISTING');
    INSERT INTO feedback_invitations VALUES ('feedback-existing', 1);
  `);

  try {
    migrateReturnsRefundsSchema(db);
    migrateReturnsRefundsSchema(db);
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM feedback_invitations').get() as { count: number }).count,
      1
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM orders').get() as { count: number }).count,
      1
    );
    assert.equal(
      (db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('return_requests', 'return_request_items', 'refunds', 'return_status_history', 'return_email_notifications')").get() as { count: number }).count,
      5
    );

    db.prepare(
      `INSERT INTO return_requests
       (id, order_id, user_id, customer_email, reason, status, created_at, updated_at)
       VALUES ('return-1', 'ORD-EXISTING', 1, 'customer@example.test', 'Damaged', 'REQUESTED', 'now', 'now')`
    ).run();
    assert.throws(() =>
      db.prepare(
        `INSERT INTO return_requests
         (id, order_id, user_id, customer_email, reason, status, created_at, updated_at)
         VALUES ('return-2', 'ORD-EXISTING', 1, 'customer@example.test', 'Damaged', 'INVALID', 'now', 'now')`
      ).run()
    );
  } finally {
    db.close();
  }
});
