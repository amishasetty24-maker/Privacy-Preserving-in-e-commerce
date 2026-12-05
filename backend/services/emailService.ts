import nodemailer from 'nodemailer';
import { env } from '../config/env.ts';
import { ecommerceDb } from '../database/ecommerceDb.ts';
import { getFeedbackCategory, type FeedbackCategory } from '../../shared/feedbackCategories.ts';
import type { ReturnNotificationEvent, ReturnStatus } from '../../shared/returnsRefunds.ts';
import { buildOrderTrackingUrl } from './customerEmailLinks.ts';

export type OrderStatus =
  | 'ORDER_PLACED'
  | 'PAYMENT_CONFIRMED'
  | 'PROCESSING'
  | 'SHIPPED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface OrderEmailItem {
  product_name: string;
  unit_price: number;
  quantity: number;
}

export interface SendOrderEmailInput {
  orderId: string;
  userId: number;
  customerName: string;
  customerEmail: string;
  orderStatus: OrderStatus;
  totalAmount: number;
  items: OrderEmailItem[];
  shippingAddress: string;
  demoOnly?: boolean;
  transactionReference?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  currency?: string;
  paymentStatus?: string;
}

export interface SendFeedbackInvitationEmailInput {
  customerName: string;
  customerEmail: string;
  orderId: string | null;
  items: Array<{ product_name: string; quantity: number }>;
  category: FeedbackCategory;
  customQuestion: string | null;
  customMessage: string | null;
  feedbackUrl: string;
  expiresAt: string;
}

export interface SendReturnRefundNotificationEmailInput {
  customerEmail: string;
  orderId: string;
  returnRequestId: string;
  reason: string;
  status: ReturnStatus;
  eventType: ReturnNotificationEvent;
  refundReference: string | null;
  refundAmount: number | null;
  refundCurrency: string | null;
  refundStatus: string | null;
  transactionReference: string | null;
  rejectionReason: string | null;
}

export interface SmtpStatusSummary {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  from: string;
  user_configured: boolean;
  pass_configured: boolean;
  missing_vars: string[];
}

export interface SmtpTestResult {
  success: boolean;
  connection_verified: boolean;
  accepted: boolean;
  recipient: string;
  message_id: string | null;
  smtp_response: string | null;
  error: string | null;
}

const STATUS_DESCRIPTIONS: Record<
  OrderStatus,
  { subjectTag: string; headline: string; summary: string }
> = {
  ORDER_PLACED: {
    subjectTag: 'Order Placed',
    headline: 'We have received your order.',
    summary: 'Your order has been placed and is awaiting payment confirmation.',
  },
  PAYMENT_CONFIRMED: {
    subjectTag: 'Payment Confirmed',
    headline: 'Your payment has been confirmed.',
    summary: 'Thank you for your payment. Our studio team is preparing your items for dispatch.',
  },
  PROCESSING: {
    subjectTag: 'Order Processing',
    headline: 'Your order is being prepared.',
    summary: 'Our studio team is processing your order before dispatch.',
  },
  SHIPPED: {
    subjectTag: 'Order Shipped',
    headline: 'Your order has shipped.',
    summary: 'Your package has left our fulfillment studio and is in transit with our carrier.',
  },
  OUT_FOR_DELIVERY: {
    subjectTag: 'Out for Delivery',
    headline: 'Your order is out for delivery today.',
    summary: 'A local courier is en route to your shipping address.',
  },
  DELIVERED: {
    subjectTag: 'Order Delivered',
    headline: 'Your order has been delivered.',
    summary: 'Your shipment has been marked delivered at the destination address.',
  },
  CANCELLED: {
    subjectTag: 'Order Cancelled',
    headline: 'Your order has been cancelled.',
    summary: 'This order was cancelled as requested or by store operations.',
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSmtpError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err || 'SMTP operation failed');
  if (env.smtpPass) {
    msg = msg.split(env.smtpPass).join('[REDACTED]');
  }
  if (env.smtpUser) {
    msg = msg.split(env.smtpUser).join('[SMTP_USER]');
  }
  if (msg.includes('535-5.7.8') || msg.includes('535 5.7.8') || msg.includes('BadCredentials')) {
    return `${msg} — Verify SMTP_USER and use a valid 16-character Gmail App Password in SMTP_PASS (regular Gmail passwords are rejected by Google SMTP).`;
  }
  return msg;
}
function createRealSmtpTransporter() {
  return nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    auth: {
      user: env.smtpUser,
      pass: env.smtpPass,
    },
    connectionTimeout: 30000,
    greetingTimeout: 20000,
    socketTimeout: 30000,
  });
}

