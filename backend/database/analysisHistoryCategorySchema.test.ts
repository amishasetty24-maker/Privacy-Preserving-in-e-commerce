import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrateAnalysisHistoryCategory } from './analysisHistoryCategorySchema.ts';

test('analysis history category migration preserves records and enables returns/refunds', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    CREATE TABLE analysis_history (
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
          'ORDER_AND_DELIVERY', 'FEEDBACK_AND_REVIEWS', 'PAYMENTS_AND_INVOICES', 'UNKNOWN'
        )),
      analyzed_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    INSERT INTO users VALUES (7);
    INSERT INTO analysis_history
      (user_id, source_type, ml_prediction, url_risk_level, final_result, analyzed_at, subject)
      VALUES (7, 'pasted_text', 'UNAVAILABLE', 'NONE', 'UNVERIFIED', '2026-01-01', 'Existing analysis');
  `);

  try {
    migrateAnalysisHistoryCategory(db);
    migrateAnalysisHistoryCategory(db);
    const history = db
      .prepare('SELECT id, subject, communication_category FROM analysis_history')
      .get() as { id: number; subject: string; communication_category: string };
    assert.equal(history.id, 1);
    assert.equal(history.subject, 'Existing analysis');
    assert.equal(history.communication_category, 'UNKNOWN');
    db.prepare(
      `INSERT INTO analysis_history
       (user_id, source_type, ml_prediction, url_risk_level, final_result, analyzed_at, communication_category)
       VALUES (7, 'pasted_text', 'UNAVAILABLE', 'NONE', 'UNVERIFIED', '2026-01-02', 'RETURNS_AND_REFUNDS')`
    ).run();
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});
