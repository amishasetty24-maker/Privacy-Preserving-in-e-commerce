import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import express from 'express';
import { env } from '../config/env.ts';
import { ecommerceDb } from '../database/ecommerceDb.ts';
import {
  requireEcommerceAdmin,
  requireEcommerceAuth,
  requireInterAppAuth,
  signEcommerceToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import {
  authRateLimiter,
  orderRateLimiter,
  smtpTestRateLimiter,
  verifyOrderRateLimiter,
} from '../middleware/rateLimit.ts';
import { logEcommerceSecurityEvent } from '../middleware/securityLogger.ts';
import { evaluateOrderClaims } from '../services/orderVerification.ts';
import {
  getSmtpStatusSummary,
  sendOrderNotificationEmail,
  verifyAndSendSmtpTestEmail,
  type OrderStatus,
} from '../services/emailService.ts';
import {
  enqueueAutomaticTestOrderProgression,
  resumeAutomaticTestOrderProgressions as resumeTestProgressions,
} from '../services/testOrderProgressionService.ts';
import { isDemoTestOrder } from '../services/orderEligibility.ts';
import {
  listDemoOrderTracking,
  startDemoOrderTracking,
  stopDemoOrderTracking,
  type DemoOrderStatus,
} from '../services/demoOrderTrackingService.ts';
import { verifyFirebaseIdToken } from '../services/firebaseAuthService.ts';
import { createOrSendFeedbackInvitation } from '../services/feedbackInvitationService.ts';
import { evaluateFeedbackInvitation } from '../services/feedbackVerification.ts';
import {
  FEEDBACK_CATEGORIES,
  isFeedbackCategory,
  type FeedbackCategory,
} from '../../shared/feedbackCategories.ts';
import { returnsRefundsRouter, returnsRefundsVerifyRouter } from './returnsRefundsRoutes.ts';

export const ecommerceRouter = express.Router();
export const interAppVerifyRouter = express.Router();

const VALID_ORDER_STATUSES: OrderStatus[] = [
  'ORDER_PLACED',
  'PAYMENT_CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
];

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  actor: { id: number; email: string; ipAddress?: string } | null,
  demoOnly = false,
  expectedStatus?: OrderStatus
) {
  const order = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | {
        id: string;
        user_id: number;
        customer_name: string;
        customer_email: string;
        payment_method: string;
        shipping_address: string;
        total_amount: number;
        status: OrderStatus;
        payment_status: string;
      }
    | undefined;

  if (!order) throw new Error('Order not found.');
  if (
    demoOnly &&
    (!isDemoTestOrder({
      id: order.id,
      customer_email: order.customer_email,
      payment_method: order.payment_method,
    }) ||
      order.payment_status !== 'PAID')
  ) {
    return null;
  }

  const now = new Date().toISOString();
  const nextPaymentStatus =
    status === 'CANCELLED' && order.payment_status === 'PAID'
      ? 'REFUNDED'
      : status === 'PAYMENT_CONFIRMED'
      ? 'PAID'
      : order.payment_status;

  const updatedRows = expectedStatus
    ? ecommerceDb
        .prepare(
          'UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ? AND status = ?'
        )
        .run(status, nextPaymentStatus, now, orderId, expectedStatus)
    : ecommerceDb
        .prepare('UPDATE orders SET status = ?, payment_status = ?, updated_at = ? WHERE id = ?')
        .run(status, nextPaymentStatus, now, orderId);
  if (demoOnly) {
    console.info(
      `[TEST order progression][${orderId}] Database update ${Number(updatedRows.changes) === 1 ? 'succeeded' : 'did not apply'}: ${order.status} -> ${status}; expected=${expectedStatus || 'any'}; rows=${updatedRows.changes}.`
    );
  }
  if (Number(updatedRows.changes) !== 1) return null;

  ecommerceDb
    .prepare(
      'INSERT INTO order_status_history (order_id, status, payment_status, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(orderId, status, nextPaymentStatus, now);

  const items = ecommerceDb
    .prepare('SELECT product_name, unit_price, quantity FROM order_items WHERE order_id = ?')
    .all(orderId) as Array<{ product_name: string; unit_price: number; quantity: number }>;

  if (demoOnly) {
    console.info(`[TEST order progression][${orderId}] Notification attempted for ${status}.`);
  }
  const emailResult = await sendOrderNotificationEmail({
    orderId,
    userId: order.user_id,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    orderStatus: status,
    totalAmount: order.total_amount,
    items,
    shippingAddress: order.shipping_address,
    demoOnly,
  });
  if (demoOnly) {
    console.info(
      `[TEST order progression][${orderId}] Notification result for ${status}: delivered=${emailResult.delivered}; mode=${emailResult.deliveryMode}; logId=${emailResult.loggedId}.`
    );
  }

  logEcommerceSecurityEvent({
    actorUserId: actor?.id,
    actorEmail: actor?.email || 'automatic-test-order-progression',
    eventType: 'ORDER_STATUS_UPDATED',
    severity: 'INFO',
    details: `${demoOnly ? '[DEMO ONLY] ' : ''}${actor ? 'Admin' : 'Automatic test-order progression'} updated order ${orderId} from ${order.status} to ${status}.`,
    ipAddress: actor?.ipAddress || '',
  });

  const updated = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  return { order: { ...updated, items }, email_notification: emailResult };
}

async function updateAutomaticTestOrderStatus(
  orderId: string,
  nextStatus: OrderStatus,
  expectedStatus: OrderStatus
): Promise<boolean> {
  const result = await updateOrderStatus(orderId, nextStatus, null, true, expectedStatus);
  return result !== null;
}

export function resumeAutomaticTestOrderProgressions(): void {
  resumeTestProgressions(updateAutomaticTestOrderStatus);
}

// =========================================================================
// CUSTOMER AUTHENTICATION (never allows admin self-registration)
// =========================================================================
ecommerceRouter.post('/auth/register', authRateLimiter, (req, res) => {
  const { name, email, password, address, phone } = req.body || {};

  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }
  if (!email || typeof email !== 'string' || !isValidEmail(email.trim())) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }
  if (!password || typeof password !== 'string' || password.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const existing = ecommerceDb
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(normalizedEmail);

  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const now = new Date().toISOString();

  // Strictly enforce role = 'customer' regardless of request body
  const insert = ecommerceDb
    .prepare(
      `INSERT INTO users (name, email, password_hash, role, address, phone, created_at)
       VALUES (?, ?, ?, 'customer', ?, ?, ?)`
    )
    .run(
      name.trim(),
      normalizedEmail,
      passwordHash,
      typeof address === 'string' ? address.trim() : '',
      typeof phone === 'string' ? phone.trim() : '',
      now
    );

  const userId = Number(insert.lastInsertRowid);
  const user = {
    id: userId,
    name: name.trim(),
    email: normalizedEmail,
    role: 'customer' as const,
  };

  logEcommerceSecurityEvent({
    actorUserId: userId,
    actorEmail: normalizedEmail,
    eventType: 'CUSTOMER_REGISTERED',
    severity: 'INFO',
    details: 'New e-commerce customer account created.',
    ipAddress: req.ip || '',
  });

  const token = signEcommerceToken(user);
  res.status(201).json({ token, user });
});

ecommerceRouter.post('/auth/login', authRateLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const row = ecommerceDb
    .prepare(
      'SELECT id, name, email, password_hash, role, address, phone, firebase_uid, photo_url, auth_provider FROM users WHERE email = ?'
    )
    .get(normalizedEmail) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        address: string;
        phone: string;
        firebase_uid: string | null;
        photo_url: string;
        auth_provider: string;
      }
    | undefined;

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    logEcommerceSecurityEvent({
      actorEmail: normalizedEmail,
      eventType: 'LOGIN_FAILED',
      severity: 'WARN',
      details: 'Invalid customer login credentials.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (row.role !== 'customer') {
    res.status(403).json({
      error: 'Administrator accounts must sign in through the separate Admin Login portal.',
    });
    return;
  }

  logEcommerceSecurityEvent({
    actorUserId: row.id,
    actorEmail: row.email,
    eventType: 'CUSTOMER_LOGIN',
    severity: 'INFO',
    details: 'Customer logged into Kanso Goods.',
    ipAddress: req.ip || '',
  });

  const token = signEcommerceToken({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  });

  res.json({
    token,
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      address: row.address,
      phone: row.phone,
      firebase_uid: row.firebase_uid,
      photo_url: row.photo_url || '',
      auth_provider: row.auth_provider || 'password',
    },
  });
});

