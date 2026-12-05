import bcrypt from 'bcryptjs';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { env } from '../config/env.ts';
import { buildOrderTrackingUrl } from '../services/customerEmailLinks.ts';
import { migrateFeedbackSchema } from './feedbackSchema.ts';
import { migratePaymentInvoiceSchema } from './paymentInvoiceSchema.ts';
import { migrateReturnsRefundsSchema } from './returnsRefundsSchema.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'ecommerce.db');
export const ecommerceDb = new DatabaseSync(DB_PATH);

ecommerceDb.exec('PRAGMA journal_mode = WAL;');
ecommerceDb.exec('PRAGMA foreign_keys = ON;');

ecommerceDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
    address TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    price REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    description TEXT NOT NULL,
    specs_json TEXT NOT NULL DEFAULT '[]',
    image_url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    total_amount REAL NOT NULL,
    status TEXT NOT NULL CHECK(status IN (
      'ORDER_PLACED',
      'PAYMENT_CONFIRMED',
      'PROCESSING',
      'SHIPPED',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED'
    )),
    payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(payment_status IN ('PENDING', 'PAID', 'REFUNDED')),
    payment_method TEXT NOT NULL DEFAULT 'Card',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    unit_price REAL NOT NULL,
    quantity INTEGER NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT,
    user_id INTEGER,
    recipient_email TEXT NOT NULL,
    sender_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT NOT NULL,
    order_status TEXT NOT NULL,
    delivery_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    error_message TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    actor_email TEXT DEFAULT '',
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'INFO',
    details TEXT NOT NULL,
    ip_address TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

function migrateOrderStatusConstraint(): void {
  const schema = ecommerceDb
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
    .get() as { sql: string } | undefined;
  if (!schema?.sql || schema.sql.includes("'PROCESSING'")) return;

  ecommerceDb.exec('PRAGMA foreign_keys = OFF;');
  try {
    ecommerceDb.exec('BEGIN IMMEDIATE;');
    ecommerceDb.exec(`
      CREATE TABLE orders_with_processing (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        shipping_address TEXT NOT NULL,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL CHECK(status IN (
          'ORDER_PLACED',
          'PAYMENT_CONFIRMED',
          'PROCESSING',
          'SHIPPED',
          'OUT_FOR_DELIVERY',
          'DELIVERED',
          'CANCELLED'
        )),
        payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(payment_status IN ('PENDING', 'PAID', 'REFUNDED')),
        payment_method TEXT NOT NULL DEFAULT 'Card',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
      INSERT INTO orders_with_processing
        (id, user_id, customer_name, customer_email, shipping_address, total_amount, status,
         payment_status, payment_method, created_at, updated_at)
      SELECT id, user_id, customer_name, customer_email, shipping_address, total_amount, status,
             payment_status, payment_method, created_at, updated_at
      FROM orders;
      DROP TABLE orders;
      ALTER TABLE orders_with_processing RENAME TO orders;
      COMMIT;
    `);
  } catch (error) {
    ecommerceDb.exec('ROLLBACK;');
    throw error;
  } finally {
    ecommerceDb.exec('PRAGMA foreign_keys = ON;');
  }
}

migrateOrderStatusConstraint();

ecommerceDb.exec(`
  CREATE TABLE IF NOT EXISTS test_order_progressions (
    order_id TEXT PRIMARY KEY,
    expected_status TEXT NOT NULL,
    next_status TEXT NOT NULL CHECK(next_status IN ('PROCESSING', 'SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED')),
    scheduled_at INTEGER NOT NULL,
    interval_ms INTEGER NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );
`);

ecommerceDb.exec(`
  CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    status TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'PENDING',
    created_at TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );
`);

migrateFeedbackSchema(ecommerceDb);
migratePaymentInvoiceSchema(ecommerceDb);
migrateReturnsRefundsSchema(ecommerceDb);

function ensureEcommerceColumn(table: string, column: string, definition: string): void {
  const cols = ecommerceDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    ecommerceDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureEcommerceColumn('users', 'firebase_uid', 'TEXT');
ensureEcommerceColumn('users', 'photo_url', "TEXT DEFAULT ''");
ensureEcommerceColumn('users', 'auth_provider', "TEXT NOT NULL DEFAULT 'password'");
ecommerceDb.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_ecommerce_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL AND firebase_uid != ''"
);

