import crypto from 'crypto';
import express from 'express';
import { ecommerceDb } from '../database/ecommerceDb.ts';
import {
  requireEcommerceAdmin,
  requireEcommerceAuth,
  requireInterAppAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { verifyOrderRateLimiter } from '../middleware/rateLimit.ts';
import { logEcommerceSecurityEvent } from '../middleware/securityLogger.ts';
import { sendReturnRefundNotificationEmail } from '../services/emailService.ts';
import type { RefundStatus, ReturnNotificationEvent, ReturnStatus } from '../../shared/returnsRefunds.ts';

export const returnsRefundsRouter = express.Router();
export const returnsRefundsVerifyRouter = express.Router();

interface ReturnRecord {
  id: string;
  order_id: string;
  user_id: number;
  customer_name: string;
  customer_email: string;
  reason: string;
  description: string;
  status: ReturnStatus;
  created_at: string;
  updated_at: string;
  refund_reference: string | null;
  refund_amount: number | null;
  refund_currency: string | null;
  refund_status: RefundStatus | null;
  refund_created_at: string | null;
  refund_completed_at: string | null;
  transaction_reference: string | null;
}

class ReturnRequestError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
  }
}

function cents(amount: number): number {
  return Math.round(amount * 100);
}

function getReturnRecord(returnRequestId: string): (ReturnRecord & {
  items: Array<Record<string, unknown>>;
  history: Array<Record<string, unknown>>;
}) | undefined {
  const record = ecommerceDb
    .prepare(
      `SELECT r.id, r.order_id, r.user_id, u.name AS customer_name, r.customer_email, r.reason, r.description,
              r.status, r.created_at, r.updated_at, f.refund_reference,
              f.amount AS refund_amount, f.currency AS refund_currency,
              f.status AS refund_status, f.created_at AS refund_created_at,
              f.completed_at AS refund_completed_at, f.transaction_reference
       FROM return_requests r
       JOIN users u ON u.id = r.user_id
       LEFT JOIN refunds f ON f.return_request_id = r.id
       WHERE r.id = ?`
    )
    .get(returnRequestId) as ReturnRecord | undefined;
  if (!record) return undefined;
  const items = ecommerceDb
    .prepare(
      `SELECT id, order_item_id, product_name, quantity, unit_price, requested_return_amount
       FROM return_request_items WHERE return_request_id = ? ORDER BY id`
    )
    .all(returnRequestId) as Array<Record<string, unknown>>;
  const history = ecommerceDb
    .prepare(
      `SELECT h.previous_status, h.new_status, h.changed_at, h.reason,
              u.email AS changed_by_email
       FROM return_status_history h
       JOIN users u ON u.id = h.changed_by_user_id
       WHERE h.return_request_id = ? ORDER BY h.id`
    )
    .all(returnRequestId) as Array<Record<string, unknown>>;
  return { ...record, items, history };
}

async function notifyReturnEvent(
  returnRequestId: string,
  eventType: ReturnNotificationEvent,
  rejectionReason?: string
): Promise<{ delivered: boolean; messageId: string | null; errorMessage: string }> {
  const notification = ecommerceDb
    .prepare(
      `INSERT OR IGNORE INTO return_email_notifications
       (return_request_id, event_type, delivery_status, created_at)
       VALUES (?, ?, 'PENDING', ?)`
    )
    .run(returnRequestId, eventType, new Date().toISOString());
  if (Number(notification.changes) !== 1) {
    return {
      delivered: false,
      messageId: null,
      errorMessage: 'A notification attempt for this return event was already recorded.',
    };
  }

  const record = getReturnRecord(returnRequestId);
  if (!record) {
    const errorMessage = 'The return request was not found for its notification.';
    ecommerceDb
      .prepare(
        `UPDATE return_email_notifications
         SET delivery_status = 'FAILED', error_message = ? WHERE id = ?`
      )
      .run(errorMessage, Number(notification.lastInsertRowid));
    return { delivered: false, messageId: null, errorMessage };
  }

  const result = await sendReturnRefundNotificationEmail({
    customerEmail: record.customer_email,
    orderId: record.order_id,
    returnRequestId: record.id,
    reason: record.reason,
    status: record.status,
    eventType,
    refundReference: record.refund_reference,
    refundAmount: record.refund_amount,
    refundCurrency: record.refund_currency,
    refundStatus: record.refund_status,
    transactionReference: record.transaction_reference,
    rejectionReason: rejectionReason || null,
  });
  ecommerceDb
    .prepare(
      `UPDATE return_email_notifications
       SET delivery_status = ?, message_id = ?, error_message = ?, sent_at = ?
       WHERE id = ?`
    )
    .run(
      result.delivered ? 'SENT' : 'FAILED',
      result.messageId,
      result.errorMessage,
      result.delivered ? new Date().toISOString() : null,
      Number(notification.lastInsertRowid)
    );
  return result;
}