// Google Sign-In via Firebase ID Token (Kanso Goods customer accounts only, never grants admin)
ecommerceRouter.post('/auth/google', authRateLimiter, async (req, res) => {
  const { idToken } = req.body || {};
  if (!idToken || typeof idToken !== 'string') {
    res.status(400).json({ error: 'Firebase ID token is required for Google Sign-In.' });
    return;
  }

  let verified;
  try {
    verified = await verifyFirebaseIdToken(idToken);
  } catch (err) {
    logEcommerceSecurityEvent({
      eventType: 'GOOGLE_LOGIN_FAILED',
      severity: 'WARN',
      details: err instanceof Error ? err.message : 'Invalid Firebase Google token.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Unable to verify Google authentication token.',
    });
    return;
  }

  // Strictly block admin emails or admin accounts from signing in via Google
  if (verified.email === env.ecommerceAdminEmail) {
    logEcommerceSecurityEvent({
      actorEmail: verified.email,
      eventType: 'GOOGLE_ADMIN_LOGIN_BLOCKED',
      severity: 'HIGH',
      details: 'Blocked Google Sign-In attempt for provisioned Store Admin email.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({
      error:
        'Administrator accounts cannot sign in with Google. Please use the separate Store Admin portal.',
    });
    return;
  }

  const byEmail = ecommerceDb
    .prepare(
      'SELECT id, name, email, password_hash, role, address, phone, firebase_uid, photo_url, auth_provider FROM users WHERE email = ?'
    )
    .get(verified.email) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: 'customer' | 'admin';
        address: string;
        phone: string;
        firebase_uid: string | null;
        photo_url: string;
        auth_provider: string;
      }
    | undefined;

  const byUid = ecommerceDb
    .prepare(
      'SELECT id, name, email, password_hash, role, address, phone, firebase_uid, photo_url, auth_provider FROM users WHERE firebase_uid = ?'
    )
    .get(verified.uid) as typeof byEmail;

  const existing = byEmail || byUid;

  if (existing && existing.role !== 'customer') {
    logEcommerceSecurityEvent({
      actorUserId: existing.id,
      actorEmail: existing.email,
      eventType: 'GOOGLE_ADMIN_LOGIN_BLOCKED',
      severity: 'HIGH',
      details: 'Blocked Google Sign-In attempt on an administrator account.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({
      error:
        'Administrator accounts cannot sign in with Google. Please use the separate Store Admin portal.',
    });
    return;
  }

  if (byEmail && byUid && byEmail.id !== byUid.id) {
    res.status(409).json({
      error: 'Google account conflict detected with an existing Kanso Goods account.',
    });
    return;
  }

  let userRow: {
    id: number;
    name: string;
    email: string;
    role: 'customer';
    address: string;
    phone: string;
    firebase_uid: string | null;
    photo_url: string;
    auth_provider: string;
  };

  if (existing) {
    const nextProvider = existing.password_hash.startsWith('$2') ? 'password,google' : 'google';
    const nextName = existing.name.trim() || verified.name;
    const nextPhoto = verified.photoUrl || existing.photo_url || '';

    ecommerceDb
      .prepare(
        'UPDATE users SET firebase_uid = ?, photo_url = ?, auth_provider = ?, name = ? WHERE id = ?'
      )
      .run(verified.uid, nextPhoto, nextProvider, nextName, existing.id);

    userRow = {
      id: existing.id,
      name: nextName,
      email: existing.email,
      role: 'customer',
      address: existing.address || '',
      phone: existing.phone || '',
      firebase_uid: verified.uid,
      photo_url: nextPhoto,
      auth_provider: nextProvider,
    };

    logEcommerceSecurityEvent({
      actorUserId: existing.id,
      actorEmail: existing.email,
      eventType: 'CUSTOMER_GOOGLE_LOGIN',
      severity: 'INFO',
      details: 'Existing customer signed into Kanso Goods with Google.',
      ipAddress: req.ip || '',
    });
  } else {
    const now = new Date().toISOString();
    const insert = ecommerceDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, address, phone, firebase_uid, photo_url, auth_provider, created_at)
         VALUES (?, ?, '!GOOGLE_AUTH_ONLY', 'customer', '', '', ?, ?, 'google', ?)`
      )
      .run(verified.name, verified.email, verified.uid, verified.photoUrl, now);

    const newId = Number(insert.lastInsertRowid);
    userRow = {
      id: newId,
      name: verified.name,
      email: verified.email,
      role: 'customer',
      address: '',
      phone: '',
      firebase_uid: verified.uid,
      photo_url: verified.photoUrl,
      auth_provider: 'google',
    };

    logEcommerceSecurityEvent({
      actorUserId: newId,
      actorEmail: verified.email,
      eventType: 'CUSTOMER_GOOGLE_REGISTERED',
      severity: 'INFO',
      details: 'New Kanso Goods customer account created via Google Sign-In.',
      ipAddress: req.ip || '',
    });
  }

  const token = signEcommerceToken({
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: 'customer',
  });

  res.json({ token, user: userRow });
});

// Admin configuration status (returns non-sensitive status only)
ecommerceRouter.get('/admin/config-status', (_req, res) => {
  const row = ecommerceDb
    .prepare('SELECT id, role, password_hash FROM users WHERE email = ?')
    .get(env.ecommerceAdminEmail) as
    | { id: number; role: string; password_hash: string }
    | undefined;
  const dbHashValid = Boolean(row && row.password_hash.startsWith('$2'));
  res.json({
    admin_email: env.ecommerceAdminEmail,
    email_secret_set: Boolean((process.env.ECOMMERCE_ADMIN_EMAIL || '').trim()),
    password_secret_set: Boolean(env.ecommerceAdminPassword),
    password_secret_min_len_ok: env.ecommerceAdminPassword.length >= 8,
    db_account_exists: Boolean(row),
    db_role: row?.role || null,
    password_configured: dbHashValid,
    env_matches_db_hash: Boolean(
      row &&
        dbHashValid &&
        env.ecommerceAdminPassword &&
        bcrypt.compareSync(env.ecommerceAdminPassword, row.password_hash)
    ),
  });
});

// Separate Admin Login Portal Endpoint
ecommerceRouter.post('/admin/login', authRateLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Administrator email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const row = ecommerceDb
    .prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?')
    .get(normalizedEmail) as
    | { id: number; name: string; email: string; password_hash: string; role: 'customer' | 'admin' }
    | undefined;

  if (row && row.role === 'admin' && !row.password_hash.startsWith('$2')) {
    res.status(403).json({
      error:
        'Administrator password is not configured yet. Please set ECOMMERCE_ADMIN_PASSWORD privately in AI Studio Secrets (or run npm run setup:admin-passwords) and restart the server.',
    });
    return;
  }

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    logEcommerceSecurityEvent({
      actorEmail: normalizedEmail,
      eventType: 'ADMIN_LOGIN_FAILED',
      severity: 'HIGH',
      details: 'Failed administrator login attempt on E-Commerce portal.',
      ipAddress: req.ip || '',
    });
    res.status(401).json({ error: 'Invalid administrator credentials.' });
    return;
  }

  if (row.role !== 'admin') {
    logEcommerceSecurityEvent({
      actorUserId: row.id,
      actorEmail: row.email,
      eventType: 'NON_ADMIN_PORTAL_ATTEMPT',
      severity: 'HIGH',
      details: 'Customer account attempted to access E-Commerce admin login.',
      ipAddress: req.ip || '',
    });
    res.status(403).json({ error: 'Account does not hold administrator privileges.' });
    return;
  }

  logEcommerceSecurityEvent({
    actorUserId: row.id,
    actorEmail: row.email,
    eventType: 'ADMIN_LOGIN',
    severity: 'INFO',
    details: 'E-Commerce administrator authenticated.',
    ipAddress: req.ip || '',
  });

  const token = signEcommerceToken({
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  });

  res.json({
    token,
    user: { id: row.id, name: row.name, email: row.email, role: row.role },
  });
});

ecommerceRouter.get('/auth/me', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  const row = ecommerceDb
    .prepare(
      'SELECT id, name, email, role, address, phone, firebase_uid, photo_url, auth_provider, created_at FROM users WHERE id = ?'
    )
    .get(req.user!.id);
  res.json({ user: row });
});

ecommerceRouter.put('/profile', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  const { name, address, phone } = req.body || {};
  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Name must be at least 2 characters.' });
    return;
  }

  ecommerceDb
    .prepare('UPDATE users SET name = ?, address = ?, phone = ? WHERE id = ?')
    .run(
      name.trim(),
      typeof address === 'string' ? address.trim() : '',
      typeof phone === 'string' ? phone.trim() : '',
      req.user!.id
    );

  const updated = ecommerceDb
    .prepare(
      'SELECT id, name, email, role, address, phone, firebase_uid, photo_url, auth_provider, created_at FROM users WHERE id = ?'
    )
    .get(req.user!.id);
  res.json({ user: updated });
});

// =========================================================================
// PUBLIC PRODUCT CATALOG
// =========================================================================
ecommerceRouter.get('/products', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

  let sql = 'SELECT * FROM products WHERE 1=1';
  const params: string[] = [];

  if (search) {
    sql += ' AND (lower(name) LIKE ? OR lower(description) LIKE ? OR lower(category) LIKE ?)';
    const pattern = `%${search.toLowerCase()}%`;
    params.push(pattern, pattern, pattern);
  }
  if (category && category !== 'All') {
    sql += ' AND category = ?';
    params.push(category);
  }

  sql += ' ORDER BY id ASC';

  const rows = ecommerceDb.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  const products = rows.map((r) => ({
    ...r,
    specs: JSON.parse(String(r.specs_json || '[]')),
  }));

  res.json({ products });
});

ecommerceRouter.get('/products/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const row = ecommerceDb.prepare('SELECT * FROM products WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }
  res.json({
    product: {
      ...row,
      specs: JSON.parse(String(row.specs_json || '[]')),
    },
  });
});

// =========================================================================
// CUSTOMER ORDERS, SIMULATED PAYMENT & EMAIL NOTIFICATION HISTORY
// =========================================================================
ecommerceRouter.post('/orders', requireEcommerceAuth, orderRateLimiter, async (req: AuthenticatedRequest, res) => {
  if (req.user!.role !== 'customer') {
    res.status(403).json({ error: 'Only customer accounts can place orders.' });
    return;
  }

  const { items, shippingAddress, paymentMethod } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Order must contain at least one product.' });
    return;
  }
  if (!shippingAddress || typeof shippingAddress !== 'string' || shippingAddress.trim().length < 6) {
    res.status(400).json({ error: 'Please provide a valid shipping address.' });
    return;
  }

  const validatedItems: Array<{
    product_id: number;
    product_name: string;
    unit_price: number;
    quantity: number;
  }> = [];
  let totalAmount = 0;

  for (const item of items) {
    const productId = Number(item.productId);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 20) {
      res.status(400).json({ error: 'Invalid order item quantity.' });
      return;
    }

    const product = ecommerceDb
      .prepare('SELECT id, name, price, stock FROM products WHERE id = ?')
      .get(productId) as { id: number; name: string; price: number; stock: number } | undefined;

    if (!product) {
      res.status(404).json({ error: `Product #${productId} not found.` });
      return;
    }
    if (product.stock < quantity) {
      res.status(400).json({ error: `Insufficient stock for ${product.name}.` });
      return;
    }

    validatedItems.push({
      product_id: product.id,
      product_name: product.name,
      unit_price: product.price,
      quantity,
    });
    totalAmount += product.price * quantity;
  }

  const randomCode = crypto.randomInt(10000, 99999);
  const orderId = `ORD-KG-${randomCode}`;
  const now = new Date().toISOString();
  const methodLabel =
    typeof paymentMethod === 'string' && paymentMethod.trim()
      ? paymentMethod.trim().slice(0, 60)
      : 'Simulated Card •••• 4242';

  ecommerceDb
    .prepare(
      `INSERT INTO orders (id, user_id, customer_name, customer_email, shipping_address, total_amount, status, payment_status, payment_method, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ORDER_PLACED', 'PENDING', ?, ?, ?)`
    )
    .run(
      orderId,
      req.user!.id,
      req.user!.name,
      req.user!.email,
      shippingAddress.trim(),
      Number(totalAmount.toFixed(2)),
      methodLabel,
      now,
      now
    );

  const insertItem = ecommerceDb.prepare(
    `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
     VALUES (?, ?, ?, ?, ?)`
  );
  const decrementStock = ecommerceDb.prepare(
    'UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ?'
  );

  for (const vi of validatedItems) {
    insertItem.run(orderId, vi.product_id, vi.product_name, vi.unit_price, vi.quantity);
    decrementStock.run(vi.quantity, now, vi.product_id);
  }

  const emailResult = await sendOrderNotificationEmail({
    orderId,
    userId: req.user!.id,
    customerName: req.user!.name,
    customerEmail: req.user!.email,
    orderStatus: 'ORDER_PLACED',
    totalAmount: Number(totalAmount.toFixed(2)),
    items: validatedItems,
    shippingAddress: shippingAddress.trim(),
  });

  const order = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  res.status(201).json({
    order,
    items: validatedItems,
    email_notification: emailResult,
  });
});

