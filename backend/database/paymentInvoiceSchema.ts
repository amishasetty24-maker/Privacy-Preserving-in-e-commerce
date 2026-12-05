import type { DatabaseSync } from 'node:sqlite';

export function migratePaymentInvoiceSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
      order_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      customer_email TEXT NOT NULL,
      amount REAL NOT NULL CHECK(amount >= 0),
      currency TEXT NOT NULL CHECK(length(currency) = 3),
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PENDING', 'PAID', 'REFUNDED', 'FAILED')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
      order_id TEXT NOT NULL UNIQUE,
      transaction_reference TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      customer_email TEXT NOT NULL,
      amount REAL NOT NULL CHECK(amount >= 0),
      currency TEXT NOT NULL CHECK(length(currency) = 3),
      invoice_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ISSUED', 'PAID', 'VOID')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (transaction_reference)
        REFERENCES payment_transactions(transaction_reference) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_payment_transactions_user_created
      ON payment_transactions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payment_transactions_order
      ON payment_transactions(order_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_user_created
      ON invoices(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_invoices_order
      ON invoices(order_id);
  `);
}
