import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTHORIZED_KANSO_SENDER,
  classifyEmailEvidence,
  detectContentRiskIndicators,
  type ClassificationEvidence,
} from './classification.ts';
import { parseEmlBuffer, parseRawEmailText } from './emailAnalyzerService.ts';
import { evaluateOrderClaims } from './orderVerification.ts';

function validEvidence(): ClassificationEvidence {
  return {
    senderEmail: AUTHORIZED_KANSO_SENDER,
    authentication: {
      originalHeadersAvailable: true,
      authenticationResultsAvailable: true,
      spf: 'PASS',
      dkim: 'PASS',
      dmarc: 'PASS',
      headerFromAlignment: 'PASS',
    },
    order: {
      orderId: 'ORD-KG-99263',
      apiAvailable: true,
      orderFound: true,
      ownershipMismatch: false,
      ownershipVerified: true,
      claimedEvent: 'PAYMENT_CONFIRMED',
      actualStatus: 'PAYMENT_CONFIRMED',
      historicalEventMatch: true,
      claimedAmount: 280,
      amountMatches: true,
      claimedPaymentStatus: 'PAID',
      paymentStatusMatches: true,
    },
    urlRisk: 'SAFE',
    contentRiskIndicators: [],
    mlPrediction: 'LEGITIMATE',
    mlProbability: 0.01,
    mlThreshold: 0.27,
  };
}

function validPaymentInvoiceEvidence(): ClassificationEvidence {
  const evidence = validEvidence();
  evidence.communicationCategory = 'PAYMENTS_AND_INVOICES';
  evidence.paymentInvoice = {
    apiAvailable: true,
    transactionFound: true,
    invoiceFound: true,
    transactionReferenceMatches: true,
    invoiceNumberMatches: true,
    recordsMatch: true,
    orderFound: true,
    customerOwnershipVerified: true,
    amountMatches: true,
    currencyMatches: true,
    transactionStatus: 'PAID',
    transactionPaid: true,
    claimedPaymentStatusMatches: true,
    invoiceStatus: 'ISSUED',
    invoiceStatusValid: true,
    invoiceDateMatches: true,
  };
  return evidence;
}

function validReturnsRefundsEvidence(): ClassificationEvidence {
  const evidence = validEvidence();
  evidence.communicationCategory = 'RETURNS_AND_REFUNDS';
  evidence.returnsRefunds = {
    apiAvailable: true,
    verified: true,
    returnRequestFound: true,
    returnRequestIdMatches: true,
    orderOwnershipVerified: true,
    customerOwnershipVerified: true,
    recipientEmailMatches: true,
    returnStatus: 'APPROVED',
    returnStatusMatches: true,
    refundRequired: false,
    refundReferenceFound: false,
    refundReferenceVerified: true,
    refundAmountMatches: true,
    refundCurrencyMatches: true,
    refundStatus: null,
    refundStatusMatches: true,
    originalTransactionReferenceVerified: true,
    refundableBalanceValid: true,
  };
  return evidence;
}

test('TEST 1: genuine official message with matching order and authentication is VERIFIED', () => {
  assert.equal(AUTHORIZED_KANSO_SENDER, 'dasrameshdas1234@gmail.com');
  const evidence = validEvidence();
  evidence.senderEmail = ' DasRameshDas1234@GMAIL.COM ';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'VERIFIED');
});

test('TEST 2: lookalike sender is UNVERIFIED despite genuine order details', () => {
  const evidence = validEvidence();
  evidence.senderEmail = 'dasrameshdass1234@gmail.com';
  evidence.order.amountMatches = true;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'UNVERIFIED');
});

test('TEST 3: a different sender cannot be authenticated by matching order details', () => {
  const evidence = validEvidence();
  evidence.senderEmail = 'attacker@gmail.com';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'UNVERIFIED');
});