ecommerceRouter.post('/orders/:orderId/pay', requireEcommerceAuth, orderRateLimiter, async (req: AuthenticatedRequest, res) => {
  const { orderId } = req.params;
  const order = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | {
        id: string;
        user_id: number;
        customer_name: string;
        customer_email: string;
        shipping_address: string;
        total_amount: number;
        payment_method: string;
        status: OrderStatus;
        payment_status: string;
      }
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.user_id !== req.user!.id) {
    res.status(403).json({ error: 'You do not have permission to pay for this order.' });
    return;
  }
  if (order.status === 'CANCELLED') {
    res.status(400).json({ error: 'Cancelled orders cannot be paid.' });
    return;
  }
  if (order.payment_status === 'PAID') {
    res.status(400).json({ error: 'Payment has already been confirmed for this order.' });
    return;
  }

  const now = new Date().toISOString();
  const invoiceDate = now.slice(0, 10);
  const currency = 'USD';
  const transactionReference = `KG-TXN-${crypto.randomUUID().toUpperCase()}`;
  const invoiceNumber = `KG-INV-${invoiceDate.replace(/-/g, '')}-${crypto.randomUUID()
    .slice(0, 8)
    .toUpperCase()}`;
  try {
    ecommerceDb.exec('BEGIN IMMEDIATE;');
    const currentOrder = ecommerceDb
      .prepare('SELECT user_id, status, payment_status FROM orders WHERE id = ?')
      .get(orderId) as
      | { user_id: number; status: OrderStatus; payment_status: string }
      | undefined;
    if (
      !currentOrder ||
      currentOrder.user_id !== req.user!.id ||
      currentOrder.status !== 'ORDER_PLACED' ||
      currentOrder.payment_status !== 'PENDING'
    ) {
      ecommerceDb.exec('ROLLBACK;');
      res.status(409).json({ error: 'Payment has already been confirmed or the order changed.' });
      return;
    }

    ecommerceDb
      .prepare(
        `INSERT INTO payment_transactions
          (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PAID', ?)`
      )
      .run(
        transactionReference,
        orderId,
        order.user_id,
        order.customer_email,
        order.total_amount,
        currency,
        order.payment_method,
        now
      );
    ecommerceDb
      .prepare(
        `INSERT INTO invoices
          (invoice_number, order_id, transaction_reference, user_id, customer_email, amount, currency,
           invoice_date, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?)`
      )
      .run(
        invoiceNumber,
        orderId,
        transactionReference,
        order.user_id,
        order.customer_email,
        order.total_amount,
        currency,
        invoiceDate,
        now
      );

    const paymentUpdate = ecommerceDb
      .prepare(
        `UPDATE orders SET status = 'PAYMENT_CONFIRMED', payment_status = 'PAID', updated_at = ?
         WHERE id = ? AND status = 'ORDER_PLACED' AND payment_status = 'PENDING'`
      )
      .run(now, orderId);
    if (Number(paymentUpdate.changes) !== 1) {
      ecommerceDb.exec('ROLLBACK;');
      res.status(409).json({ error: 'Payment has already been confirmed or the order changed.' });
      return;
    }

    ecommerceDb
      .prepare(
        'INSERT INTO order_status_history (order_id, status, payment_status, created_at) VALUES (?, ?, ?, ?)'
      )
      .run(orderId, 'PAYMENT_CONFIRMED', 'PAID', now);
    ecommerceDb.exec('COMMIT;');
  } catch (error) {
    ecommerceDb.exec('ROLLBACK;');
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Unable to confirm payment.',
    });
    return;
  }

  const items = ecommerceDb
    .prepare('SELECT product_name, unit_price, quantity FROM order_items WHERE order_id = ?')
    .all(orderId) as Array<{ product_name: string; unit_price: number; quantity: number }>;

  const emailResult = await sendOrderNotificationEmail({
    orderId,
    userId: order.user_id,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    orderStatus: 'PAYMENT_CONFIRMED',
    totalAmount: order.total_amount,
    items,
    shippingAddress: order.shipping_address,
    transactionReference,
    invoiceNumber,
    invoiceDate,
    currency,
    paymentStatus: 'PAID',
  });

  const updated = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  res.json({
    order: updated,
    payment: {
      transaction_reference: transactionReference,
      invoice_number: invoiceNumber,
      invoice_date: invoiceDate,
      amount: order.total_amount,
      currency,
      status: 'PAID',
      simulated: true,
    },
    email_notification: emailResult,
  });
});

