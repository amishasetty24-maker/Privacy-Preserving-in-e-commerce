import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migratePaymentInvoiceSchema } from './paymentInvoiceSchema.ts';

test('payment and invoice migration is repeatable and preserves existing records', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);
    CREATE TABLE orders (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
    CREATE TABLE feedback_invitations (id TEXT PRIMARY KEY);
    CREATE TABLE feedback_reviews (id INTEGER PRIMARY KEY);
    INSERT INTO users VALUES (1, 'customer@example.com');
    INSERT INTO orders VALUES ('ORD-TEST-1001', 1);
    INSERT INTO orders VALUES ('ORD-TEST-1002', 1);
    INSERT INTO feedback_invitations VALUES ('feedback-existing');
    INSERT INTO feedback_reviews VALUES (1);
  `);

  migratePaymentInvoiceSchema(db);
  migratePaymentInvoiceSchema(db);

  db.prepare(
    `INSERT INTO payment_transactions
      (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('KG-TXN-TEST-1001', 'ORD-TEST-1001', 1, 'customer@example.com', 42.5, 'USD', 'Card', 'PAID', '2026-01-01T00:00:00.000Z');
  db.prepare(
    `INSERT INTO invoices
      (invoice_number, order_id, transaction_reference, user_id, customer_email, amount, currency, invoice_date, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('KG-INV-20260101-TEST1001', 'ORD-TEST-1001', 'KG-TXN-TEST-1001', 1, 'customer@example.com', 42.5, 'USD', '2026-01-01', 'ISSUED', '2026-01-01T00:00:00.000Z');

  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM payment_transactions').get() as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM invoices').get() as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM feedback_invitations').get() as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM feedback_reviews').get() as { count: number }).count, 1);
  assert.throws(() =>
    db.prepare(
      `INSERT INTO payment_transactions
        (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('KG-TXN-DUPLICATE', 'ORD-TEST-1001', 1, 'customer@example.com', 42.5, 'USD', 'Card', 'PAID', '2026-01-01T00:00:00.000Z')
  );
  assert.throws(() =>
    db.prepare(
      `INSERT INTO payment_transactions
        (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('kg-txn-test-1001', 'ORD-TEST-1002', 1, 'customer@example.com', 42.5, 'USD', 'Card', 'PAID', '2026-01-01T00:00:00.000Z')
  );
  db.prepare(
    `INSERT INTO payment_transactions
      (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run('KG-TXN-TEST-1002', 'ORD-TEST-1002', 1, 'customer@example.com', 42.5, 'USD', 'Card', 'PAID', '2026-01-01T00:00:00.000Z');
  assert.throws(() =>
    db.prepare(
      `INSERT INTO invoices
        (invoice_number, order_id, transaction_reference, user_id, customer_email, amount, currency, invoice_date, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('kg-inv-20260101-test1001', 'ORD-TEST-1002', 'KG-TXN-TEST-1002', 1, 'customer@example.com', 42.5, 'USD', '2026-01-01', 'ISSUED', '2026-01-01T00:00:00.000Z')
  );
  db.close();
});