test('TEST 4: unsupported cancellation claim from the exact sender is SUSPICIOUS', () => {
  const evidence = validEvidence();
  evidence.order.claimedEvent = 'CANCELLED';
  evidence.order.historicalEventMatch = evaluateOrderClaims({
    currentStatus: 'PAYMENT_CONFIRMED',
    currentPaymentStatus: 'PAID',
    totalAmount: 280,
    claimedEvent: evidence.order.claimedEvent,
    claimedAmount: 280,
    claimedCurrency: 'USD',
    claimedPaymentStatus: 'PAID',
    statusHistory: [{ status: 'PAYMENT_CONFIRMED', payment_status: 'PAID' }],
  }).historicalEventMatch;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('TEST 5: suspicious URL from the exact sender is SUSPICIOUS', () => {
  const evidence = validEvidence();
  evidence.urlRisk = 'DANGEROUS';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('TEST 6: exact visible sender without original authentication headers is SUSPICIOUS', () => {
  const evidence = validEvidence();
  evidence.authentication = {
    originalHeadersAvailable: false,
    authenticationResultsAvailable: false,
    spf: 'NOT_AVAILABLE',
    dkim: 'NOT_AVAILABLE',
    dmarc: 'NOT_AVAILABLE',
    headerFromAlignment: 'NOT_AVAILABLE',
  };
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('TEST 7: an authenticated historical SHIPPED event remains valid after DELIVERED', () => {
  const evidence = validEvidence();
  evidence.order.claimedEvent = 'SHIPPED';
  evidence.order.actualStatus = 'DELIVERED';
  evidence.order.historicalEventMatch = evaluateOrderClaims({
    currentStatus: 'DELIVERED',
    currentPaymentStatus: 'PAID',
    totalAmount: 280,
    claimedEvent: 'SHIPPED',
    claimedAmount: 280,
    claimedCurrency: 'USD',
    claimedPaymentStatus: 'PAID',
    statusHistory: [
      { status: 'PAYMENT_CONFIRMED', payment_status: 'PAID' },
      { status: 'SHIPPED', payment_status: 'PAID' },
      { status: 'DELIVERED', payment_status: 'PAID' },
    ],
  }).historicalEventMatch;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'VERIFIED');
});

test('TEST 8: unauthorized sender remains UNVERIFIED with matching order, amount, product, and status', () => {
  const evidence = validEvidence();
  evidence.senderEmail = 'attacker@gmail.com';
  evidence.order.claimedEvent = 'PAYMENT_CONFIRMED';
  evidence.order.amountMatches = true;
  evidence.order.historicalEventMatch = true;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'UNVERIFIED');
});

test('TEST 9: exact sender with DKIM failure is SUSPICIOUS, not UNVERIFIED', () => {
  const evidence = validEvidence();
  evidence.authentication.dkim = 'FAIL';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('exact sender with failed Header From alignment is SUSPICIOUS', () => {
  const evidence = validEvidence();
  evidence.authentication.headerFromAlignment = 'FAIL';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('TEST 10: exact sender claiming an unknown order is SUSPICIOUS', () => {
  const evidence = validEvidence();
  evidence.order.orderId = 'ORD-KG-UNKNOWN';
  evidence.order.orderFound = false;
  evidence.order.ownershipVerified = false;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
  assert.match(classifyEmailEvidence(evidence).explanation, /could not be verified/);
});

test('a different account owner cannot be treated as a verified order match', () => {
  const evidence = validEvidence();
  evidence.order.ownershipMismatch = true;
  evidence.order.ownershipVerified = false;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('ML risk remains visible without independently overriding otherwise valid evidence', () => {
  const evidence = validEvidence();
  evidence.mlPrediction = 'PHISHING';
  evidence.mlProbability = 0.91;
  const decision = classifyEmailEvidence(evidence);
  assert.equal(decision.finalResult, 'VERIFIED');
  assert.ok(decision.reasons.some((reason) => reason.includes('91.0%')));
});

test('credential requests are exposed as content risk without flagging a clear warning against sharing passwords', () => {
  assert.equal(
    detectContentRiskIndicators('Enter your password and one-time code to keep the order.').length,
    1
  );
  assert.equal(
    detectContentRiskIndicators('We will never ask for your password or one-time code by email.').length,
    0
  );
});

test('pasted email and .eml parsing expose the same reported authentication evidence', async () => {
  const message = [
    `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>`,
    'To: customer@example.com',
    'Subject: Payment confirmed for ORD-KG-99263',
    'Received: by mx.example.test',
    'Authentication-Results: mx.example.test; spf=pass; dkim=pass; dmarc=pass; header.from=gmail.com',
    '',
    'Payment confirmed for order ORD-KG-99263. Total Amount: $280.00',
  ].join('\r\n');

  const pasted = parseRawEmailText(message);
  const uploaded = await parseEmlBuffer(Buffer.from(message));
  for (const parsed of [pasted, uploaded]) {
    assert.equal(parsed.senderEmail, AUTHORIZED_KANSO_SENDER);
    assert.equal(parsed.originalHeadersAvailable, true);
    assert.equal(parsed.authenticationResultsAvailable, true);
    assert.equal(parsed.headerFromAlignment, 'PASS');
    assert.equal(parsed.spf, 'PASS');
    assert.equal(parsed.dkim, 'PASS');
    assert.equal(parsed.dmarc, 'PASS');
  }
});

test('a pasted From line without authentication headers does not imply authentication', () => {
  const parsed = parseRawEmailText(
    `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>\nSubject: Payment confirmed\n\nPayment confirmed for order ORD-KG-99263`
  );
  assert.equal(parsed.senderEmail, AUTHORIZED_KANSO_SENDER);
  assert.equal(parsed.originalHeadersAvailable, false);
  assert.equal(parsed.spf, 'NOT_AVAILABLE');
  assert.equal(parsed.dkim, 'NOT_AVAILABLE');
  assert.equal(parsed.dmarc, 'NOT_AVAILABLE');
});

test('multiple From headers cannot be collapsed into an authorized sender', () => {
  const parsed = parseRawEmailText(
    `From: attacker@gmail.com\nFrom: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>\n\nOrder ORD-KG-99263`
  );
  assert.equal(parsed.senderEmail, '');
});

test('payment and exact cents/currency claims are checked against order history and totals', () => {
  const matching = evaluateOrderClaims({
    currentStatus: 'DELIVERED',
    currentPaymentStatus: 'REFUNDED',
    totalAmount: 280,
    claimedEvent: 'SHIPPED',
    claimedAmount: 280,
    claimedCurrency: 'USD',
    claimedPaymentStatus: 'PAID',
    statusHistory: [
      { status: 'SHIPPED', payment_status: 'PAID' },
      { status: 'CANCELLED', payment_status: 'REFUNDED' },
    ],
  });
  assert.equal(matching.historicalEventMatch, true);
  assert.equal(matching.amountMatches, true);
  assert.equal(matching.paymentStatusMatches, true);

  const mismatching = evaluateOrderClaims({
    currentStatus: 'PAYMENT_CONFIRMED',
    currentPaymentStatus: 'PAID',
    totalAmount: 280,
    claimedEvent: 'PAYMENT_CONFIRMED',
    claimedAmount: 282.8,
    claimedCurrency: 'EUR',
    claimedPaymentStatus: 'REFUNDED',
    statusHistory: [{ status: 'PAYMENT_CONFIRMED', payment_status: 'PAID' }],
  });
  assert.equal(mismatching.amountMatches, false);
  assert.equal(mismatching.paymentStatusMatches, false);
});

test('pasted and uploaded payment invoice emails extract identifiers and claims', async () => {
  const message = [
      `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>`,
      'To: customer@example.test',
      'Subject: Kanso Goods payment receipt for ORD-KG-99263',
      'Received: by mx.example.test',
      'Authentication-Results: mx.example.test; spf=pass; dkim=pass; dmarc=pass; header.from=gmail.com',
      '',
      'Transaction Reference: KG-TXN-0123456789',
      'Invoice Number: KG-INV-20260101-ABCD1234',
      'Order ID: ORD-KG-99263',
      'Amount: USD 280.00',
      'Payment Status: PAID',
      'Invoice Date: 2026-01-01',
    ].join('\r\n');
  const parsedEmails = [
    parseRawEmailText(message),
    await parseEmlBuffer(Buffer.from(message)),
  ];

  for (const parsed of parsedEmails) {
    assert.equal(parsed.communicationCategory, 'PAYMENTS_AND_INVOICES');
    assert.equal(parsed.transactionReference, 'KG-TXN-0123456789');
    assert.equal(parsed.invoiceNumber, 'KG-INV-20260101-ABCD1234');
    assert.equal(parsed.orderId, 'ORD-KG-99263');
    assert.equal(parsed.claimedAmount, 280);
    assert.equal(parsed.claimedCurrency, 'USD');
    assert.equal(parsed.claimedPaymentStatus, 'PAID');
    assert.equal(parsed.invoiceDate, '2026-01-01');
  }
});

test('ordinary order emails with a payment status are not categorized as invoices', () => {
  const parsed = parseRawEmailText(
    [
      'Subject: Order ORD-KG-99263 status update',
      '',
      'Order ID: ORD-KG-99263',
      'Current Order Status: PAYMENT_CONFIRMED',
      'Total Amount: $280.00',
    ].join('\n')
  );
  assert.equal(parsed.communicationCategory, 'ORDER_AND_DELIVERY');
});

test('valid category-specific payment and invoice evidence can be VERIFIED', () => {
  assert.equal(classifyEmailEvidence(validPaymentInvoiceEvidence()).finalResult, 'VERIFIED');
});

test('missing payment or invoice verification evidence cannot be VERIFIED', () => {
  const evidence = validPaymentInvoiceEvidence();
  evidence.paymentInvoice!.apiAvailable = false;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('mismatched transaction ownership, amount, or invoice status is SUSPICIOUS', () => {
  const evidence = validPaymentInvoiceEvidence();
  evidence.paymentInvoice!.customerOwnershipVerified = false;
  evidence.paymentInvoice!.amountMatches = false;
  evidence.paymentInvoice!.invoiceStatusValid = false;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('exact sender mismatch remains UNVERIFIED for payment and invoice messages', () => {
  const evidence = validPaymentInvoiceEvidence();
  evidence.senderEmail = 'dasrameshdass1234@gmail.com';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'UNVERIFIED');
});

test('return and refund emails extract stored-record claims without falling into payment classification', async () => {
  const message = [
    `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>`,
    'To: customer@example.test',
    'Subject: Simulated refund completed for ORD-KG-99263',
    'Received: by mx.example.test',
    'Authentication-Results: mx.example.test; spf=pass; dkim=pass; dmarc=pass; header.from=gmail.com',
    '',
    'Order ID: ORD-KG-99263',
    'Return Request ID: 18c6f7a2-c09c-4a81-b784-25eec9d57f7b',
    'Return Status: REFUNDED',
    'Return Reason: Product arrived damaged',
    'Refund Reference: KG-REF-2B99C413ABCD45E7',
    'Refund Amount: USD 12.50',
    'Refund Status: COMPLETED',
    'Original Transaction Reference: KG-TXN-0123456789',
  ].join('\r\n');
  const parsedEmails = [parseRawEmailText(message), await parseEmlBuffer(Buffer.from(message))];
  for (const parsed of parsedEmails) {
    assert.equal(parsed.communicationCategory, 'RETURNS_AND_REFUNDS');
    assert.equal(parsed.returnRequestId, '18C6F7A2-C09C-4A81-B784-25EEC9D57F7B');
    assert.equal(parsed.refundReference, 'KG-REF-2B99C413ABCD45E7');
    assert.equal(parsed.claimedReturnStatus, 'REFUNDED');
    assert.equal(parsed.claimedRefundStatus, 'COMPLETED');
    assert.equal(parsed.claimedRefundAmount, 12.5);
    assert.equal(parsed.claimedRefundCurrency, 'USD');
    assert.equal(parsed.claimedReturnReason, 'Product arrived damaged');
    assert.equal(parsed.transactionReference, 'KG-TXN-0123456789');
    assert.equal(parsed.refundClaimed, true);
  }
});

test('ordinary payment and order messages are not detected as return or refund communications', () => {
  const payment = parseRawEmailText(
    'Subject: Payment confirmed\n\nTransaction Reference: KG-TXN-0123456789\nInvoice Number: KG-INV-12345\nPayment Status: PAID'
  );
  const order = parseRawEmailText(
    'Subject: Order ORD-KG-99263 delivered\n\nOrder ID: ORD-KG-99263\nCurrent Order Status: DELIVERED'
  );
  assert.equal(payment.communicationCategory, 'PAYMENTS_AND_INVOICES');
  assert.equal(order.communicationCategory, 'ORDER_AND_DELIVERY');
});

test('return messages missing their return-request ID remain unverified', () => {
  const parsed = parseRawEmailText(
    'Subject: Return request update\n\nOrder ID: ORD-KG-99263\nReturn Status: REQUESTED'
  );
  assert.equal(parsed.communicationCategory, 'RETURNS_AND_REFUNDS');
  assert.equal(parsed.returnRequestId, null);
  const evidence = validReturnsRefundsEvidence();
  evidence.returnsRefunds!.returnRequestFound = false;
  evidence.returnsRefunds!.returnRequestIdMatches = false;
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'SUSPICIOUS');
});

test('valid return evidence can be VERIFIED and missing required return evidence cannot', () => {
  assert.equal(classifyEmailEvidence(validReturnsRefundsEvidence()).finalResult, 'VERIFIED');
  const missing = validReturnsRefundsEvidence();
  missing.returnsRefunds!.returnRequestIdMatches = false;
  assert.equal(classifyEmailEvidence(missing).finalResult, 'SUSPICIOUS');
  const refundClaim = validReturnsRefundsEvidence();
  refundClaim.returnsRefunds!.refundRequired = true;
  refundClaim.returnsRefunds!.refundReferenceVerified = false;
  assert.equal(classifyEmailEvidence(refundClaim).finalResult, 'SUSPICIOUS');
});

test('exact sender mismatch remains UNVERIFIED for return and refund messages', () => {
  const evidence = validReturnsRefundsEvidence();
  evidence.senderEmail = 'dasrameshdass1234@gmail.com';
  assert.equal(classifyEmailEvidence(evidence).finalResult, 'UNVERIFIED');
});