ecommerceRouter.get('/orders', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  const orders = ecommerceDb
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const getItems = ecommerceDb.prepare('SELECT * FROM order_items WHERE order_id = ?');
  const enriched = orders.map((o) => ({
    ...o,
    items: getItems.all(String(o.id)),
  }));

  res.json({ orders: enriched });
});

ecommerceRouter.get('/orders/:orderId', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  const order = ecommerceDb.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.orderId) as
    | Record<string, unknown>
    | undefined;

  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.user_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Access denied to another customer order.' });
    return;
  }

  const items = ecommerceDb.prepare('SELECT * FROM order_items WHERE order_id = ?').all(req.params.orderId);
  const statusHistory = ecommerceDb
    .prepare(
      'SELECT id, status, payment_status, created_at FROM order_status_history WHERE order_id = ? ORDER BY id ASC'
    )
    .all(req.params.orderId);
  res.json({ order: { ...order, items, status_history: statusHistory } });
});

ecommerceRouter.get('/notifications', requireEcommerceAuth, (req: AuthenticatedRequest, res) => {
  const logs = ecommerceDb
    .prepare(
      `SELECT id, order_id, recipient_email, sender_email, subject, body_text, order_status, delivery_mode, status, error_message, created_at
       FROM email_logs WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(req.user!.id);
  res.json({ notifications: logs });
});

ecommerceRouter.get(
  '/feedback-invitations/:invitationId',
  requireEcommerceAuth,
  (req: AuthenticatedRequest, res) => {
    if (req.user!.role !== 'customer') {
      res.status(403).json({ error: 'Customer access is required for feedback invitations.' });
      return;
    }

    const invitation = ecommerceDb
      .prepare(
      `SELECT i.id, i.order_id, i.category, i.custom_question, i.custom_message,
            i.status, i.email_delivery_status, i.created_at, i.sent_at, i.expires_at,
            o.status AS order_status
         FROM feedback_invitations i
       LEFT JOIN orders o ON o.id = i.order_id
       WHERE i.id = ? AND i.user_id = ? AND (i.order_id IS NULL OR o.user_id = ?)`
      )
      .get(req.params.invitationId, req.user!.id, req.user!.id) as
      | {
          id: string;
        order_id: string | null;
        category: FeedbackCategory;
        custom_question: string | null;
        custom_message: string | null;
          status: string;
        email_delivery_status: string;
          created_at: string;
          sent_at: string | null;
          expires_at: string;
        order_status: string | null;
        }
      | undefined;

    if (!invitation) {
      res.status(404).json({ error: 'Feedback invitation not found.' });
      return;
    }

    const review = ecommerceDb
      .prepare('SELECT rating, feedback_text, created_at FROM feedback_reviews WHERE invitation_id = ? AND user_id = ?')
      .get(invitation.id, req.user!.id) as
      | { rating: number; feedback_text: string; created_at: string }
      | undefined;
    if (!review) {
      if (invitation.status === 'REVOKED') {
        res.status(410).json({ error: 'This feedback invitation has been revoked.' });
        return;
      }
      const expiresAt = new Date(invitation.expires_at).getTime();
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        res.status(410).json({ error: 'This feedback invitation has expired.' });
        return;
      }
      if (
        invitation.status !== 'SENT' ||
        invitation.email_delivery_status !== 'SENT'
      ) {
        res.status(410).json({ error: 'This feedback invitation is not active.' });
        return;
      }
    }
    const items = invitation.order_id
      ? ecommerceDb
          .prepare('SELECT product_name, quantity FROM order_items WHERE order_id = ?')
          .all(invitation.order_id)
      : [];

    res.json({
      invitation: {
        invitation_id: invitation.id,
        order_id: invitation.order_id,
        category: invitation.category,
        custom_question: invitation.custom_question,
        custom_message: invitation.custom_message,
        status: invitation.status,
        created_at: invitation.created_at,
        sent_at: invitation.sent_at,
        expires_at: invitation.expires_at,
        order_status: invitation.order_status,
        items,
        review_submitted: Boolean(review),
        review_rating: review?.rating ?? null,
        review_feedback: review?.feedback_text ?? null,
        review_created_at: review?.created_at ?? null,
      },
    });
  }
);

ecommerceRouter.post(
  '/feedback-invitations/:invitationId/reviews',
  requireEcommerceAuth,
  orderRateLimiter,
  (req: AuthenticatedRequest, res) => {
    if (req.user!.role !== 'customer') {
      res.status(403).json({ error: 'Customer access is required to submit feedback.' });
      return;
    }

    const { rating, feedback } = req.body || {};
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be a whole number from 1 to 5.' });
      return;
    }
    if (feedback !== undefined && (typeof feedback !== 'string' || feedback.length > 2000)) {
      res.status(400).json({ error: 'Feedback must be text no longer than 2000 characters.' });
      return;
    }

    const invitation = ecommerceDb
      .prepare(
        `SELECT i.id, i.order_id, i.status, i.expires_at, o.user_id AS order_user_id
         FROM feedback_invitations i
         LEFT JOIN orders o ON o.id = i.order_id
         WHERE i.id = ? AND i.user_id = ? AND (i.order_id IS NULL OR o.user_id = ?)`
      )
      .get(req.params.invitationId, req.user!.id, req.user!.id) as
      | {
          id: string;
          order_id: string | null;
          status: string;
          expires_at: string;
          order_user_id: number | null;
        }
      | undefined;

    if (!invitation) {
      res.status(404).json({ error: 'Feedback invitation not found.' });
      return;
    }
    if (invitation.status === 'COMPLETED') {
      res.status(409).json({ error: 'Feedback has already been submitted for this order.' });
      return;
    }
    const expiresAt = new Date(invitation.expires_at).getTime();
    if (
      invitation.status !== 'SENT' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    ) {
      res.status(410).json({ error: 'This feedback invitation is expired or no longer active.' });
      return;
    }

    const now = new Date().toISOString();
    try {
      ecommerceDb.exec('BEGIN IMMEDIATE;');
      const completed = ecommerceDb
        .prepare(
          `UPDATE feedback_invitations SET status = 'COMPLETED'
           WHERE id = ? AND user_id = ? AND status = 'SENT' AND email_delivery_status = 'SENT'
             AND expires_at > ?`
        )
        .run(invitation.id, req.user!.id, now);
      if (Number(completed.changes) !== 1) {
        ecommerceDb.exec('ROLLBACK;');
        res.status(409).json({ error: 'Feedback invitation is no longer available.' });
        return;
      }

      const inserted = ecommerceDb
        .prepare(
          `INSERT INTO feedback_reviews (invitation_id, user_id, order_id, rating, feedback_text, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(invitation.id, req.user!.id, invitation.order_id, rating, feedback?.trim() || '', now);
      ecommerceDb.exec('COMMIT;');
      res.status(201).json({
        review: {
          id: Number(inserted.lastInsertRowid),
          order_id: invitation.order_id,
          rating,
          created_at: now,
        },
      });
    } catch (error) {
      ecommerceDb.exec('ROLLBACK;');
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE'
      ) {
        res.status(409).json({ error: 'Feedback has already been submitted for this order.' });
        return;
      }
      console.error('Failed to persist customer feedback.');
      res.status(500).json({ error: 'Unable to save feedback at this time.' });
    }
  }
);

// =========================================================================
// E-COMMERCE ADMIN OPERATIONS (RBAC Enforced)
// =========================================================================
ecommerceRouter.get('/admin/stats', requireEcommerceAdmin, (_req, res) => {
  const customers = (
    ecommerceDb.prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'customer'").get() as {
      cnt: number;
    }
  ).cnt;
  const products = (
    ecommerceDb.prepare('SELECT COUNT(*) as cnt FROM products').get() as { cnt: number }
  ).cnt;
  const orders = (
    ecommerceDb.prepare('SELECT COUNT(*) as cnt FROM orders').get() as { cnt: number }
  ).cnt;
  const revenueRow = ecommerceDb
    .prepare("SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE status != 'CANCELLED'")
    .get() as { total: number };

  res.json({
    total_customers: customers,
    total_products: products,
    total_orders: orders,
    total_revenue: Number(revenueRow.total.toFixed(2)),
  });
});

ecommerceRouter.get('/admin/feedback-customers', requireEcommerceAdmin, (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const customers = ecommerceDb
    .prepare(
      `SELECT id, name, email FROM users
       WHERE role = 'customer'
         AND (? = '' OR lower(name) LIKE lower(?) OR lower(email) LIKE lower(?))
       ORDER BY name COLLATE NOCASE
       LIMIT 100`
    )
    .all(search, `%${search}%`, `%${search}%`);
  res.json({ customers });
});