export function seedEcommerceDatabase(): void {
  const now = new Date().toISOString();

  // 1. Provision or sync secure admin account from ECOMMERCE_ADMIN_PASSWORD env var
  const existingAdmin = ecommerceDb
    .prepare('SELECT id, password_hash, role FROM users WHERE email = ?')
    .get(env.ecommerceAdminEmail) as
    | { id: number; password_hash: string; role: 'customer' | 'admin' }
    | undefined;

  if (env.ecommerceAdminPassword) {
    if (env.ecommerceAdminPassword.length < 8) {
      console.warn(
        '[Kanso Goods] Notice: ECOMMERCE_ADMIN_PASSWORD is shorter than 8 characters. Syncing hash so admin login remains functional; consider updating to 8+ characters in AI Studio Secrets.'
      );
    }

    const needsUpdate =
      !existingAdmin ||
      existingAdmin.role !== 'admin' ||
      !existingAdmin.password_hash.startsWith('$2') ||
      !bcrypt.compareSync(env.ecommerceAdminPassword, existingAdmin.password_hash);

    if (needsUpdate) {
      const hash = bcrypt.hashSync(env.ecommerceAdminPassword, 10);
      if (existingAdmin) {
        ecommerceDb
          .prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?")
          .run(hash, existingAdmin.id);
        ecommerceDb
          .prepare(
            `INSERT INTO security_events (actor_user_id, actor_email, event_type, severity, details, ip_address, created_at)
             VALUES (?, ?, 'ADMIN_PASSWORD_UPDATED', 'INFO', 'E-Commerce administrator password synced from environment configuration.', 'localhost', ?)`
          )
          .run(existingAdmin.id, env.ecommerceAdminEmail, now);
      } else {
        ecommerceDb
          .prepare(
            `INSERT INTO users (name, email, password_hash, role, address, phone, created_at)
             VALUES (?, ?, ?, 'admin', ?, ?, ?)`
          )
          .run(
            'Store Operations Admin',
            env.ecommerceAdminEmail,
            hash,
            '420 Mercer Industrial Way, Seattle, WA 98109',
            '+1-206-555-0190',
            now
          );
      }
    }

    // Remove stale unconfigured placeholder admin rows from initial setup if another email is configured
    ecommerceDb
      .prepare(
        "DELETE FROM users WHERE role = 'admin' AND password_hash = '!PASSWORD_NOT_CONFIGURED' AND email != ?"
      )
      .run(env.ecommerceAdminEmail);
  } else if (!existingAdmin) {
    ecommerceDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, address, phone, created_at)
         VALUES (?, ?, '!PASSWORD_NOT_CONFIGURED', 'admin', ?, ?, ?)`
      )
      .run(
        'Store Operations Admin',
        env.ecommerceAdminEmail,
        '420 Mercer Industrial Way, Seattle, WA 98109',
        '+1-206-555-0190',
        now
      );
  }

  // 2. Seed initial products if catalog is empty
  const productCountRow = ecommerceDb
    .prepare('SELECT COUNT(*) as cnt FROM products')
    .get() as { cnt: number };

  if (productCountRow.cnt === 0) {
    const initialProducts = [
      {
        name: 'Kanso Studio Monitor Headphones',
        sku: 'KG-AUD-001',
        category: 'Audio',
        price: 329.0,
        stock: 24,
        description:
          'Closed-back wireless reference headphones machined from bead-blasted aluminum with memory-foam lambskin earpads and 40mm beryllium drivers.',
        specs: ['40mm Beryllium Dynamic Drivers', 'Active Hybrid Isolation', '42-Hour USB-C Battery', 'Machined Aluminum Yokes'],
        image_url: '/src/assets/images/product_studio_headphones_1794837524411.jpg',
      },
      {
        name: 'Kanso 65 Aluminum Mechanical Keyboard',
        sku: 'KG-KEY-002',
        category: 'Keyboards',
        price: 245.0,
        stock: 18,
        description:
          'Gasket-mounted 65% mechanical keyboard CNC-milled from a solid block of 6063 aluminum with dye-sublimated PBT keycaps and hot-swappable tactile switches.',
        specs: ['CNC 6063 Anodized Aluminum', 'Poron Gasket Mount', 'PBT Dye-Sub Keycaps', 'QMK / VIA Programmable'],
        image_url: '/src/assets/images/product_mechanical_keyboard_1794837525591.jpg',
      },
      {
        name: 'Atelier Brass Task Lamp',
        sku: 'KG-LGT-003',
        category: 'Lighting',
        price: 280.0,
        stock: 14,
        description:
          'Articulated architectural task lamp combining matte anodized aluminum arms with solid brushed brass friction joints and high-CRI warm LED optics.',
        specs: ['97+ CRI Flicker-Free LED', 'Solid Brushed Brass Joints', '2700K–4500K Stepless Dimming', 'Weighted Cast Base'],
        image_url: '/src/assets/images/product_desk_lamp_1794837526009.jpg',
      },
      {
        name: 'Aether Desktop DAC / Amplifier',
        sku: 'KG-AUD-004',
        category: 'Audio',
        price: 390.0,
        stock: 11,
        description:
          'Balanced Class-A desktop headphone amplifier and 32-bit DAC featuring a knurled stepped attenuator dial and ultra-low noise floor.',
        specs: ['32-bit / 768kHz PCM & DSD512', '4.4mm Balanced + 6.35mm Out', 'Discrete Class-A Output Stage', 'Brushed Alloy Chassis'],
        image_url: '/src/assets/images/product_dac_amplifier_1794837526235.jpg',
      },
      {
        name: 'Saddle Leather Laptop Folio',
        sku: 'KG-DSK-005',
        category: 'Deskware',
        price: 165.0,
        stock: 32,
        description:
          'Vegetable-tanned full-grain bridle leather sleeve lined with merino wool felt, paired with a machined solid brass rollerball pen.',
        specs: ['Fits 14" & 15" Notebooks', 'Full-Grain Vegetable-Tanned Leather', 'Merino Wool Interior Lining', 'Includes Machined Brass Pen'],
        image_url: '/src/assets/images/product_leather_folio_1794837526615.jpg',
      },
      {
        name: 'Studio Reference Desk Mat & Kit',
        sku: 'KG-DSK-006',
        category: 'Deskware',
        price: 95.0,
        stock: 40,
        description:
          'Architectural acoustic desk surface crafted from natural compressed felt and raw cork backing, sized for minimalist workstation layouts.',
        specs: ['900mm × 400mm × 4mm', 'Compressed Merino Felt', 'Natural Portuguese Cork Base', 'Anti-Fray Stitched Perimeter'],
        image_url: '/src/assets/images/hero_kanso_studio_1794837523838.jpg',
      },
    ];

    const insertProduct = ecommerceDb.prepare(
      `INSERT INTO products (name, sku, category, price, stock, description, specs_json, image_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const p of initialProducts) {
      insertProduct.run(
        p.name,
        p.sku,
        p.category,
        p.price,
        p.stock,
        p.description,
        JSON.stringify(p.specs),
        p.image_url,
        now,
        now
      );
    }
  }

  // 3. Seed one realistic sample customer & order if zero customers exist so testing is immediate
  const customerCountRow = ecommerceDb
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'customer'")
    .get() as { cnt: number };

  if (customerCountRow.cnt === 0) {
    const custHash = bcrypt.hashSync('CustomerPass!2026', 10);
    const res = ecommerceDb
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, address, phone, created_at)
         VALUES (?, ?, ?, 'customer', ?, ?, ?)`
      )
      .run(
        'Alex Rivera',
        'alex.rivera@example.com',
        custHash,
        '742 Evergreen Terrace, Suite 4B, Portland, OR 97205',
        '+1-503-555-0142',
        now
      );

    const customerId = Number(res.lastInsertRowid);
    const firstProduct = ecommerceDb
      .prepare('SELECT id, name, price FROM products ORDER BY id ASC LIMIT 1')
      .get() as { id: number; name: string; price: number } | undefined;

    if (firstProduct) {
      const sampleOrderId = 'ORD-KG-10482';
      ecommerceDb
        .prepare(
          `INSERT INTO orders (id, user_id, customer_name, customer_email, shipping_address, total_amount, status, payment_status, payment_method, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'SHIPPED', 'PAID', 'Simulated Card •••• 4242', ?, ?)`
        )
        .run(
          sampleOrderId,
          customerId,
          'Alex Rivera',
          'alex.rivera@example.com',
          '742 Evergreen Terrace, Suite 4B, Portland, OR 97205',
          firstProduct.price,
          now,
          now
        );

      ecommerceDb
        .prepare(
          `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
           VALUES (?, ?, ?, ?, 1)`
        )
        .run(sampleOrderId, firstProduct.id, firstProduct.name, firstProduct.price);

      const trackingUrl = buildOrderTrackingUrl(sampleOrderId);
      const sampleSubject = `Order ${sampleOrderId} Update: SHIPPED — Kanso Goods`;
      const sampleBodyText = [
        `Hello Alex Rivera,`,
        ``,
        `Your Kanso Goods order ${sampleOrderId} has been shipped and is on its way.`,
        ``,
        `Order Details:`,
        `- Item: ${firstProduct.name} (x1) — $${firstProduct.price.toFixed(2)}`,
        `- Total: $${firstProduct.price.toFixed(2)}`,
        `- Current Order Status: SHIPPED`,
        ``,
        `Track your order here: ${trackingUrl}`,
        ``,
        `Thank you for shopping with Kanso Goods.`,
      ].join('\n');

      ecommerceDb
        .prepare(
          `INSERT INTO email_logs (order_id, user_id, recipient_email, sender_email, subject, body_text, body_html, order_status, delivery_mode, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'SHIPPED', 'recorded_notification', 'LOGGED', ?)`
        )
        .run(
          sampleOrderId,
          customerId,
          'alex.rivera@example.com',
          'orders@kansogoods.com',
          sampleSubject,
          sampleBodyText,
          `<p>${sampleBodyText.replace(/\n/g, '<br/>')}</p>`,
          now
        );
    }
  }
}