export function getSmtpStatusSummary(): SmtpStatusSummary {
  return {
    configured: env.smtpConfigured,
    host: env.smtpHost ? env.smtpHost : '(not set)',
    port: env.smtpPort,
    secure: env.smtpSecure,
    from: env.smtpFrom,
    user_configured: Boolean(env.smtpUser),
    pass_configured: Boolean(env.smtpPass),
    missing_vars: env.missingSmtpVars,
  };
}

export async function verifyAndSendSmtpTestEmail(
  recipientEmail: string,
  requestedByApp: 'Kanso Goods' | 'AegisMail',
  adminEmail: string
): Promise<SmtpTestResult> {
  if (!env.smtpConfigured) {
    return {
      success: false,
      connection_verified: false,
      accepted: false,
      recipient: recipientEmail,
      message_id: null,
      smtp_response: null,
      error: `SMTP is not fully configured. Missing required secrets: ${env.missingSmtpVars.join(', ')}.`,
    };
  }

  const transporter = createRealSmtpTransporter();

  // Step 1: Verify SMTP connection & authentication before sending
  try {
    await transporter.verify();
  } catch (err) {
    return {
      success: false,
      connection_verified: false,
      accepted: false,
      recipient: recipientEmail,
      message_id: null,
      smtp_response: null,
      error: `SMTP connection/authentication verification failed: ${sanitizeSmtpError(err)}`,
    };
  }

  // Step 2: Send real test email and inspect SMTP server acceptance
  const timestamp = new Date().toISOString();
  const subject = `[${requestedByApp}] SMTP Delivery Verification Test`;
  const text = [
    `SMTP Delivery Verification Test`,
    ``,
    `Application: ${requestedByApp}`,
    `Triggered By Admin: ${adminEmail}`,
    `Timestamp (UTC): ${timestamp}`,
    `SMTP Host: ${env.smtpHost}:${env.smtpPort} (secure=${String(env.smtpSecure)})`,
    ``,
    `If you received this message, Nodemailer successfully connected, authenticated, and delivered mail via your configured SMTP server.`,
  ].join('\n');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#18181b;line-height:1.5;">
      <h2 style="margin-bottom:6px;">SMTP Delivery Verification Test</h2>
      <p>Your <strong>${escapeHtml(requestedByApp)}</strong> backend verified the SMTP connection and dispatched this test email.</p>
      <div style="background:#f4f4f5;padding:12px 16px;border-radius:6px;margin:16px 0;font-size:13px;">
        <p style="margin:4px 0;"><strong>Triggered By:</strong> ${escapeHtml(adminEmail)}</p>
        <p style="margin:4px 0;"><strong>Timestamp (UTC):</strong> ${escapeHtml(timestamp)}</p>
        <p style="margin:4px 0;"><strong>SMTP Endpoint:</strong> ${escapeHtml(env.smtpHost)}:${env.smtpPort} (secure=${String(env.smtpSecure)})</p>
      </div>
    </div>
  `.trim();

  try {
    const info = await transporter.sendMail({
      from: env.smtpFrom,
      to: recipientEmail,
      subject,
      text,
      html,
    });

    const acceptedList = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejectedList = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
    const serverAccepted = acceptedList.length > 0 && rejectedList.length === 0;

    if (!serverAccepted) {
      return {
        success: false,
        connection_verified: true,
        accepted: false,
        recipient: recipientEmail,
        message_id: info.messageId || null,
        smtp_response: info.response || null,
        error: `SMTP server rejected recipient(s): ${rejectedList.join(', ') || 'not accepted'}.`,
      };
    }

    return {
      success: true,
      connection_verified: true,
      accepted: true,
      recipient: recipientEmail,
      message_id: info.messageId || null,
      smtp_response: info.response || 'Accepted by SMTP server',
      error: null,
    };
  } catch (err) {
    return {
      success: false,
      connection_verified: true,
      accepted: false,
      recipient: recipientEmail,
      message_id: null,
      smtp_response: null,
      error: `SMTP send failed after connection verification: ${sanitizeSmtpError(err)}`,
    };
  }
}

export async function sendOrderNotificationEmail(input: SendOrderEmailInput): Promise<{
  loggedId: number;
  deliveryMode: 'smtp' | 'smtp_not_configured';
  delivered: boolean;
  messageId: string | null;
  errorMessage: string;
}> {
  const meta = STATUS_DESCRIPTIONS[input.orderStatus];
  const trackingUrl = buildOrderTrackingUrl(input.orderId);
  const demoLabel = input.demoOnly ? '[DEMO SIMULATION] ' : '';
  const subject = `${demoLabel}[Kanso Goods] ${meta.subjectTag} — Order ${input.orderId}`;
  const headline = input.demoOnly
    ? `Demo status update: ${input.orderStatus} (simulation only).`
    : meta.headline;
  const summary = input.demoOnly
    ? 'This is a demonstration of the order tracking workflow. No package has been shipped or delivered.'
    : meta.summary;

  const itemLinesText = input.items
    .map(
      (item) =>
        `- ${item.product_name} × ${item.quantity} ($${(item.unit_price * item.quantity).toFixed(2)})`
    )
    .join('\n');
  const paymentDetails =
    input.orderStatus === 'PAYMENT_CONFIRMED' &&
    input.transactionReference &&
    input.invoiceNumber &&
    input.invoiceDate
      ? {
          transactionReference: input.transactionReference,
          invoiceNumber: input.invoiceNumber,
          invoiceDate: input.invoiceDate,
          paymentStatus: input.paymentStatus || 'PAID',
          currency: input.currency || 'USD',
          amount: input.totalAmount,
        }
      : null;
  const paymentDetailsText = paymentDetails
    ? [
        `Transaction Reference: ${paymentDetails.transactionReference}`,
        `Invoice Number: ${paymentDetails.invoiceNumber}`,
        `Payment Status: ${paymentDetails.paymentStatus}`,
        'Payment Mode: SIMULATED (prototype only; no bank or payment gateway was used)',
        `Amount: ${paymentDetails.currency} ${paymentDetails.amount.toFixed(2)}`,
        `Invoice Date: ${paymentDetails.invoiceDate}`,
      ]
    : [];

  const bodyText = [
    `Hello ${input.customerName},`,
    ``,
    `${headline}`,
    `${summary}`,
    ``,
    `Website: Kanso Goods`,
    `Order ID: ${input.orderId}`,
    `Current Order Status: ${input.orderStatus}`,
    `Shipping Address: ${input.shippingAddress}`,
    ``,
    ...paymentDetailsText,
    ...(paymentDetails ? [''] : []),
    `Order Details:`,
    itemLinesText,
    `Total Amount: $${input.totalAmount.toFixed(2)}`,
    ``,
    `Track your order status anytime at:`,
    `${trackingUrl}`,
    ``,
    `If you did not expect this email, you can verify its authenticity using AegisMail.`,
    ``,
    `— Kanso Goods Order Operations`,
  ].join('\n');

  const itemRowsHtml = input.items
    .map(
      (item) =>
        `<tr><td style="padding:6px 0;border-bottom:1px solid #e5e5e5;">${escapeHtml(item.product_name)} × ${item.quantity}</td><td style="padding:6px 0;border-bottom:1px solid #e5e5e5;text-align:right;">$${(item.unit_price * item.quantity).toFixed(2)}</td></tr>`
    )
    .join('');
  const paymentDetailsHtml = paymentDetails
    ? `<div style="background:#eff6ff;padding:14px 16px;border-radius:6px;margin:16px 0;">
          <p style="margin:4px 0;"><strong>Transaction Reference:</strong> ${escapeHtml(paymentDetails.transactionReference)}</p>
          <p style="margin:4px 0;"><strong>Invoice Number:</strong> ${escapeHtml(paymentDetails.invoiceNumber)}</p>
          <p style="margin:4px 0;"><strong>Payment Status:</strong> ${escapeHtml(paymentDetails.paymentStatus)}</p>
          <p style="margin:4px 0;"><strong>Payment Mode:</strong> SIMULATED (prototype only; no bank or payment gateway was used)</p>
          <p style="margin:4px 0;"><strong>Amount:</strong> ${escapeHtml(paymentDetails.currency)} ${paymentDetails.amount.toFixed(2)}</p>
          <p style="margin:4px 0;"><strong>Invoice Date:</strong> ${escapeHtml(paymentDetails.invoiceDate)}</p>
        </div>`
    : '';

  const bodyHtml = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#18181b;line-height:1.5;">
      <h2 style="margin-bottom:4px;">Kanso Goods</h2>
      <p style="color:#52525b;margin-top:0;">${escapeHtml(headline)}</p>
      <p>Hello ${escapeHtml(input.customerName)},</p>
      <p>${escapeHtml(summary)}</p>
      <div style="background:#f4f4f5;padding:14px 16px;border-radius:6px;margin:16px 0;">
        <p style="margin:4px 0;"><strong>Order ID:</strong> ${escapeHtml(input.orderId)}</p>
        <p style="margin:4px 0;"><strong>Current Order Status:</strong> ${escapeHtml(input.orderStatus)}</p>
        <p style="margin:4px 0;"><strong>Shipping Address:</strong> ${escapeHtml(input.shippingAddress)}</p>
      </div>
      ${paymentDetailsHtml}
      <table style="width:100%;border-collapse:collapse;margin:12px 0;">
        ${itemRowsHtml}
        <tr>
          <td style="padding:10px 0;font-weight:bold;">Total</td>
          <td style="padding:10px 0;font-weight:bold;text-align:right;">$${input.totalAmount.toFixed(2)}</td>
        </tr>
      </table>
      <p style="margin:20px 0;">
        <a href="${escapeHtml(trackingUrl)}" style="background:#18181b;color:#ffffff;padding:10px 18px;text-decoration:none;border-radius:4px;display:inline-block;">
          Track Order ${escapeHtml(input.orderId)}
        </a>
      </p>
      <p style="font-size:12px;color:#71717a;">Direct tracking link: ${escapeHtml(trackingUrl)}</p>
    </div>
  `.trim();

  let deliveryMode: 'smtp' | 'smtp_not_configured' = 'smtp_not_configured';
  let status = 'NOT_DELIVERED_SMTP_UNCONFIGURED';
  let errorMessage = '';
  let delivered = false;
  let messageId: string | null = null;

  if (env.smtpConfigured) {
    deliveryMode = 'smtp';
    const transporter = createRealSmtpTransporter();
    try {
      const info = await transporter.sendMail({
        from: env.smtpFrom,
        to: input.customerEmail,
        subject,
        text: bodyText,
        html: bodyHtml,
      });

      const acceptedList = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
      const rejectedList = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
      messageId = info.messageId || null;

      if (acceptedList.length > 0 && rejectedList.length === 0) {
        status = 'SENT_VIA_SMTP';
        delivered = true;
      } else {
        status = 'SMTP_REJECTED';
        errorMessage = `SMTP server did not accept recipient (${rejectedList.join(', ') || 'rejected'}).`;
      }
    } catch (err) {
      status = 'SMTP_ERROR';
      errorMessage = sanitizeSmtpError(err);
      console.warn('Nodemailer SMTP delivery did not succeed:', errorMessage);
    }
  } else {
    errorMessage = `SMTP credentials are incomplete (${env.missingSmtpVars.join(', ')}). Order email was recorded in history but NOT delivered externally.`;
  }

  const res = ecommerceDb
    .prepare(
      `INSERT INTO email_logs (order_id, user_id, recipient_email, sender_email, subject, body_text, body_html, order_status, delivery_mode, status, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.orderId,
      input.userId,
      input.customerEmail,
      env.smtpFrom,
      subject,
      bodyText,
      bodyHtml,
      input.orderStatus,
      deliveryMode,
      status,
      errorMessage,
      new Date().toISOString()
    );

  return {
    loggedId: Number(res.lastInsertRowid),
    deliveryMode,
    delivered,
    messageId,
    errorMessage,
  };
}

export async function sendFeedbackInvitationEmail(
  input: SendFeedbackInvitationEmailInput
): Promise<{ delivered: boolean; messageId: string | null; errorMessage: string }> {
  if (!env.smtpConfigured) {
    return {
      delivered: false,
      messageId: null,
      errorMessage: `SMTP credentials are incomplete (${env.missingSmtpVars.join(', ')}).`,
    };
  }

  const category = getFeedbackCategory(input.category);
  if (!category) {
    return {
      delivered: false,
      messageId: null,
      errorMessage: 'The feedback category is invalid.',
    };
  }
  const productLines = input.items.map((item) => `${item.product_name} × ${item.quantity}`);
  const expiry = new Date(input.expiresAt).toUTCString();
  const subject = `[Kanso Goods] Feedback request: ${category.label}`;
  const text = [
    `Hello ${input.customerName},`,
    '',
    `We would appreciate your feedback about your ${category.label.toLowerCase()}.`,
    '',
    `Feedback category: ${input.category}`,
    ...(input.orderId ? [`Order reference: ${input.orderId}`] : []),
    ...(productLines.length ? ['Items:', ...productLines] : []),
    ...(input.customQuestion ? ['', `Our question: ${input.customQuestion}`] : []),
    ...(input.customMessage ? ['', input.customMessage] : []),
    '',
    `Share feedback securely on Kanso Goods: ${input.feedbackUrl}`,
    `This invitation expires on ${expiry}.`,
    '',
    'Kanso Goods will never ask for your password or payment credentials by email.',
  ].join('\n');
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#18181b;line-height:1.5;">
      <h2>Kanso Goods</h2>
      <p>Hello ${escapeHtml(input.customerName)},</p>
      <p>We would appreciate your feedback about your ${escapeHtml(category.label.toLowerCase())}.</p>
      <p><strong>Feedback category:</strong> ${escapeHtml(input.category)}</p>
      ${input.orderId ? `<p><strong>Order reference:</strong> ${escapeHtml(input.orderId)}</p>` : ''}
      ${
        productLines.length
          ? `<p><strong>Items:</strong><br/>${productLines.map(escapeHtml).join('<br/>')}</p>`
          : ''
      }
      ${input.customQuestion ? `<p><strong>${escapeHtml(input.customQuestion)}</strong></p>` : ''}
      ${input.customMessage ? `<p>${escapeHtml(input.customMessage)}</p>` : ''}
      <p><a href="${escapeHtml(input.feedbackUrl)}">Share feedback on Kanso Goods</a></p>
      <p>This invitation expires on ${escapeHtml(expiry)}.</p>
      <p style="font-size:12px;color:#71717a;">Kanso Goods will never ask for your password or payment credentials by email.</p>
    </div>
  `.trim();

  try {
    const info = await createRealSmtpTransporter().sendMail({
      from: env.smtpFrom,
      to: input.customerEmail,
      subject,
      text,
      html,
    });
    const accepted = Array.isArray(info.accepted) ? info.accepted.length > 0 : false;
    const rejected = Array.isArray(info.rejected) ? info.rejected.length > 0 : false;
    if (!accepted || rejected) {
      return {
        delivered: false,
        messageId: info.messageId || null,
        errorMessage: `SMTP server did not accept the feedback invitation (${(info.rejected || []).map(String).join(', ') || 'recipient rejected'}).`,
      };
    }
    return { delivered: true, messageId: info.messageId || null, errorMessage: '' };
  } catch (error) {
    return {
      delivered: false,
      messageId: null,
      errorMessage: sanitizeSmtpError(error),
    };
  }
}

export async function sendReturnRefundNotificationEmail(
  input: SendReturnRefundNotificationEmailInput
): Promise<{ delivered: boolean; messageId: string | null; errorMessage: string }> {
  const eventDescriptions: Record<ReturnNotificationEvent, string> = {
    REQUEST_RECEIVED: 'Return request received',
    APPROVED: 'Return request approved',
    REJECTED: 'Return request rejected',
    RETURN_RECEIVED: 'Returned items received',
    REFUND_INITIATED: 'Simulated refund initiated',
    REFUND_COMPLETED: 'Simulated refund completed',
  };
  const title = eventDescriptions[input.eventType];
  const trackingUrl = buildOrderTrackingUrl(input.orderId);
  const refundDetails = input.refundReference
    ? [
        `Refund Reference: ${input.refundReference}`,
        `Refund Amount: ${input.refundCurrency || 'USD'} ${(input.refundAmount || 0).toFixed(2)}`,
        `Refund Status: ${input.refundStatus || 'PENDING'}`,
        `Original Transaction Reference: ${input.transactionReference || 'Unavailable'}`,
        'Refund Mode: SIMULATED (prototype only; no bank or payment gateway was used)',
      ]
    : [];
  const text = [
    'Hello,',
    '',
    title,
    `Order ID: ${input.orderId}`,
    `Return Request ID: ${input.returnRequestId}`,
    `Return Reason: ${input.reason}`,
    `Return Status: ${input.status}`,
    '',
    `View order and return status: ${trackingUrl}`,
    ...(input.rejectionReason ? [`Rejection Reason: ${input.rejectionReason}`] : []),
    ...refundDetails,
    '',
    'Kanso Goods will never ask for your password or payment credentials by email.',
  ].join('\n');
  const refundHtml = input.refundReference
    ? `<p><strong>Refund Reference:</strong> ${escapeHtml(input.refundReference)}</p>
       <p><strong>Refund Amount:</strong> ${escapeHtml(input.refundCurrency || 'USD')} ${Number(input.refundAmount || 0).toFixed(2)}</p>
       <p><strong>Refund Status:</strong> ${escapeHtml(input.refundStatus || 'PENDING')}</p>
       <p><strong>Original Transaction Reference:</strong> ${escapeHtml(input.transactionReference || 'Unavailable')}</p>
       <p><strong>Refund Mode:</strong> SIMULATED (prototype only; no bank or payment gateway was used)</p>`
    : '';
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#18181b;line-height:1.5;">
    <h2>Kanso Goods</h2><p>${escapeHtml(title)}</p>
    <p><strong>Order ID:</strong> ${escapeHtml(input.orderId)}</p>
    <p><strong>Return Request ID:</strong> ${escapeHtml(input.returnRequestId)}</p>
    <p><strong>Return Reason:</strong> ${escapeHtml(input.reason)}</p>
    <p><strong>Return Status:</strong> ${escapeHtml(input.status)}</p>
    ${input.rejectionReason ? `<p><strong>Rejection Reason:</strong> ${escapeHtml(input.rejectionReason)}</p>` : ''}
    ${refundHtml}
    <p><a href="${escapeHtml(trackingUrl)}">View order and return status</a></p>
    <p style="font-size:12px;color:#71717a;">Kanso Goods will never ask for your password or payment credentials by email.</p>
  </div>`;

  if (!env.smtpConfigured) {
    return {
      delivered: false,
      messageId: null,
      errorMessage: `SMTP credentials are incomplete (${env.missingSmtpVars.join(', ')}). Return notification was not delivered.`,
    };
  }
  try {
    const info = await createRealSmtpTransporter().sendMail({
      from: env.smtpFrom,
      to: input.customerEmail,
      subject: `[Kanso Goods] ${title} · ${input.orderId}`,
      text,
      html,
    });
    const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];
    const rejected = Array.isArray(info.rejected) ? info.rejected.map(String) : [];
    if (accepted.length === 0 || rejected.length > 0) {
      return {
        delivered: false,
        messageId: info.messageId || null,
        errorMessage: `SMTP server did not accept recipient (${rejected.join(', ') || 'rejected'}).`,
      };
    }
    return { delivered: true, messageId: info.messageId || null, errorMessage: '' };
  } catch (error) {
    const errorMessage = sanitizeSmtpError(error);
    console.warn('Nodemailer return/refund notification did not succeed:', errorMessage);
    return { delivered: false, messageId: null, errorMessage };
  }
}