ecommerceRouter.get('/admin/feedback-invitations', requireEcommerceAdmin, (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : 'ALL';
  const submissionStatus =
    typeof req.query.submission_status === 'string' ? req.query.submission_status : 'ALL';
  if (category !== 'ALL' && !isFeedbackCategory(category)) {
    res.status(400).json({ error: 'Select a valid feedback category.' });
    return;
  }
  if (!['ALL', 'SUBMITTED', 'NOT_SUBMITTED'].includes(submissionStatus)) {
    res.status(400).json({ error: 'Select a valid feedback submission filter.' });
    return;
  }

  const invitations = ecommerceDb
    .prepare(
      `SELECT i.id AS invitation_id, i.user_id AS customer_id, u.name AS customer_name,
              u.email AS customer_email, i.order_id, i.category, i.custom_question,
              i.custom_message, i.created_at, i.sent_at, i.expires_at, i.status,
              i.email_delivery_status, i.delivery_error,
              r.rating AS feedback_rating, r.feedback_text, r.created_at AS feedback_created_at,
              (r.id IS NOT NULL) AS feedback_submitted
       FROM feedback_invitations i
       JOIN users u ON u.id = i.user_id
       LEFT JOIN feedback_reviews r ON r.invitation_id = i.id
       WHERE (? = 'ALL' OR i.category = ?)
         AND (? = 'ALL'
              OR (? = 'SUBMITTED' AND r.id IS NOT NULL)
              OR (? = 'NOT_SUBMITTED' AND r.id IS NULL))
       ORDER BY i.created_at DESC
       LIMIT 500`
    )
    .all(category, category, submissionStatus, submissionStatus, submissionStatus);
  res.json({ invitations });
});

ecommerceRouter.post(
  '/admin/feedback-invitations',
  requireEcommerceAdmin,
  orderRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    const { customer_id, category, custom_question, custom_message, order_id } = req.body || {};
    if (!Number.isInteger(customer_id) || customer_id < 1) {
      res.status(400).json({ error: 'Select a valid customer.' });
      return;
    }
    if (!isFeedbackCategory(category)) {
      res.status(400).json({ error: 'Select a valid feedback category.' });
      return;
    }
    if (
      (custom_question !== undefined &&
        custom_question !== null &&
        (typeof custom_question !== 'string' || custom_question.length > 500)) ||
      (custom_message !== undefined &&
        custom_message !== null &&
        (typeof custom_message !== 'string' || custom_message.length > 2000))
    ) {
      res.status(400).json({ error: 'The custom question or message is invalid or too long.' });
      return;
    }
    if (
      order_id !== undefined &&
      order_id !== null &&
      (typeof order_id !== 'string' || order_id.length > 64)
    ) {
      res.status(400).json({ error: 'The optional order reference is invalid.' });
      return;
    }

    try {
      const invitation = await createOrSendFeedbackInvitation({
        customerId: customer_id,
        category,
        customQuestion: typeof custom_question === 'string' ? custom_question : null,
        customMessage: typeof custom_message === 'string' ? custom_message : null,
        orderId: typeof order_id === 'string' ? order_id : null,
      });
      logEcommerceSecurityEvent({
        actorUserId: req.user!.id,
        actorEmail: req.user!.email,
        eventType: invitation.delivered ? 'FEEDBACK_INVITATION_SENT' : 'FEEDBACK_INVITATION_FAILED',
        severity: invitation.delivered ? 'INFO' : 'WARN',
        details: `Feedback invitation (${invitation.category}): ${invitation.email_delivery_status}.`,
        ipAddress: req.ip || '',
      });
      if (!invitation.delivered) {
        res.status(502).json({
          error: invitation.error_message || 'The SMTP server did not accept the feedback invitation.',
          feedback_invitation: invitation,
        });
        return;
      }
      res.status(201).json({ feedback_invitation: invitation });
    } catch (error) {
      console.error('Failed to create feedback invitation:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to create feedback invitation.',
      });
    }
  }
);

ecommerceRouter.post(
  '/admin/feedback-invitations/:invitationId/revoke',
  requireEcommerceAdmin,
  orderRateLimiter,
  (req: AuthenticatedRequest, res) => {
    const result = ecommerceDb
      .prepare(
        `UPDATE feedback_invitations SET status = 'REVOKED'
         WHERE id = ? AND status IN ('PENDING', 'SENT', 'FAILED')`
      )
      .run(req.params.invitationId);
    if (Number(result.changes) !== 1) {
      const existing = ecommerceDb
        .prepare('SELECT status FROM feedback_invitations WHERE id = ?')
        .get(req.params.invitationId) as { status: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Feedback invitation not found.' });
        return;
      }
      res.status(409).json({ error: `A ${existing.status.toLowerCase()} invitation cannot be revoked.` });
      return;
    }
    logEcommerceSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: 'FEEDBACK_INVITATION_REVOKED',
      severity: 'WARN',
      details: 'Administrator revoked a feedback invitation.',
      ipAddress: req.ip || '',
    });
    res.json({ revoked: true });
  }
);

ecommerceRouter.post('/admin/products', requireEcommerceAdmin, (req: AuthenticatedRequest, res) => {
  const { name, sku, category, price, stock, description, specs, image_url } = req.body || {};
  if (!name || !sku || !category || typeof price !== 'number' || price <= 0) {
    res.status(400).json({ error: 'Valid name, SKU, category, and positive price are required.' });
    return;
  }

  const now = new Date().toISOString();
  try {
    const insert = ecommerceDb
      .prepare(
        `INSERT INTO products (name, sku, category, price, stock, description, specs_json, image_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(name).trim(),
        String(sku).trim().toUpperCase(),
        String(category).trim(),
        Number(price),
        Number.isInteger(stock) ? stock : 10,
        String(description || '').trim(),
        JSON.stringify(Array.isArray(specs) ? specs : []),
        String(image_url || '/src/assets/images/product_studio_headphones_1794837524411.jpg').trim(),
        now,
        now
      );

    const created = ecommerceDb
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(Number(insert.lastInsertRowid)) as Record<string, unknown>;

    logEcommerceSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: 'PRODUCT_CREATED',
      severity: 'INFO',
      details: `Admin created product ${name} (${sku}).`,
      ipAddress: req.ip || '',
    });

    res.status(201).json({
      product: { ...created, specs: JSON.parse(String(created.specs_json || '[]')) },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to create product (SKU may already exist).',
    });
  }
});

ecommerceRouter.put('/admin/products/:id', requireEcommerceAdmin, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = ecommerceDb.prepare('SELECT * FROM products WHERE id = ?').get(id) as
    | {
        id: number;
        name: string;
        sku: string;
        category: string;
        price: number;
        stock: number;
        description: string;
        specs_json: string;
        image_url: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const { name, category, price, stock, description, specs, image_url } = req.body || {};
  const now = new Date().toISOString();

  ecommerceDb
    .prepare(
      `UPDATE products SET name = ?, category = ?, price = ?, stock = ?, description = ?, specs_json = ?, image_url = ?, updated_at = ? WHERE id = ?`
    )
    .run(
      name ? String(name).trim() : existing.name,
      category ? String(category).trim() : existing.category,
      typeof price === 'number' && price > 0 ? price : existing.price,
      typeof stock === 'number' && stock >= 0 ? Math.floor(stock) : existing.stock,
      typeof description === 'string' ? description.trim() : existing.description,
      Array.isArray(specs) ? JSON.stringify(specs) : existing.specs_json,
      image_url ? String(image_url).trim() : existing.image_url,
      now,
      id
    );

  const updated = ecommerceDb.prepare('SELECT * FROM products WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;

  logEcommerceSecurityEvent({
    actorUserId: req.user!.id,
    actorEmail: req.user!.email,
    eventType: 'PRODUCT_UPDATED',
    severity: 'INFO',
    details: `Admin updated product #${id}.`,
    ipAddress: req.ip || '',
  });

  res.json({
    product: { ...updated, specs: JSON.parse(String(updated.specs_json || '[]')) },
  });
});

ecommerceRouter.delete('/admin/products/:id', requireEcommerceAdmin, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = ecommerceDb.prepare('SELECT id, name FROM products WHERE id = ?').get(id) as
    | { id: number; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  ecommerceDb.prepare('DELETE FROM products WHERE id = ?').run(id);
  logEcommerceSecurityEvent({
    actorUserId: req.user!.id,
    actorEmail: req.user!.email,
    eventType: 'PRODUCT_DELETED',
    severity: 'WARN',
    details: `Admin deleted product #${id} (${existing.name}).`,
    ipAddress: req.ip || '',
  });
  res.json({ deleted: true });
});

