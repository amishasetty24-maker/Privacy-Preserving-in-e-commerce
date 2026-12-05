import type { DatabaseSync } from 'node:sqlite';

const HISTORY_COLUMNS = `
  id, user_id, source_type, sender_email, recipient_email, subject, urls_json,
  order_id, claimed_status, actual_status, order_found, status_matches,
  sender_verified, ml_prediction, ml_confidence, url_risk_level, final_result,
  reasons_json, checks_json, communication_category, analyzed_at
`;

export function migrateAnalysisHistoryCategory(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(analysis_history)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'communication_category')) {
    db.exec(
      "ALTER TABLE analysis_history ADD COLUMN communication_category TEXT NOT NULL DEFAULT 'UNKNOWN'"
    );
  }
  const schema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'analysis_history'")
    .get() as { sql: string } | undefined;
  if (schema?.sql?.includes("'RETURNS_AND_REFUNDS'")) return;

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`
      CREATE TABLE analysis_history_with_returns (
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
            'RETURNS_AND_REFUNDS',
            'UNKNOWN'
          )),
        analyzed_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
      INSERT INTO analysis_history_with_returns (${HISTORY_COLUMNS})
        SELECT ${HISTORY_COLUMNS} FROM analysis_history;
      DROP TABLE analysis_history;
      ALTER TABLE analysis_history_with_returns RENAME TO analysis_history;
      COMMIT;
    `);
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
