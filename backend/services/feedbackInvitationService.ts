import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { env } from '../config/env.ts';
import { isFeedbackCategory, type FeedbackCategory } from '../../shared/feedbackCategories.ts';

const INVITATION_EXPIRY_DAYS = 30;

export interface CreateFeedbackInvitationInput {
  customerId: number;
  category: FeedbackCategory;
  customQuestion?: string | null;
  customMessage?: string | null;
  orderId?: string | null;
}

export interface FeedbackInvitationSendResult {
  invitation_id: string;
  customer_id: number;
  order_id: string | null;
  category: FeedbackCategory;
  status: string;
  email_delivery_status: string;
  approved_url: string;
  created_at: string;
  sent_at: string | null;
  expires_at: string;
  delivered: boolean;
  error_message: string;
}

interface StoredInvitation {
  id: string;
  user_id: number;
  order_id: string | null;
  category: FeedbackCategory;
  status: string;
  email_delivery_status: string;
  approved_url: string;
  created_at: string;
  sent_at: string | null;
  expires_at: string;
}

interface FeedbackEmailSender {
  delivered: boolean;
  messageId: string | null;
  errorMessage: string;
}

interface InvitationDependencies {
  database?: DatabaseSync;
  appBaseUrl?: string;
  now?: Date;
  sendEmail?: (input: {
    customerName: string;
    customerEmail: string;
    orderId: string | null;
    items: Array<{ product_name: string; quantity: number }>;
    category: FeedbackCategory;
    customQuestion: string | null;
    customMessage: string | null;
    feedbackUrl: string;
    expiresAt: string;
  }) => Promise<FeedbackEmailSender>;
}

export async function createOrSendFeedbackInvitation(
  input: CreateFeedbackInvitationInput,
  dependencies: InvitationDependencies = {}
): Promise<FeedbackInvitationSendResult> {
  if (!Number.isInteger(input.customerId) || input.customerId < 1) {
    throw new Error('A valid customer is required.');
  }
  if (!isFeedbackCategory(input.category)) {
    throw new Error('A valid feedback category is required.');
  }

  const db =
    dependencies.database ?? (await import('../database/ecommerceDb.ts')).ecommerceDb;
  const customer = db
    .prepare("SELECT id, name, email FROM users WHERE id = ? AND role = 'customer'")
    .get(input.customerId) as { id: number; name: string; email: string } | undefined;
  if (!customer) throw new Error('Selected customer was not found.');

  const orderId = input.orderId?.trim() || null;
  if (orderId) {
    const order = db
      .prepare('SELECT id FROM orders WHERE id = ? AND user_id = ?')
      .get(orderId, customer.id);
    if (!order) throw new Error('The selected order does not belong to this customer.');
  }

  const now = dependencies.now || new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
  const invitationId = randomUUID();
  const approvedUrl = new URL(dependencies.appBaseUrl || env.appBaseUrl);
  approvedUrl.searchParams.set('app', 'ecommerce');
  approvedUrl.searchParams.set('feedback_invitation', invitationId);

  db.prepare(
    `INSERT INTO feedback_invitations
      (id, user_id, order_id, category, category_claim_required, custom_question, custom_message,
       order_delivery_required, status, email_delivery_status, approved_url, created_at, expires_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, 0, 'PENDING', 'PENDING', ?, ?, ?)`
  ).run(
    invitationId,
    customer.id,
    orderId,
    input.category,
    input.customQuestion?.trim() || null,
    input.customMessage?.trim() || null,
    approvedUrl.toString(),
    nowIso,
    expiresAt
  );

  db.prepare(
    `UPDATE feedback_invitations
     SET status = 'SENDING', email_delivery_status = 'SENDING', sending_started_at = ?
     WHERE id = ? AND status = 'PENDING'`
  ).run(nowIso, invitationId);

  const items = orderId
    ? (db
        .prepare('SELECT product_name, quantity FROM order_items WHERE order_id = ?')
        .all(orderId) as Array<{ product_name: string; quantity: number }>)
    : [];
  const sendEmail =
    dependencies.sendEmail ??
    (await import('./emailService.ts')).sendFeedbackInvitationEmail;

  let sendResult: FeedbackEmailSender;
  try {
    sendResult = await sendEmail({
      customerName: customer.name,
      customerEmail: customer.email,
      orderId,
      items,
      category: input.category,
      customQuestion: input.customQuestion?.trim() || null,
      customMessage: input.customMessage?.trim() || null,
      feedbackUrl: approvedUrl.toString(),
      expiresAt,
    });
  } catch (error) {
    sendResult = {
      delivered: false,
      messageId: null,
      errorMessage: error instanceof Error ? error.message : 'SMTP delivery failed.',
    };
  }

  const sentAt = sendResult.delivered ? new Date().toISOString() : null;
  const status = sendResult.delivered ? 'SENT' : 'FAILED';
  db.prepare(
    `UPDATE feedback_invitations
     SET status = ?, email_delivery_status = ?, delivery_error = ?, sent_at = ?,
         sending_started_at = NULL
     WHERE id = ?`
  ).run(status, status, sendResult.errorMessage, sentAt, invitationId);

  const invitation = db
    .prepare(
      `SELECT id, user_id, order_id, category, status, email_delivery_status,
              approved_url, created_at, sent_at, expires_at
       FROM feedback_invitations WHERE id = ?`
    )
    .get(invitationId) as StoredInvitation | undefined;
  if (!invitation) throw new Error('Feedback invitation disappeared after delivery.');

  return {
    invitation_id: invitation.id,
    customer_id: invitation.user_id,
    order_id: invitation.order_id,
    category: invitation.category,
    status: invitation.status,
    email_delivery_status: invitation.email_delivery_status,
    approved_url: invitation.approved_url,
    created_at: invitation.created_at,
    sent_at: invitation.sent_at,
    expires_at: invitation.expires_at,
    delivered: sendResult.delivered,
    error_message: sendResult.errorMessage,
  };
}