ecommerceRouter.get('/admin/orders', requireEcommerceAdmin, (_req, res) => {
  const orders = ecommerceDb
    .prepare('SELECT * FROM orders ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  const getItems = ecommerceDb.prepare('SELECT * FROM order_items WHERE order_id = ?');
  const scheduledOrderIds = new Set(
    (ecommerceDb.prepare('SELECT order_id FROM test_order_progressions').all() as Array<{ order_id: string }>)
      .map((job) => job.order_id)
  );

  res.json({
    orders: orders.map((o) => ({
      ...o,
      items: getItems.all(String(o.id)),
      demo_progression_scheduled: scheduledOrderIds.has(String(o.id)),
      demo_eligible: isDemoTestOrder({
        id: String(o.id),
        customer_email: String(o.customer_email),
        payment_method: String(o.payment_method || ''),
      }),
    })),
  });
});

ecommerceRouter.post(
  '/admin/orders/:orderId/demo-auto-tracking',
  requireEcommerceAdmin,
  (req: AuthenticatedRequest, res) => {
    const orderId = req.params.orderId;
    const order = ecommerceDb
      .prepare('SELECT id, customer_email, payment_method, status, payment_status FROM orders WHERE id = ?')
      .get(orderId) as
      | {
          id: string;
          customer_email: string;
          payment_method: string;
          status: OrderStatus;
          payment_status: string;
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (!isDemoTestOrder(order)) {
      res.status(403).json({ error: 'Only explicitly marked TEST/DEMO orders can use demo auto tracking.' });
      return;
    }
    if (order.payment_status !== 'PAID' || order.status !== 'PAYMENT_CONFIRMED') {
      res.status(409).json({ error: 'Demo auto tracking requires a paid order at PAYMENT_CONFIRMED.' });
      return;
    }
    if (
      ecommerceDb.prepare('SELECT 1 FROM test_order_progressions WHERE order_id = ?').get(orderId) ||
      listDemoOrderTracking().some((scheduler) => scheduler.order_id === orderId)
    ) {
      res.status(409).json({ error: 'Tracking is already scheduled for this order.' });
      return;
    }

    const started = enqueueAutomaticTestOrderProgression(
      orderId,
      env.demoTrackingIntervalMs,
      updateAutomaticTestOrderStatus
    );
    if (!started) {
      res.status(409).json({ error: 'Unable to schedule demo auto tracking for this order.' });
      return;
    }

    const scheduler = ecommerceDb
      .prepare('SELECT order_id, next_status, scheduled_at, interval_ms FROM test_order_progressions WHERE order_id = ?')
      .get(orderId) as
      | {
          order_id: string;
          next_status: OrderStatus;
          scheduled_at: number;
          interval_ms: number;
        }
      | undefined;
    if (!scheduler) {
      res.status(500).json({ error: 'Demo auto tracking was not persisted.' });
      return;
    }

    logEcommerceSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: 'TEST_ORDER_AUTO_TRACKING_STARTED',
      severity: 'INFO',
      details: `Admin explicitly started demo auto tracking for TEST order ${orderId}.`,
      ipAddress: req.ip || '',
    });

    res.status(201).json({
      scheduler: {
        ...scheduler,
        scheduled_at: new Date(scheduler.scheduled_at).toISOString(),
      },
    });
  }
);

ecommerceRouter.get('/admin/demo-tracking', requireEcommerceAdmin, (_req, res) => {
  res.json({ interval_ms: env.demoTrackingIntervalMs, schedulers: listDemoOrderTracking() });
});

ecommerceRouter.post(
  '/admin/demo-tracking/:orderId/start',
  requireEcommerceAdmin,
  (req: AuthenticatedRequest, res) => {
    const orderId = req.params.orderId;
    const order = ecommerceDb
      .prepare('SELECT id, customer_email, payment_method, status FROM orders WHERE id = ?')
      .get(orderId) as
      | {
          id: string;
          customer_email: string;
          payment_method: string;
          status: OrderStatus;
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (!isDemoTestOrder(order)) {
      res.status(403).json({ error: 'Demo tracking is only available for TEST/DEMO orders.' });
      return;
    }
    const automaticJob = ecommerceDb
      .prepare('SELECT order_id FROM test_order_progressions WHERE order_id = ?')
      .get(orderId);
    if (automaticJob) {
      res.status(409).json({ error: 'Tracking is already scheduled for this order.' });
      return;
    }

    try {
      const scheduler = startDemoOrderTracking(
        orderId,
        order.status,
        env.demoTrackingIntervalMs,
        async (nextStatus: DemoOrderStatus, expectedStatus: OrderStatus) => {
          const current = ecommerceDb.prepare('SELECT status FROM orders WHERE id = ?').get(orderId) as
            | { status: OrderStatus }
            | undefined;
          if (!current || current.status !== expectedStatus) return false;
          await updateOrderStatus(
            orderId,
            nextStatus,
            { ...req.user!, ipAddress: req.ip || '' },
            true
          );
          return true;
        }
      );
      res.status(201).json({ scheduler, interval_ms: env.demoTrackingIntervalMs });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : 'Unable to start demo tracking.',
      });
    }
  }
);

ecommerceRouter.post(
  '/admin/demo-tracking/:orderId/stop',
  requireEcommerceAdmin,
  (req, res) => {
    res.json({ stopped: stopDemoOrderTracking(req.params.orderId) });
  }
);

ecommerceRouter.patch('/admin/orders/:orderId/status', requireEcommerceAdmin, async (req: AuthenticatedRequest, res) => {
  const { orderId } = req.params;
  const { status } = req.body || {};

  if (!VALID_ORDER_STATUSES.includes(status)) {
    res.status(400).json({ error: `Invalid order status. Allowed: ${VALID_ORDER_STATUSES.join(', ')}` });
    return;
  }

  try {
    const result = await updateOrderStatus(orderId, status, {
      ...req.user!,
      ipAddress: req.ip || '',
    });
    res.json(result);
  } catch (error) {
    res.status(404).json({
      error: error instanceof Error ? error.message : 'Unable to update order status.',
    });
  }
});

ecommerceRouter.post(
  '/admin/orders/:orderId/feedback-invitation',
  requireEcommerceAdmin,
  orderRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    const order = ecommerceDb
      .prepare('SELECT id, user_id, status FROM orders WHERE id = ?')
      .get(req.params.orderId) as { id: string; user_id: number; status: string } | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.status !== 'DELIVERED') {
      res.status(409).json({ error: 'Feedback invitations require a delivered order.' });
      return;
    }
    const category = req.body?.category ?? 'OVERALL_EXPERIENCE';
    if (!isFeedbackCategory(category)) {
      res.status(400).json({ error: 'Select a valid feedback category.' });
      return;
    }
    try {
      const invitation = await createOrSendFeedbackInvitation({
        customerId: order.user_id,
        category,
        orderId: order.id,
      });
      if (!invitation.delivered) {
        res.status(502).json({
          error: invitation.error_message || 'The SMTP server did not accept the feedback invitation.',
          feedback_invitation: invitation,
        });
        return;
      }
      res.status(201).json({ feedback_invitation: invitation });
    } catch (error) {
      console.error('Failed to create feedback invitation:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to create feedback invitation.',
      });
    }
  }
);

ecommerceRouter.get('/admin/security-events', requireEcommerceAdmin, (_req, res) => {
  const events = ecommerceDb
    .prepare('SELECT * FROM security_events ORDER BY created_at DESC LIMIT 50')
    .all();
  res.json({ events });
});

ecommerceRouter.get('/admin/smtp-status', requireEcommerceAdmin, (_req, res) => {
  res.json({ smtp: getSmtpStatusSummary() });
});

ecommerceRouter.post(
  '/admin/smtp-test',
  requireEcommerceAdmin,
  smtpTestRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    const { recipientEmail } = req.body || {};
    if (
      !recipientEmail ||
      typeof recipientEmail !== 'string' ||
      !isValidEmail(recipientEmail.trim())
    ) {
      res.status(400).json({ error: 'Please provide a valid recipient email address.' });
      return;
    }

    const normalizedRecipient = recipientEmail.trim().toLowerCase();
    const result = await verifyAndSendSmtpTestEmail(
      normalizedRecipient,
      'Kanso Goods',
      req.user!.email
    );

    logEcommerceSecurityEvent({
      actorUserId: req.user!.id,
      actorEmail: req.user!.email,
      eventType: result.success ? 'SMTP_TEST_SUCCEEDED' : 'SMTP_TEST_FAILED',
      severity: result.success ? 'INFO' : 'WARN',
      details: result.success
        ? `Admin verified SMTP and mail server accepted test email to ${normalizedRecipient}.`
        : `Admin SMTP test to ${normalizedRecipient} failed: ${result.error || 'Unknown error'}`,
      ipAddress: req.ip || '',
    });

    res.json(result);
  }
);