function requireCustomer(req: AuthenticatedRequest, res: express.Response): boolean {
  if (req.user?.role === 'customer') return true;
  res.status(403).json({ error: 'Only customer accounts can manage their return requests.' });
  return false;
}

returnsRefundsRouter.get(
  '/returns/eligible-orders',
  requireEcommerceAuth,
  (req: AuthenticatedRequest, res) => {
    if (!requireCustomer(req, res)) return;
    const orders = ecommerceDb
      .prepare(
        `SELECT o.id, o.created_at, o.total_amount, t.currency
         FROM orders o
         JOIN payment_transactions t
           ON t.order_id = o.id
          AND t.user_id = o.user_id
          AND lower(t.customer_email) = lower(o.customer_email)
         WHERE o.user_id = ? AND o.status = 'DELIVERED'
           AND o.payment_status = 'PAID' AND t.status = 'PAID'
         ORDER BY o.created_at DESC`
      )
      .all(req.user!.id) as Array<{
      id: string;
      created_at: string;
      total_amount: number;
      currency: string;
    }>;
    const eligibleOrders = orders
      .map((order) => {
        const orderItems = ecommerceDb
          .prepare(
            `SELECT oi.id AS order_item_id, oi.product_name, oi.unit_price, oi.quantity,
                    COALESCE((
                      SELECT SUM(ri.quantity)
                      FROM return_request_items ri
                      JOIN return_requests rr ON rr.id = ri.return_request_id
                      WHERE ri.order_item_id = oi.id AND rr.status != 'REJECTED'
                    ), 0) AS requested_quantity
             FROM order_items oi WHERE oi.order_id = ? ORDER BY oi.id`
          )
          .all(order.id) as Array<{
          order_item_id: number;
          product_name: string;
          unit_price: number;
          quantity: number;
          requested_quantity: number;
        }>;
        const items = orderItems
          .map((item) => ({
            ...item,
            remaining_quantity: item.quantity - item.requested_quantity,
          }))
          .filter((item) => item.remaining_quantity > 0);
        return { ...order, items };
      })
      .filter((order) => order.items.length > 0);
    res.json({ orders: eligibleOrders });
  }
);

returnsRefundsRouter.get('/returns', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  if (!requireCustomer(req, res)) return;
  const ids = ecommerceDb
    .prepare('SELECT id FROM return_requests WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id) as Array<{ id: string }>;
  res.json({ return_requests: ids.map(({ id }) => getReturnRecord(id)).filter(Boolean) });
});

returnsRefundsRouter.get(
  '/orders/:orderId/returns',
  requireEcommerceAuth,
  (req: AuthenticatedRequest, res) => {
    const order = ecommerceDb
      .prepare('SELECT id, user_id FROM orders WHERE id = ?')
      .get(req.params.orderId) as { id: string; user_id: number } | undefined;
    if (!order || (req.user!.role !== 'admin' && order.user_id !== req.user!.id)) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const ids = ecommerceDb
      .prepare(
        `SELECT r.id FROM return_requests r
         JOIN orders o ON o.id = r.order_id AND o.user_id = r.user_id
         WHERE r.order_id = ? AND r.user_id = ?
         ORDER BY r.created_at DESC, r.id`
      )
      .all(order.id, order.user_id) as Array<{ id: string }>;
    res.json({ return_requests: ids.map(({ id }) => getReturnRecord(id)).filter(Boolean) });
  }
);

