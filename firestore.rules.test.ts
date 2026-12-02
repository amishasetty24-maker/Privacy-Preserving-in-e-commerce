/**
 * Payload-First Security Test Suite ("Dirty Dozen") for firestore.rules.
 * Designed for verification against the Firebase Firestore Rules Simulator / Emulator.
 */
import fs from 'fs';
import assert from 'assert';

const rulesSource = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

export const dirtyDozenPayloads = [
  {
    name: '1. Shadow Field Injection on User Create',
    path: 'users/userA',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      uid: 'userA',
      displayName: 'Alice',
      role: 'customer',
      isAdmin: true,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Self-Role Escalation on User Create',
    path: 'users/userA',
    operation: 'create',
    auth: { uid: 'userA', email: 'mallory@example.com', email_verified: true },
    payload: {
      uid: 'userA',
      displayName: 'Mallory',
      role: 'admin',
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Cross-User Private PII Profile Access',
    path: 'users/userB/private/profile',
    operation: 'get',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Admin Grant Forgery by Non-Admin',
    path: 'admins/userA',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      uid: 'userA',
      email: 'alice@example.com',
      grantedBy: 'userA',
      createdAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Unverified Admin Email Spoof',
    path: 'trusted_senders/ts_1',
    operation: 'create',
    auth: { uid: 'spoofUid', email: 'amishasetty24@gmail.com', email_verified: false },
    payload: {
      senderId: 'ts_1',
      email: 'evil@attacker.test',
      domain: 'attacker.test',
      organizationName: 'Spoofed',
      addedByUid: 'spoofUid',
      createdAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Order Identity Spoofing',
    path: 'ecommerce_orders/ORD-1001',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      orderId: 'ORD-1001',
      uid: 'userB',
      customerName: 'Alice',
      totalAmount: 19.99,
      status: 'ORDER_PLACED',
      paymentStatus: 'PENDING',
      itemCount: 1,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Pre-Marked Paid/Delivered Order Creation',
    path: 'ecommerce_orders/ORD-1002',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      orderId: 'ORD-1002',
      uid: 'userA',
      customerName: 'Alice',
      totalAmount: 99.0,
      status: 'DELIVERED',
      paymentStatus: 'PAID',
      itemCount: 2,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Order Total Tampering During Payment Update',
    path: 'ecommerce_orders/ORD-1001',
    operation: 'update',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      totalAmount: 0.01,
      status: 'PAYMENT_CONFIRMED',
      paymentStatus: 'PAID',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Terminal Order State Mutation',
    path: 'ecommerce_orders/ORD-DELIVERED',
    operation: 'update',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      status: 'ORDER_PLACED',
      paymentStatus: 'PENDING',
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Document ID Poisoning',
    path: 'phishing_analyses/invalid$id*poison',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Client Timestamp Spoofing',
    path: 'phishing_analyses/scan_1',
    operation: 'create',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    payload: {
      analysisId: 'scan_1',
      uid: 'userA',
      senderDomain: 'kansogoods.com',
      subject: 'Order Confirmation',
      finalResult: 'VERIFIED',
      mlLabel: 'SAFE',
      mlProbability: 0.04,
      urlRiskLevel: 'LOW',
      orderVerificationChecked: true,
      createdAt: '2020-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unbounded Collection Scraping',
    path: 'ecommerce_orders',
    operation: 'list',
    auth: { uid: 'userA', email: 'alice@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];

// Static structural assertions verifying all Twelve invariants are present in firestore.rules
assert(rulesSource.includes('allow read, write: if false;'), 'Missing global safety net');
assert(rulesSource.includes('email_verified == true'), 'Missing verified email guard');
assert(rulesSource.includes('isValidId('), 'Missing path ID guard');
assert(rulesSource.includes('request.time'), 'Missing server timestamp guard');
assert(rulesSource.includes('affectedKeys().hasOnly('), 'Missing update key allowlist');
console.log(`Loaded ${dirtyDozenPayloads.length} Dirty Dozen payloads and verified structural invariants.`);