// =========================================================================
// BACKEND-TO-BACKEND ORDER VERIFICATION ENDPOINT
// POST /api/verify-order
// Never exposes passwords, payment details, or full customer records.
// =========================================================================
interAppVerifyRouter.post(
  '/verify-payment-invoice',
  requireInterAppAuth,
  verifyOrderRateLimiter,
  (req, res) => {
    const {
      transaction_reference,
      invoice_number,
      order_id,
      claimed_amount,
      claimed_currency,
      claimed_payment_status,
      claimed_invoice_date,
      requester_email,
      requester_role,
    } = req.body || {};
    if (
      typeof requester_email !== 'string' ||
      !requester_email.trim() ||
      (requester_role !== 'customer' && requester_role !== 'admin') ||
      (transaction_reference !== undefined &&
        transaction_reference !== null &&
        (typeof transaction_reference !== 'string' || transaction_reference.length > 100)) ||
      (invoice_number !== undefined &&
        invoice_number !== null &&
        (typeof invoice_number !== 'string' || invoice_number.length > 100)) ||
      (order_id !== undefined &&
        order_id !== null &&
        (typeof order_id !== 'string' || order_id.length > 64)) ||
      (claimed_amount !== undefined &&
        claimed_amount !== null &&
        (typeof claimed_amount !== 'number' || !Number.isFinite(claimed_amount))) ||
      (claimed_currency !== undefined &&
        claimed_currency !== null &&
        (typeof claimed_currency !== 'string' || !/^[A-Za-z]{3}$/.test(claimed_currency))) ||
      (claimed_payment_status !== undefined &&
        claimed_payment_status !== null &&
        !['PENDING', 'PAID', 'REFUNDED'].includes(claimed_payment_status)) ||
      (claimed_invoice_date !== undefined &&
        claimed_invoice_date !== null &&
        (typeof claimed_invoice_date !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(claimed_invoice_date)))
    ) {
      res.status(400).json({ error: 'Valid payment claims and authenticated requester identity are required.' });
      return;
    }

    const normalizedEmail = requester_email.trim().toLowerCase();
    const normalizedTransactionReference =
      typeof transaction_reference === 'string' ? transaction_reference.trim().toUpperCase() : '';
    const normalizedInvoiceNumber =
      typeof invoice_number === 'string' ? invoice_number.trim().toUpperCase() : '';
    const normalizedOrderId = typeof order_id === 'string' ? order_id.trim().toUpperCase() : '';
    const requester = ecommerceDb
      .prepare("SELECT id FROM users WHERE lower(email) = ? AND role = 'customer'")
      .get(normalizedEmail) as { id: number } | undefined;

    const transaction = normalizedTransactionReference
      ? (ecommerceDb
          .prepare(
            `SELECT t.transaction_reference, t.order_id, t.user_id, t.customer_email, t.amount,
                    t.currency, t.status, o.user_id AS order_user_id,
                    o.customer_email AS order_customer_email, o.total_amount AS order_amount,
                    o.payment_status AS order_payment_status
             FROM payment_transactions t
             LEFT JOIN orders o ON o.id = t.order_id
             WHERE upper(t.transaction_reference) = ?`
          )
          .get(normalizedTransactionReference) as
          | {
              transaction_reference: string;
              order_id: string;
              user_id: number;
              customer_email: string;
              amount: number;
              currency: string;
              status: string;
              order_user_id: number | null;
              order_customer_email: string | null;
              order_amount: number | null;
              order_payment_status: string | null;
            }
          | undefined)
      : undefined;
    const invoice = normalizedInvoiceNumber
      ? (ecommerceDb
          .prepare(
            `SELECT i.invoice_number, i.order_id, i.transaction_reference, i.user_id,
                    i.customer_email, i.amount, i.currency, i.invoice_date, i.status,
                    o.user_id AS order_user_id, o.customer_email AS order_customer_email,
                    o.total_amount AS order_amount, o.payment_status AS order_payment_status
             FROM invoices i
             LEFT JOIN orders o ON o.id = i.order_id
             WHERE upper(i.invoice_number) = ?`
          )
          .get(normalizedInvoiceNumber) as
          | {
              invoice_number: string;
              order_id: string;
              transaction_reference: string;
              user_id: number;
              customer_email: string;
              amount: number;
              currency: string;
              invoice_date: string;
              status: string;
              order_user_id: number | null;
              order_customer_email: string | null;
              order_amount: number | null;
              order_payment_status: string | null;
            }
          | undefined)
      : undefined;

    const candidates = [transaction, invoice].filter((record) => record !== undefined);
    const requesterOwnsRecords =
      Boolean(requester) &&
      candidates.length > 0 &&
      candidates.every(
        (record) =>
          record!.user_id === requester!.id &&
          record!.customer_email.toLowerCase() === normalizedEmail &&
          record!.order_user_id === record!.user_id &&
          record!.order_customer_email?.toLowerCase() === normalizedEmail
      );
    const visibleTransaction = requesterOwnsRecords ? transaction : undefined;
    const visibleInvoice = requesterOwnsRecords ? invoice : undefined;
    const transactionFound = Boolean(visibleTransaction);
    const invoiceFound = Boolean(visibleInvoice);
    const recordsMatch =
      transactionFound &&
      invoiceFound &&
      visibleTransaction!.transaction_reference.toUpperCase() ===
        visibleInvoice!.transaction_reference.toUpperCase() &&
      visibleTransaction!.order_id === visibleInvoice!.order_id &&
      visibleTransaction!.user_id === visibleInvoice!.user_id;
    const orderMatches =
      recordsMatch &&
      Boolean(normalizedOrderId) &&
      visibleTransaction!.order_id.toUpperCase() === normalizedOrderId &&
      visibleInvoice!.order_id.toUpperCase() === normalizedOrderId;
    const amountMatches =
      recordsMatch &&
      claimed_amount !== undefined &&
      claimed_amount !== null &&
      Math.round(claimed_amount * 100) === Math.round(visibleTransaction!.amount * 100) &&
      Math.round(visibleTransaction!.amount * 100) === Math.round(visibleInvoice!.amount * 100) &&
      visibleTransaction!.order_amount !== null &&
      Math.round(visibleTransaction!.amount * 100) ===
        Math.round(visibleTransaction!.order_amount * 100);
    const currencyMatches =
      recordsMatch &&
      typeof claimed_currency === 'string' &&
      claimed_currency.toUpperCase() === visibleTransaction!.currency.toUpperCase() &&
      visibleTransaction!.currency.toUpperCase() === visibleInvoice!.currency.toUpperCase() &&
      visibleTransaction!.currency.toUpperCase() === 'USD';
    const transactionPaid =
      recordsMatch &&
      visibleTransaction!.status === 'PAID' &&
      visibleTransaction!.order_payment_status === 'PAID';
    const invoiceStatusValid =
      invoiceFound && ['ISSUED', 'PAID'].includes(visibleInvoice!.status);
    const paymentStatusMatches =
      transactionPaid &&
      typeof claimed_payment_status === 'string' &&
      claimed_payment_status.toUpperCase() === visibleTransaction!.status;
    const invoiceDateMatches =
      !claimed_invoice_date ||
      (invoiceFound && visibleInvoice!.invoice_date === claimed_invoice_date);

    res.json({
      api_available: true,
      transaction_found: transactionFound,
      invoice_found: invoiceFound,
      transaction_reference_matches:
        transactionFound &&
        visibleTransaction!.transaction_reference.toUpperCase() === normalizedTransactionReference,
      invoice_number_matches:
        invoiceFound && visibleInvoice!.invoice_number.toUpperCase() === normalizedInvoiceNumber,
      records_match: recordsMatch,
      order_found: orderMatches,
      customer_ownership_verified: requesterOwnsRecords && transactionFound && invoiceFound,
      amount_matches: Boolean(amountMatches),
      currency_matches: Boolean(currencyMatches),
      transaction_status: transactionFound ? visibleTransaction!.status : null,
      transaction_paid: Boolean(transactionPaid),
      claimed_payment_status_matches: Boolean(paymentStatusMatches),
      invoice_status: invoiceFound ? visibleInvoice!.status : null,
      invoice_status_valid: Boolean(invoiceStatusValid),
      invoice_date: invoiceFound ? visibleInvoice!.invoice_date : null,
      invoice_date_matches: Boolean(invoiceDateMatches),
      actual_amount: transactionFound ? visibleTransaction!.amount : null,
      actual_currency: transactionFound ? visibleTransaction!.currency : null,
      explanation:
        transactionFound && invoiceFound && recordsMatch && orderMatches
          ? 'Payment transaction and invoice records were found for the signed-in customer and checked against the order.'
          : 'One or more payment, invoice, order, or customer ownership claims could not be verified.',
    });
  }
);