returnsRefundsRouter.post(
  '/returns',
  requireEcommerceAuth,
  (req: AuthenticatedRequest, res) => {
    if (!requireCustomer(req, res)) return;
    const { order_id, items, reason, description = '' } = req.body || {};
    if (
      typeof order_id !== 'string' ||
      !order_id.trim() ||
      order_id.length > 64 ||
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > 50 ||
      typeof reason !== 'string' ||
      reason.trim().length < 1 ||
      reason.trim().length > 300 ||
      typeof description !== 'string' ||
      description.length > 2000
    ) {
      res.status(400).json({ error: 'A valid order, one or more items, and a return reason are required.' });
      return;
    }

    const normalizedItems: Array<{ orderItemId: number; quantity: number }> = [];
    const seenItems = new Set<number>();
    for (const item of items) {
      const orderItemId = Number(item?.order_item_id);
      const quantity = Number(item?.quantity);
      if (
        !Number.isInteger(orderItemId) ||
        orderItemId <= 0 ||
        !Number.isInteger(quantity) ||
        quantity <= 0 ||
        quantity > 20 ||
        seenItems.has(orderItemId)
      ) {
        res.status(400).json({ error: 'Each returned item must have a unique valid order-item ID and quantity.' });
        return;
      }
      seenItems.add(orderItemId);
      normalizedItems.push({ orderItemId, quantity });
    }

    const returnRequestId = crypto.randomUUID();
    const now = new Date().toISOString();
    try {
      ecommerceDb.exec('BEGIN IMMEDIATE');
      const order = ecommerceDb
        .prepare(
          `SELECT o.id, o.user_id, o.customer_email, o.status, o.payment_status,
                  t.status AS transaction_status, t.currency
           FROM orders o
           JOIN payment_transactions t
             ON t.order_id = o.id
            AND t.user_id = o.user_id
            AND lower(t.customer_email) = lower(o.customer_email)
           WHERE o.id = ?`
        )
        .get(order_id.trim()) as
        | {
            id: string;
            user_id: number;
            customer_email: string;
            status: string;
            payment_status: string;
            transaction_status: string;
            currency: string;
          }
        | undefined;
      if (!order) throw new ReturnRequestError('Order not found or not eligible for return.', 404);
      if (order.user_id !== req.user!.id) {
        throw new ReturnRequestError('Order not found or not eligible for return.', 404);
      }
      if (
        order.status !== 'DELIVERED' ||
        order.payment_status !== 'PAID' ||
        order.transaction_status !== 'PAID'
      ) {
        throw new ReturnRequestError('Only delivered, paid orders are eligible for return.', 409);
      }

      const selectedItems: Array<{
        orderItemId: number;
        productName: string;
        quantity: number;
        unitPrice: number;
        amount: number;
      }> = [];
      for (const requested of normalizedItems) {
        const item = ecommerceDb
          .prepare(
            `SELECT oi.id, oi.product_name, oi.unit_price, oi.quantity,
                    COALESCE((
                      SELECT SUM(ri.quantity)
                      FROM return_request_items ri
                      JOIN return_requests rr ON rr.id = ri.return_request_id
                      WHERE ri.order_item_id = oi.id AND rr.status != 'REJECTED'
                    ), 0) AS requested_quantity
             FROM order_items oi WHERE oi.id = ? AND oi.order_id = ?`
          )
          .get(requested.orderItemId, order.id) as
          | {
              id: number;
              product_name: string;
              unit_price: number;
              quantity: number;
              requested_quantity: number;
            }
          | undefined;
        if (!item) throw new ReturnRequestError('A selected item does not belong to this order.', 400);
        if (requested.quantity > item.quantity - item.requested_quantity) {
          throw new ReturnRequestError(
            `The requested quantity for ${item.product_name} exceeds the remaining returnable quantity.`,
            409
          );
        }
        selectedItems.push({
          orderItemId: item.id,
          productName: item.product_name,
          quantity: requested.quantity,
          unitPrice: item.unit_price,
          amount: cents(item.unit_price * requested.quantity) / 100,
        });
      }

      ecommerceDb
        .prepare(
          `INSERT INTO return_requests
           (id, order_id, user_id, customer_email, reason, description, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'REQUESTED', ?, ?)`
        )
        .run(
          returnRequestId,
          order.id,
          req.user!.id,
          order.customer_email,
          reason.trim(),
          description.trim(),
          now,
          now
        );
      const addItem = ecommerceDb.prepare(
        `INSERT INTO return_request_items
         (return_request_id, order_item_id, product_name, quantity, unit_price, requested_return_amount)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const item of selectedItems) {
        addItem.run(
          returnRequestId,
          item.orderItemId,
          item.productName,
          item.quantity,
          item.unitPrice,
          item.amount
        );
      }
      ecommerceDb
        .prepare(
          `INSERT INTO return_status_history
           (return_request_id, previous_status, new_status, changed_by_user_id, changed_at)
           VALUES (?, NULL, 'REQUESTED', ?, ?)`
        )
        .run(returnRequestId, req.user!.id, now);
      ecommerceDb.exec('COMMIT');
    } catch (error) {
      if (ecommerceDb.isTransaction) ecommerceDb.exec('ROLLBACK');
      if (error instanceof ReturnRequestError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Failed to create return request:', error);
      res.status(500).json({ error: 'Failed to create the return request.' });
      return;
    }

    void notifyReturnEvent(returnRequestId, 'REQUEST_RECEIVED').catch((error: unknown) => {
      console.error('Return request notification failed:', error);
    });
    res.status(201).json({ return_request: getReturnRecord(returnRequestId) });
  }
);

returnsRefundsRouter.get('/admin/returns', requireEcommerceAdmin, (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const rows = ecommerceDb
    .prepare(
      `SELECT r.id
       FROM return_requests r
       JOIN users u ON u.id = r.user_id
       WHERE (? = '' OR lower(u.name) LIKE ? OR lower(u.email) LIKE ? OR lower(r.order_id) LIKE ?)
       ORDER BY r.created_at DESC`
    )
    .all(search, `%${search.toLowerCase()}%`, `%${search.toLowerCase()}%`, `%${search.toLowerCase()}%`) as Array<{
    id: string;
  }>;
  res.json({ return_requests: rows.map(({ id }) => getReturnRecord(id)).filter(Boolean) });
});

returnsRefundsRouter.patch(
  '/admin/returns/:returnRequestId/status',
  requireEcommerceAdmin,
  (req: AuthenticatedRequest, res) => {
    const returnRequestId = req.params.returnRequestId;
    const { status, reason } = req.body || {};
    const allowedTransitions: Partial<Record<ReturnStatus, ReturnStatus[]>> = {
      REQUESTED: ['APPROVED', 'REJECTED'],
      APPROVED: ['RETURN_RECEIVED'],
    };
    const current = ecommerceDb
      .prepare('SELECT status FROM return_requests WHERE id = ?')
      .get(returnRequestId) as { status: ReturnStatus } | undefined;
    if (!current) {
      res.status(404).json({ error: 'Return request not found.' });
      return;
    }
    if (
      typeof status !== 'string' ||
      !allowedTransitions[current.status]?.includes(status as ReturnStatus)
    ) {
      res.status(409).json({ error: `Invalid return status transition from ${current.status}.` });
      return;
    }
    const normalizedReason = typeof reason === 'string' ? reason.trim() : '';
    if (status === 'REJECTED' && (normalizedReason.length < 1 || normalizedReason.length > 500)) {
      res.status(400).json({ error: 'A rejection reason of 1 to 500 characters is required.' });
      return;
    }
    const now = new Date().toISOString();
    try {
      ecommerceDb.exec('BEGIN IMMEDIATE');
      const result = ecommerceDb
        .prepare(
          `UPDATE return_requests SET status = ?, updated_at = ?
           WHERE id = ? AND status = ?`
        )
        .run(status, now, returnRequestId, current.status);
      if (Number(result.changes) !== 1) {
        throw new ReturnRequestError('Return request changed before the update could be applied.', 409);
      }
      ecommerceDb
        .prepare(
          `INSERT INTO return_status_history
           (return_request_id, previous_status, new_status, changed_by_user_id, changed_at, reason)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          returnRequestId,
          current.status,
          status,
          req.user!.id,
          now,
          status === 'REJECTED' ? normalizedReason : null
        );
      ecommerceDb.exec('COMMIT');
    } catch (error) {
      if (ecommerceDb.isTransaction) ecommerceDb.exec('ROLLBACK');
      if (error instanceof ReturnRequestError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Failed to update return status:', error);
      res.status(500).json({ error: 'Failed to update the return request.' });
      return;
    }

    const eventType: ReturnNotificationEvent = status === 'APPROVED'
      ? 'APPROVED'
      : status === 'REJECTED'
        ? 'REJECTED'
        : 'RETURN_RECEIVED';
    void notifyReturnEvent(returnRequestId, eventType, normalizedReason).catch((error: unknown) => {
      console.error('Return status notification failed:', error);
    });
    res.json({ return_request: getReturnRecord(returnRequestId) });
  }
);

returnsRefundsRouter.post(
  '/admin/returns/:returnRequestId/refund',
  requireEcommerceAdmin,
  (req: AuthenticatedRequest, res) => {
    const returnRequestId = req.params.returnRequestId;
    const refundReference = `KG-REF-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`;
    const now = new Date().toISOString();
    try {
      ecommerceDb.exec('BEGIN IMMEDIATE');
      const record = ecommerceDb
        .prepare(
          `SELECT r.id, r.order_id, r.user_id, r.status, t.transaction_reference,
                  t.amount AS original_amount, t.currency, t.status AS transaction_status
           FROM return_requests r
           JOIN payment_transactions t ON t.order_id = r.order_id AND t.user_id = r.user_id
           WHERE r.id = ?`
        )
        .get(returnRequestId) as
        | {
            id: string;
            order_id: string;
            user_id: number;
            status: ReturnStatus;
            transaction_reference: string;
            original_amount: number;
            currency: string;
            transaction_status: string;
          }
        | undefined;
      if (!record) throw new ReturnRequestError('Return request not found.', 404);
      if (record.status !== 'RETURN_RECEIVED') {
        throw new ReturnRequestError('Only received returns can be refunded.', 409);
      }
      if (record.transaction_status !== 'PAID') {
        throw new ReturnRequestError('A paid original transaction is required for a refund.', 409);
      }
      const existingRefund = ecommerceDb
        .prepare('SELECT 1 FROM refunds WHERE return_request_id = ?')
        .get(returnRequestId);
      if (existingRefund) throw new ReturnRequestError('A refund already exists for this return.', 409);

      const requestedAmountRow = ecommerceDb
        .prepare(
          `SELECT COALESCE(SUM(requested_return_amount), 0) AS amount
           FROM return_request_items WHERE return_request_id = ?`
        )
        .get(returnRequestId) as { amount: number };
      const requestedAmount = cents(requestedAmountRow.amount);
      const alreadyRefundedRow = ecommerceDb
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
           WHERE transaction_reference = ? AND status IN ('PENDING', 'COMPLETED')`
        )
        .get(record.transaction_reference) as { amount: number };
      const remainingBalance = cents(record.original_amount) - cents(alreadyRefundedRow.amount);
      if (requestedAmount <= 0 || requestedAmount > remainingBalance) {
        throw new ReturnRequestError('Refund amount exceeds the remaining refundable balance.', 409);
      }

      ecommerceDb
        .prepare(
          `INSERT INTO refunds
           (refund_reference, return_request_id, transaction_reference, order_id, user_id,
            amount, currency, status, simulated_payment_mode, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', 'SIMULATED', ?)`
        )
        .run(
          refundReference,
          returnRequestId,
          record.transaction_reference,
          record.order_id,
          record.user_id,
          requestedAmount / 100,
          record.currency,
          now
        );
      ecommerceDb
        .prepare(`UPDATE return_requests SET status = 'REFUND_PENDING', updated_at = ? WHERE id = ?`)
        .run(now, returnRequestId);
      ecommerceDb
        .prepare(
          `INSERT INTO return_status_history
           (return_request_id, previous_status, new_status, changed_by_user_id, changed_at)
           VALUES (?, 'RETURN_RECEIVED', 'REFUND_PENDING', ?, ?)`
        )
        .run(returnRequestId, req.user!.id, now);
      ecommerceDb.exec('COMMIT');
    } catch (error) {
      if (ecommerceDb.isTransaction) ecommerceDb.exec('ROLLBACK');
      if (error instanceof ReturnRequestError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Failed to initiate simulated refund:', error);
      res.status(500).json({ error: 'Failed to initiate the simulated refund.' });
      return;
    }

    void notifyReturnEvent(returnRequestId, 'REFUND_INITIATED').catch((error: unknown) => {
      console.error('Refund initiation notification failed:', error);
    });
    res.status(201).json({ return_request: getReturnRecord(returnRequestId), simulated: true });
  }
);

returnsRefundsRouter.post(
  '/admin/returns/:returnRequestId/refund/complete',
  requireEcommerceAdmin,
  (req: AuthenticatedRequest, res) => {
    const returnRequestId = req.params.returnRequestId;
    const now = new Date().toISOString();
    try {
      ecommerceDb.exec('BEGIN IMMEDIATE');
      const record = ecommerceDb
        .prepare(
          `SELECT r.status AS return_status, f.status AS refund_status
           FROM return_requests r JOIN refunds f ON f.return_request_id = r.id
           WHERE r.id = ?`
        )
        .get(returnRequestId) as
        | { return_status: ReturnStatus; refund_status: RefundStatus }
        | undefined;
      if (!record) throw new ReturnRequestError('Pending refund not found.', 404);
      if (record.return_status !== 'REFUND_PENDING' || record.refund_status !== 'PENDING') {
        throw new ReturnRequestError('Only a pending simulated refund can be completed.', 409);
      }
      ecommerceDb
        .prepare(`UPDATE refunds SET status = 'COMPLETED', completed_at = ? WHERE return_request_id = ?`)
        .run(now, returnRequestId);
      ecommerceDb
        .prepare(`UPDATE return_requests SET status = 'REFUNDED', updated_at = ? WHERE id = ?`)
        .run(now, returnRequestId);
      ecommerceDb
        .prepare(
          `INSERT INTO return_status_history
           (return_request_id, previous_status, new_status, changed_by_user_id, changed_at)
           VALUES (?, 'REFUND_PENDING', 'REFUNDED', ?, ?)`
        )
        .run(returnRequestId, req.user!.id, now);
      ecommerceDb.exec('COMMIT');
    } catch (error) {
      if (ecommerceDb.isTransaction) ecommerceDb.exec('ROLLBACK');
      if (error instanceof ReturnRequestError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Failed to complete simulated refund:', error);
      res.status(500).json({ error: 'Failed to complete the simulated refund.' });
      return;
    }

    void notifyReturnEvent(returnRequestId, 'REFUND_COMPLETED').catch((error: unknown) => {
      console.error('Refund completion notification failed:', error);
    });
    res.json({ return_request: getReturnRecord(returnRequestId), simulated: true });
  }
);

returnsRefundsVerifyRouter.post(
  '/verify-return-refund',
  requireInterAppAuth,
  verifyOrderRateLimiter,
  (req, res) => {
    const {
      return_request_id,
      order_id,
      claimed_return_status,
      refund_claimed,
      refund_reference,
      claimed_refund_status,
      claimed_refund_amount,
      claimed_refund_currency,
      transaction_reference,
      requester_email,
      email_recipient,
      requester_role,
    } = req.body || {};
    if (
      typeof requester_email !== 'string' ||
      !requester_email.trim() ||
      typeof email_recipient !== 'string' ||
      !email_recipient.trim() ||
      requester_role !== 'customer' ||
      (typeof refund_claimed !== 'boolean') ||
      [return_request_id, order_id, claimed_return_status, refund_reference,
        claimed_refund_status, claimed_refund_currency, transaction_reference]
        .some((value) => value !== undefined && value !== null &&
          (typeof value !== 'string' || value.length > 100)) ||
      (claimed_refund_amount !== undefined && claimed_refund_amount !== null &&
        (typeof claimed_refund_amount !== 'number' || !Number.isFinite(claimed_refund_amount)))
    ) {
      res.status(400).json({ error: 'Valid return claims and authenticated customer identity are required.' });
      return;
    }

    const requesterEmail = requester_email.trim().toLowerCase();
    const recipientEmailMatches = email_recipient.trim().toLowerCase() === requesterEmail;
    const requester = ecommerceDb
      .prepare("SELECT id FROM users WHERE lower(email) = ? AND role = 'customer'")
      .get(requesterEmail) as { id: number } | undefined;
    const returnId = typeof return_request_id === 'string' ? return_request_id.trim() : '';
    const record = requester && returnId
      ? (ecommerceDb
          .prepare(
            `SELECT r.id, r.order_id, r.user_id, r.customer_email, r.status,
                    o.user_id AS order_user_id, o.customer_email AS order_customer_email,
                    f.refund_reference, f.return_request_id AS refund_return_id,
                    f.order_id AS refund_order_id, f.user_id AS refund_user_id,
                    f.amount AS refund_amount, f.currency AS refund_currency,
                    f.status AS refund_status, f.transaction_reference,
                    t.order_id AS transaction_order_id, t.user_id AS transaction_user_id,
                    t.status AS transaction_status, t.amount AS transaction_amount
             FROM return_requests r
             LEFT JOIN orders o ON o.id = r.order_id
             LEFT JOIN refunds f ON f.return_request_id = r.id
             LEFT JOIN payment_transactions t ON t.transaction_reference = f.transaction_reference
             WHERE upper(r.id) = upper(?)`
          )
          .get(returnId) as
          | {
              id: string;
              order_id: string;
              user_id: number;
              customer_email: string;
              status: ReturnStatus;
              order_user_id: number | null;
              order_customer_email: string | null;
              refund_reference: string | null;
              refund_return_id: string | null;
              refund_order_id: string | null;
              refund_user_id: number | null;
              refund_amount: number | null;
              refund_currency: string | null;
              refund_status: RefundStatus | null;
              transaction_reference: string | null;
              transaction_order_id: string | null;
              transaction_user_id: number | null;
              transaction_status: string | null;
              transaction_amount: number | null;
            }
          | undefined)
      : undefined;
    const customerOwnershipVerified = Boolean(
      requester &&
      record &&
      record.user_id === requester.id &&
      record.customer_email.toLowerCase() === requesterEmail &&
      record.order_user_id === requester.id &&
      record.order_customer_email?.toLowerCase() === requesterEmail
    );
    const visibleRecord = customerOwnershipVerified ? record : undefined;
    const returnRequestFound = Boolean(visibleRecord);
    const orderOwnershipVerified = Boolean(
      visibleRecord &&
      typeof order_id === 'string' &&
      visibleRecord.order_id.toUpperCase() === order_id.trim().toUpperCase()
    );
    const claimedReturnStatus = typeof claimed_return_status === 'string'
      ? claimed_return_status.trim().toUpperCase()
      : '';
    const returnStatusMatches = Boolean(visibleRecord && claimedReturnStatus && (
      visibleRecord.status === claimedReturnStatus ||
      ecommerceDb.prepare(
        'SELECT 1 FROM return_status_history WHERE return_request_id = ? AND new_status = ? LIMIT 1'
      ).get(visibleRecord.id, claimedReturnStatus)
    ));
    const refundRequired = refund_claimed === true;
    const refundReferenceVerified = !refundRequired || Boolean(
      visibleRecord?.refund_reference &&
      typeof refund_reference === 'string' &&
      visibleRecord.refund_reference.toUpperCase() === refund_reference.trim().toUpperCase() &&
      visibleRecord.refund_return_id === visibleRecord.id &&
      visibleRecord.refund_order_id === visibleRecord.order_id &&
      visibleRecord.refund_user_id === visibleRecord.user_id
    );
    const refundAmountMatches = !refundRequired || Boolean(
      visibleRecord?.refund_amount !== null &&
      visibleRecord?.refund_amount !== undefined &&
      typeof claimed_refund_amount === 'number' &&
      cents(visibleRecord.refund_amount) === cents(claimed_refund_amount)
    );
    const refundCurrencyMatches = !refundRequired || Boolean(
      visibleRecord?.refund_currency &&
      typeof claimed_refund_currency === 'string' &&
      visibleRecord.refund_currency.toUpperCase() === claimed_refund_currency.trim().toUpperCase()
    );
    const claimedRefundStatus = typeof claimed_refund_status === 'string'
      ? claimed_refund_status.trim().toUpperCase()
      : '';
    const refundStatusMatches = !refundRequired || Boolean(
      visibleRecord?.refund_status &&
      (visibleRecord.refund_status === claimedRefundStatus ||
        (claimedRefundStatus === 'PENDING' && visibleRecord.refund_status === 'COMPLETED'))
    );
    const originalTransactionVerified = !refundRequired || Boolean(
      visibleRecord?.transaction_reference &&
      typeof transaction_reference === 'string' &&
      visibleRecord.transaction_reference.toUpperCase() === transaction_reference.trim().toUpperCase() &&
      visibleRecord.transaction_order_id === visibleRecord.order_id &&
      visibleRecord.transaction_user_id === visibleRecord.user_id &&
      ['PAID', 'REFUNDED'].includes(visibleRecord.transaction_status || '')
    );
    let refundableBalanceValid = !refundRequired;
    if (
      refundRequired &&
      visibleRecord?.transaction_reference &&
      visibleRecord.transaction_amount !== null &&
      visibleRecord.refund_amount !== null
    ) {
      const refundedRow = ecommerceDb
        .prepare(
          `SELECT COALESCE(SUM(amount), 0) AS amount FROM refunds
           WHERE transaction_reference = ? AND status IN ('PENDING', 'COMPLETED')`
        )
        .get(visibleRecord.transaction_reference) as { amount: number };
      refundableBalanceValid =
        cents(refundedRow.amount) <= cents(visibleRecord.transaction_amount) &&
        cents(visibleRecord.refund_amount) <= cents(visibleRecord.transaction_amount);
    }
    const claimedIdentifiersMatch = Boolean(
      typeof order_id === 'string' &&
      typeof return_request_id === 'string' &&
      returnRequestFound &&
      visibleRecord?.id.toUpperCase() === returnId.toUpperCase() &&
      orderOwnershipVerified
    );
    const verified =
      claimedIdentifiersMatch &&
      customerOwnershipVerified &&
      recipientEmailMatches &&
      returnStatusMatches &&
      (!refundRequired ||
        (refundReferenceVerified &&
          refundAmountMatches &&
          refundCurrencyMatches &&
          refundStatusMatches &&
          originalTransactionVerified &&
          refundableBalanceValid));

    if (!returnRequestFound) {
      logEcommerceSecurityEvent({
        actorEmail: requesterEmail,
        eventType: 'VERIFY_RETURN_REFUND_MISS',
        severity: 'INFO',
        details: 'Inter-app return/refund lookup did not match the authenticated customer.',
        ipAddress: req.ip || '',
      });
    }
    res.json({
      api_available: true,
      verified,
      return_request_found: returnRequestFound,
      return_request_id_matches: claimedIdentifiersMatch,
      order_ownership_verified: orderOwnershipVerified,
      customer_ownership_verified: customerOwnershipVerified,
      recipient_email_matches: recipientEmailMatches,
      return_status: visibleRecord?.status ?? null,
      return_status_matches: returnStatusMatches,
      refund_required: refundRequired,
      refund_reference_found: Boolean(visibleRecord?.refund_reference),
      refund_reference_verified: refundReferenceVerified,
      refund_amount_matches: refundAmountMatches,
      refund_currency_matches: refundCurrencyMatches,
      refund_status: visibleRecord?.refund_status ?? null,
      refund_status_matches: refundStatusMatches,
      original_transaction_reference_verified: originalTransactionVerified,
      refundable_balance_valid: refundableBalanceValid,
      actual_refund_amount: visibleRecord?.refund_amount ?? null,
      actual_refund_currency: visibleRecord?.refund_currency ?? null,
      explanation: verified
        ? 'The return request, customer ownership, order, status, and any claimed simulated refund match stored records.'
        : 'One or more return, order ownership, refund, or customer claims could not be verified.',
    });
  }
);
