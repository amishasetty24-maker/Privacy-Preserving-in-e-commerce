import type { DatabaseSync } from 'node:sqlite';

export function migrateReturnsRefundsSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS return_requests (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      customer_email TEXT NOT NULL,
      reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 300),
      description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 2000),
      status TEXT NOT NULL DEFAULT 'REQUESTED'
        CHECK(status IN (
          'REQUESTED',
          'APPROVED',
          'REJECTED',
          'RETURN_RECEIVED',
          'REFUND_PENDING',
          'REFUNDED'
        )),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS return_request_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_request_id TEXT NOT NULL,
      order_item_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      unit_price REAL NOT NULL CHECK(unit_price >= 0),
      requested_return_amount REAL NOT NULL CHECK(requested_return_amount >= 0),
      FOREIGN KEY (return_request_id) REFERENCES return_requests(id) ON DELETE CASCADE,
      FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE,
      UNIQUE(return_request_id, order_item_id)
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      refund_reference TEXT NOT NULL COLLATE NOCASE UNIQUE,
      return_request_id TEXT NOT NULL UNIQUE,
      transaction_reference TEXT NOT NULL,
      order_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL CHECK(amount > 0),
      currency TEXT NOT NULL CHECK(length(currency) = 3),
      status TEXT NOT NULL CHECK(status IN ('PENDING', 'COMPLETED', 'FAILED')),
      simulated_payment_mode TEXT NOT NULL DEFAULT 'SIMULATED'
        CHECK(simulated_payment_mode = 'SIMULATED'),
      created_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (return_request_id) REFERENCES return_requests(id) ON DELETE CASCADE,
      FOREIGN KEY (transaction_reference)
        REFERENCES payment_transactions(transaction_reference) ON DELETE RESTRICT,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS return_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_request_id TEXT NOT NULL,
      previous_status TEXT,
      new_status TEXT NOT NULL
        CHECK(new_status IN (
          'REQUESTED',
          'APPROVED',
          'REJECTED',
          'RETURN_RECEIVED',
          'REFUND_PENDING',
          'REFUNDED'
        )),
      changed_by_user_id INTEGER NOT NULL,
      changed_at TEXT NOT NULL,
      reason TEXT,
      FOREIGN KEY (return_request_id) REFERENCES return_requests(id) ON DELETE CASCADE,
      FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS return_email_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_request_id TEXT NOT NULL,
      event_type TEXT NOT NULL
        CHECK(event_type IN (
          'REQUEST_RECEIVED',
          'APPROVED',
          'REJECTED',
          'RETURN_RECEIVED',
          'REFUND_INITIATED',
          'REFUND_COMPLETED'
        )),
      delivery_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(delivery_status IN ('PENDING', 'SENT', 'FAILED')),
      message_id TEXT,
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT,
      FOREIGN KEY (return_request_id) REFERENCES return_requests(id) ON DELETE CASCADE,
      UNIQUE(return_request_id, event_type)
    );

    CREATE INDEX IF NOT EXISTS idx_return_requests_user_created
      ON return_requests(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_return_requests_order_status
      ON return_requests(order_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_return_request_items_order_item
      ON return_request_items(order_item_id);
    CREATE INDEX IF NOT EXISTS idx_refunds_order_status
      ON refunds(order_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_refunds_transaction
      ON refunds(transaction_reference);
    CREATE INDEX IF NOT EXISTS idx_return_history_request_time
      ON return_status_history(return_request_id, changed_at DESC);
  `);
}