interAppVerifyRouter.post(
  '/verify-feedback',
  requireInterAppAuth,
  verifyOrderRateLimiter,
  (req, res) => {
    const {
      invitation_id,
      claimed_order_id,
      claimed_category,
      claimed_feedback_url,
      requester_email,
      requester_role,
    } = req.body || {};

    if (
      typeof requester_email !== 'string' ||
      !requester_email.trim() ||
      requester_role !== 'customer' ||
      (invitation_id !== undefined &&
        (typeof invitation_id !== 'string' || invitation_id.length > 64)) ||
      (claimed_order_id !== undefined &&
        (typeof claimed_order_id !== 'string' || claimed_order_id.length > 64)) ||
      (claimed_category !== undefined &&
        claimed_category !== null &&
        !isFeedbackCategory(claimed_category)) ||
      (claimed_feedback_url !== undefined &&
        (typeof claimed_feedback_url !== 'string' || claimed_feedback_url.length > 2048))
    ) {
      res.status(400).json({ error: 'Valid invitation claims and authenticated customer identity are required.' });
      return;
    }

    const requester = ecommerceDb
      .prepare("SELECT id FROM users WHERE lower(email) = ? AND role = 'customer'")
      .get(requester_email.trim().toLowerCase()) as { id: number } | undefined;
    const validInvitationId =
      typeof invitation_id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        invitation_id
      );
    const invitation = requester && validInvitationId
      ? (ecommerceDb
          .prepare(
            `SELECT i.id, i.user_id, i.order_id, i.category, i.category_claim_required,
                    i.order_delivery_required,
                    i.status, i.approved_url, i.sent_at, i.expires_at,
                    o.user_id AS order_user_id, o.status AS order_status
             FROM feedback_invitations i
             LEFT JOIN orders o ON o.id = i.order_id
             WHERE i.id = ?`
          )
          .get(invitation_id) as
          | {
              id: string;
              user_id: number;
              order_id: string | null;
              category: FeedbackCategory;
              category_claim_required: number;
              order_delivery_required: number;
              status: string;
              approved_url: string;
              sent_at: string | null;
              expires_at: string;
              order_user_id: number | null;
              order_status: string | null;
            }
          | undefined)
      : undefined;

    const result = evaluateFeedbackInvitation({
      authenticatedUserId: requester?.id ?? null,
      invitation: invitation
        ? {
            invitationId: invitation.id,
            userId: invitation.user_id,
            orderId: invitation.order_id,
            orderUserId: invitation.order_user_id,
            orderStatus: invitation.order_status,
            category: invitation.category,
            categoryClaimRequired: Boolean(invitation.category_claim_required),
            orderDeliveryRequired: Boolean(invitation.order_delivery_required),
            status: invitation.status,
            approvedUrl: invitation.approved_url,
            sentAt: invitation.sent_at,
            expiresAt: invitation.expires_at,
          }
        : null,
      claimedOrderId: typeof claimed_order_id === 'string' ? claimed_order_id : null,
      claimedCategory: isFeedbackCategory(claimed_category) ? claimed_category : null,
      claimedFeedbackUrl:
        typeof claimed_feedback_url === 'string' ? claimed_feedback_url : null,
    });

    res.json(result);
  }
);

interAppVerifyRouter.post(
  '/verify-order',
  requireInterAppAuth,
  verifyOrderRateLimiter,
  (req, res) => {
    const {
      order_id,
      claimed_status,
      claimed_event,
      requester_email,
      requester_role,
      claimed_amount,
      claimed_currency,
      claimed_payment_status,
    } = req.body || {};

    if (
      typeof order_id !== 'string' ||
      !order_id.trim() ||
      typeof requester_email !== 'string' ||
      !requester_email.trim() ||
      (requester_role !== 'customer' && requester_role !== 'admin')
    ) {
      res.status(400).json({ error: 'order_id and authenticated requester identity are required.' });
      return;
    }

    const normalizedOrderId = order_id.trim().toUpperCase();
    const normalizedEmail = requester_email.trim().toLowerCase();
    const eventClaim =
      typeof claimed_event === 'string' && claimed_event.trim()
        ? claimed_event.trim().toUpperCase()
        : typeof claimed_status === 'string'
        ? claimed_status.trim().toUpperCase()
        : '';
    const paymentStatusClaim =
      claimed_payment_status === 'PENDING' ||
      claimed_payment_status === 'PAID' ||
      claimed_payment_status === 'REFUNDED'
        ? claimed_payment_status
        : null;

    const order = ecommerceDb
      .prepare('SELECT id, customer_email, status, payment_status, total_amount, updated_at FROM orders WHERE upper(id) = ?')
      .get(normalizedOrderId) as
      | { id: string; customer_email: string; status: OrderStatus; payment_status: 'PENDING' | 'PAID' | 'REFUNDED'; total_amount: number; updated_at: string }
      | undefined;

    if (!order) {
      logEcommerceSecurityEvent({
        actorEmail: normalizedEmail,
        eventType: 'VERIFY_ORDER_MISS',
        severity: 'INFO',
        details: `Inter-app verify-order lookup for ${normalizedOrderId} did not match an existing order.`,
        ipAddress: req.ip || '',
      });
      res.json({
        order_exists: false,
        order_found: false,
        ownership_mismatch: false,
        actual_status: null,
        status_matches: null,
        ownership_verified: false,
      });
      return;
    }

    const authorizedAdmin = requester_role === 'admin';
    const requesterOwnsOrder = order.customer_email.toLowerCase() === normalizedEmail;
    if (!authorizedAdmin && !requesterOwnsOrder) {
      logEcommerceSecurityEvent({
        actorEmail: normalizedEmail,
        eventType: 'VERIFY_ORDER_OWNERSHIP_MISMATCH',
        severity: 'WARN',
        details: `Inter-app verify-order request for existing order ${normalizedOrderId} came from a non-owner customer.`,
        ipAddress: req.ip || '',
      });
      res.json({
        order_exists: true,
        order_found: true,
        ownership_mismatch: true,
        actual_status: null,
        status_matches: null,
        ownership_verified: false,
      });
      return;
    }

    const history = ecommerceDb
      .prepare(
        'SELECT status, payment_status, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC'
      )
      .all(normalizedOrderId) as Array<{ status: string; payment_status: string; created_at: string }>;
    const emailHistory = ecommerceDb
      .prepare(
        'SELECT order_status AS status, created_at FROM email_logs WHERE order_id = ? ORDER BY created_at ASC'
      )
      .all(normalizedOrderId) as Array<{ status: string; created_at: string }>;
    const combinedHistory = [
      ...history,
      ...emailHistory.filter((entry) => !history.some((h) => h.status === entry.status)),
      { status: order.status, payment_status: order.payment_status, created_at: order.updated_at },
    ].filter((entry, index, list) => list.findIndex((candidate) => candidate.status === entry.status) === index);

    const claimEvaluation = evaluateOrderClaims({
      currentStatus: order.status,
      currentPaymentStatus: order.payment_status,
      totalAmount: order.total_amount,
      claimedEvent: eventClaim || null,
      claimedAmount: claimed_amount,
      claimedCurrency: claimed_currency,
      claimedPaymentStatus: paymentStatusClaim,
      statusHistory: combinedHistory,
    });
    const statusMatches = claimEvaluation.historicalEventMatch;
    const amountMatches = claimEvaluation.amountMatches;
    const paymentStatusMatches = claimEvaluation.paymentStatusMatches;

    logEcommerceSecurityEvent({
      actorEmail: normalizedEmail,
      eventType: 'VERIFY_ORDER_SUCCESS',
      severity: statusMatches === false ? 'WARN' : 'INFO',
      details: `Inter-app verify-order checked ${order.id}: actual=${order.status}, claimed=${eventClaim || 'none'}, matches=${String(statusMatches)}`,
      ipAddress: req.ip || '',
    });

    res.json({
      order_exists: true,
      order_found: true,
      ownership_mismatch: false,
      actual_status: order.status,
      status_matches: statusMatches,
      historical_event_match: statusMatches,
      ownership_verified: true,
      payment_status: order.payment_status,
      claimed_payment_status: paymentStatusClaim,
      payment_status_matches: paymentStatusMatches,
      total_amount: order.total_amount,
      currency: 'USD',
      amount_matches: amountMatches,
      historical_statuses: combinedHistory.map((entry) => ({
        status: entry.status,
        payment_status: 'payment_status' in entry ? entry.payment_status : null,
        timestamp: entry.created_at,
      })),
    });
  }
);

ecommerceRouter.use(returnsRefundsRouter);
interAppVerifyRouter.use(returnsRefundsVerifyRouter);
