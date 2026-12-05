import type { DatabaseSync } from 'node:sqlite';

const INVITATION_COLUMNS = `
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  order_id TEXT,
  category TEXT NOT NULL DEFAULT 'OVERALL_EXPERIENCE'
    CHECK(category IN (
      'WEBSITE_EXPERIENCE',
      'PRODUCT_QUALITY',
      'PAYMENT_EXPERIENCE',
      'DELIVERY_EXPERIENCE',
      'CUSTOMER_SUPPORT',
      'OVERALL_EXPERIENCE'
    )),
  category_claim_required INTEGER NOT NULL DEFAULT 0 CHECK(category_claim_required IN (0, 1)),
  order_delivery_required INTEGER NOT NULL DEFAULT 1 CHECK(order_delivery_required IN (0, 1)),
  custom_question TEXT,
  custom_message TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'REVOKED', 'COMPLETED')),
  email_delivery_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(email_delivery_status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  delivery_error TEXT NOT NULL DEFAULT '',
  approved_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sending_started_at TEXT,
  sent_at TEXT,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
`;

const REVIEW_COLUMNS = `
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invitation_id TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  order_id TEXT,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  feedback_text TEXT NOT NULL DEFAULT '' CHECK(length(feedback_text) <= 2000),
  created_at TEXT NOT NULL,
  FOREIGN KEY (invitation_id) REFERENCES feedback_invitations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
`;

interface TableColumn {
  name: string;
  notnull: number;
}

interface TableIndex {
  name: string;
  unique: number;
}

function getColumns(db: DatabaseSync, table: string): TableColumn[] {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => ({
    name: String(row.name),
    notnull: Number(row.notnull),
  }));
}

function hasUniqueOrderId(db: DatabaseSync, table: string): boolean {
  const indexes: TableIndex[] = db.prepare(`PRAGMA index_list(${table})`).all().map((row) => ({
    name: String(row.name),
    unique: Number(row.unique),
  }));
  return indexes.some((index) => {
    if (!index.unique) return false;
    const escapedName = index.name.replace(/"/g, '""');
    const columns = db
      .prepare(`PRAGMA index_info("${escapedName}")`)
      .all()
      .map((row) => String(row.name));
    return columns.length === 1 && columns[0] === 'order_id';
  });
}

function columnOr(columns: Set<string>, name: string, fallback: string): string {
  return columns.has(name) ? name : fallback;
}

function rebuildInvitationTable(db: DatabaseSync): void {
  const columns = new Set(getColumns(db, 'feedback_invitations').map((column) => column.name));
  const category = columnOr(columns, 'category', "'OVERALL_EXPERIENCE'");
  const categoryClaimRequired = columnOr(columns, 'category_claim_required', '0');
  const orderDeliveryRequired = columnOr(columns, 'order_delivery_required', '1');
  const customQuestion = columnOr(columns, 'custom_question', 'NULL');
  const customMessage = columnOr(columns, 'custom_message', 'NULL');
  const emailDeliveryStatus = columnOr(
    columns,
    'email_delivery_status',
    "CASE WHEN status IN ('SENT', 'COMPLETED') THEN 'SENT' WHEN status = 'FAILED' THEN 'FAILED' WHEN status = 'SENDING' THEN 'SENDING' ELSE 'PENDING' END"
  );
  const deliveryError = columnOr(columns, 'delivery_error', "''");
  const sendingStartedAt = columnOr(columns, 'sending_started_at', 'NULL');

  db.exec(`
    CREATE TABLE feedback_invitations_next (${INVITATION_COLUMNS});
    INSERT INTO feedback_invitations_next
      (id, user_id, order_id, category, category_claim_required, order_delivery_required,
       custom_question, custom_message,
       status, email_delivery_status, delivery_error, approved_url, created_at,
       sending_started_at, sent_at, expires_at)
    SELECT id, user_id, order_id, ${category}, ${categoryClaimRequired}, ${orderDeliveryRequired}, ${customQuestion},
           ${customMessage}, status, ${emailDeliveryStatus}, ${deliveryError}, approved_url,
           created_at, ${sendingStartedAt}, sent_at, expires_at
    FROM feedback_invitations;
    DROP TABLE feedback_invitations;
    ALTER TABLE feedback_invitations_next RENAME TO feedback_invitations;
  `);
}

function rebuildReviewTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE feedback_reviews_next (${REVIEW_COLUMNS});
    INSERT INTO feedback_reviews_next
      (id, invitation_id, user_id, order_id, rating, feedback_text, created_at)
    SELECT id, invitation_id, user_id, order_id, rating, feedback_text, created_at
    FROM feedback_reviews;
    DROP TABLE feedback_reviews;
    ALTER TABLE feedback_reviews_next RENAME TO feedback_reviews;
  `);
}

export function migrateFeedbackSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback_invitations (${INVITATION_COLUMNS});
    CREATE TABLE IF NOT EXISTS feedback_reviews (${REVIEW_COLUMNS});
  `);

  const invitationColumns = getColumns(db, 'feedback_invitations');
  const invitationColumnNames = new Set(invitationColumns.map((column) => column.name));
  const reviewColumns = getColumns(db, 'feedback_reviews');
  const reviewColumnNames = new Set(reviewColumns.map((column) => column.name));
  const invitationNeedsRebuild =
    invitationColumns.find((column) => column.name === 'order_id')?.notnull === 1 ||
    hasUniqueOrderId(db, 'feedback_invitations') ||
    ![
      'category',
      'category_claim_required',
      'order_delivery_required',
      'custom_question',
      'custom_message',
      'email_delivery_status',
      'delivery_error',
      'sending_started_at',
    ].every((column) => invitationColumnNames.has(column));
  const reviewNeedsRebuild =
    reviewColumns.find((column) => column.name === 'order_id')?.notnull === 1 ||
    hasUniqueOrderId(db, 'feedback_reviews') ||
    !['feedback_text'].every((column) => reviewColumnNames.has(column));

  if (invitationNeedsRebuild || reviewNeedsRebuild) {
    const foreignKeysEnabled = Boolean(
      (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys
    );
    if (foreignKeysEnabled) db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('BEGIN IMMEDIATE;');
      if (invitationNeedsRebuild) rebuildInvitationTable(db);
      if (reviewNeedsRebuild) rebuildReviewTable(db);
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    } finally {
      if (foreignKeysEnabled) db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_feedback_invitations_user_created
      ON feedback_invitations(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feedback_invitations_category_status
      ON feedback_invitations(category, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_feedback_reviews_user_created
      ON feedback_reviews(user_id, created_at DESC);
  `);
}
