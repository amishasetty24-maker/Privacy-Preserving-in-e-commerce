import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from '../../shared/feedbackCategories.ts';
import { env } from '../config/env.ts';
import { migrateFeedbackSchema } from '../database/feedbackSchema.ts';
import { createOrSendFeedbackInvitation } from './feedbackInvitationService.ts';

function createDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL
    );
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL
    );
    INSERT INTO users (id, name, email, role)
    VALUES (7, 'Customer One', 'customer@example.test', 'customer');
    INSERT INTO orders (id, user_id, status) VALUES ('ORD-7', 7, 'PROCESSING');
  `);
  migrateFeedbackSchema(db);
  return db;
}

const fixedDate = new Date('2026-12-05T00:00:00.000Z');

test('a newly created feedback invitation uses the configured localhost email URL by default', async () => {
  const db = createDatabase();
  let emailedUrl = '';
  try {
    assert.equal(env.appBaseUrl, 'http://localhost:3000');
    const invitation = await createOrSendFeedbackInvitation(
      { customerId: 7, category: 'OVERALL_EXPERIENCE' },
      {
        database: db,
        now: fixedDate,
        sendEmail: async ({ feedbackUrl }) => {
          emailedUrl = feedbackUrl;
          return { delivered: true, messageId: 'message-id', errorMessage: '' };
        },
      }
    );
    const actualUrl = new URL(invitation.approved_url);
    assert.equal(invitation.delivered, true);
    assert.equal(actualUrl.origin, 'http://localhost:3000');
    assert.equal(actualUrl.searchParams.get('app'), 'ecommerce');
    assert.equal(actualUrl.searchParams.get('feedback_invitation'), invitation.invitation_id);
    assert.equal(emailedUrl, invitation.approved_url);
  } finally {
    db.close();
  }
});

test('administrator can create category-specific invitations without an order reference', async () => {
  const db = createDatabase();
  const sentCategories: FeedbackCategory[] = [];

  for (const category of FEEDBACK_CATEGORIES) {
    const result = await createOrSendFeedbackInvitation(
      { customerId: 7, category: category.value },
      {
        database: db,
        appBaseUrl: 'https://shop.example.test/',
        now: fixedDate,
        sendEmail: async (message) => {
          sentCategories.push(message.category);
          assert.equal(message.orderId, null);
          const feedbackUrl = new URL(message.feedbackUrl);
          assert.equal(feedbackUrl.origin, 'https://shop.example.test');
          assert.equal(feedbackUrl.searchParams.get('app'), 'ecommerce');
          assert.ok(feedbackUrl.searchParams.get('feedback_invitation'));
          assert.notEqual(feedbackUrl.hostname, 'localhost');
          return { delivered: true, messageId: 'message-id', errorMessage: '' };
        },
      }
    );
    assert.equal(result.delivered, true);
    assert.equal(result.category, category.value);
    assert.equal(result.order_id, null);
    assert.equal(result.status, 'SENT');
  }

  assert.deepEqual(sentCategories, FEEDBACK_CATEGORIES.map((category) => category.value));
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS count FROM feedback_invitations').get() as { count: number }).count,
    FEEDBACK_CATEGORIES.length
  );
  db.close();
});

test('invitation records an SMTP failure and does not report it as sent', async () => {
  const db = createDatabase();
  const result = await createOrSendFeedbackInvitation(
    { customerId: 7, category: 'DELIVERY_EXPERIENCE' },
    {
      database: db,
      appBaseUrl: 'https://shop.example.test/',
      now: fixedDate,
      sendEmail: async () => ({
        delivered: false,
        messageId: null,
        errorMessage: 'SMTP unavailable',
      }),
    }
  );

  assert.equal(result.delivered, false);
  assert.equal(result.status, 'FAILED');
  assert.equal(result.email_delivery_status, 'FAILED');
  assert.equal(result.sent_at, null);
  assert.equal(result.error_message, 'SMTP unavailable');
  const saved = db
    .prepare('SELECT status, email_delivery_status, delivery_error FROM feedback_invitations WHERE id = ?')
    .get(result.invitation_id) as {
    status: string;
    email_delivery_status: string;
    delivery_error: string;
  };
  assert.equal(saved.status, 'FAILED');
  assert.equal(saved.email_delivery_status, 'FAILED');
  assert.equal(saved.delivery_error, 'SMTP unavailable');
  db.close();
});

test('an optional order reference must belong to the selected customer', async () => {
  const db = createDatabase();
  await assert.rejects(
    createOrSendFeedbackInvitation(
      { customerId: 7, category: 'PRODUCT_QUALITY', orderId: 'ORD-NOT-OWNED' },
      { database: db, sendEmail: async () => assert.fail('must not send') }
    ),
    /does not belong to this customer/
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS count FROM feedback_invitations').get() as { count: number }).count,
    0
  );
  db.close();
});
