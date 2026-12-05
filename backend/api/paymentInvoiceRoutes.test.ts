import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('payment confirmation creates one atomic transaction and invoice and verifies their claims', () => {
  const projectRoot = process.cwd();
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'kanso-payment-invoice-'));
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const script = `
    (async () => {
      const path = await import('node:path');
      const { pathToFileURL } = await import('node:url');
      const root = ${JSON.stringify(projectRoot)};
      const importProject = (file) => import(pathToFileURL(path.join(root, file)).href);
      const express = (await importProject('node_modules/express/index.js')).default;
      const [{ ecommerceRouter, interAppVerifyRouter }, { ecommerceDb }, { signEcommerceToken }, { env }] =
        await Promise.all([
          importProject('backend/api/ecommerceRoutes.ts'),
          importProject('backend/database/ecommerceDb.ts'),
          importProject('backend/middleware/auth.ts'),
          importProject('backend/config/env.ts'),
        ]);
      const app = express();
      app.use(express.json());
      app.use('/api/ecommerce', ecommerceRouter);
      app.use('/api', interAppVerifyRouter);
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      try {
        const address = server.address();
        const commerceUrl = 'http://127.0.0.1:' + address.port + '/api/ecommerce';
        const apiUrl = 'http://127.0.0.1:' + address.port + '/api';
        const now = new Date().toISOString();
        const addUser = ecommerceDb.prepare(
          "INSERT INTO users (id, name, email, password_hash, role, address, phone, created_at) VALUES (?, ?, ?, '!test', 'customer', '', '', ?)"
        );
        addUser.run(101, 'Payment Customer', 'payment@example.test', now);
        addUser.run(102, 'Other Customer', 'other-payment@example.test', now);
        const addOrder = ecommerceDb.prepare(
          "INSERT INTO orders (id, user_id, customer_name, customer_email, shipping_address, total_amount, status, payment_status, payment_method, created_at, updated_at) VALUES (?, 101, 'Payment Customer', 'payment@example.test', 'Demo address', 42.5, 'ORDER_PLACED', 'PENDING', 'Card', ?, ?)"
        );
        addOrder.run('ORD-PAY-TEST-1', now, now);
        addOrder.run('ORD-PAY-ROLLBACK', now, now);
        ecommerceDb.prepare(
          "INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, 1, 'Test item', 42.5, 1)"
        ).run('ORD-PAY-TEST-1');
        ecommerceDb.prepare(
          "INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, 1, 'Test item', 42.5, 1)"
        ).run('ORD-PAY-ROLLBACK');

        const token = signEcommerceToken({
          id: 101,
          name: 'Payment Customer',
          email: 'payment@example.test',
          role: 'customer',
        });
        const pay = (orderId) =>
          fetch(commerceUrl + '/orders/' + orderId + '/pay', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: '{}',
          });
        const unauthorizedVerification = await fetch(apiUrl + '/verify-payment-invoice', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        if (unauthorizedVerification.status !== 401) {
          throw new Error('payment verification accepted a request without inter-app authentication');
        }
        const verify = (claims, requesterEmail = 'payment@example.test') =>
          fetch(apiUrl + '/verify-payment-invoice', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-Service-Api-Key': env.interAppApiKey,
            },
            body: JSON.stringify({
              ...claims,
              requester_email: requesterEmail,
              requester_role: 'customer',
            }),
          });

        ecommerceDb.exec(
          "CREATE TRIGGER fail_invoice_insert BEFORE INSERT ON invoices BEGIN SELECT RAISE(ABORT, 'test invoice insert failure'); END"
        );
        const failedPayment = await pay('ORD-PAY-ROLLBACK');
        if (failedPayment.status !== 500) throw new Error('invoice write failure was not reported');
        const rollbackOrder = ecommerceDb.prepare(
          "SELECT status, payment_status FROM orders WHERE id = 'ORD-PAY-ROLLBACK'"
        ).get();
        const rollbackTransactions = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM payment_transactions WHERE order_id = 'ORD-PAY-ROLLBACK'"
        ).get().count;
        const rollbackInvoices = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM invoices WHERE order_id = 'ORD-PAY-ROLLBACK'"
        ).get().count;
        const rollbackHistory = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = 'ORD-PAY-ROLLBACK'"
        ).get().count;
        if (
          rollbackOrder.status !== 'ORDER_PLACED' ||
          rollbackOrder.payment_status !== 'PENDING' ||
          rollbackTransactions !== 0 ||
          rollbackInvoices !== 0 ||
          rollbackHistory !== 0
        ) {
          throw new Error('invoice insertion failure did not roll back all payment state');
        }
        ecommerceDb.exec('DROP TRIGGER fail_invoice_insert');

        const paymentResponse = await pay('ORD-PAY-TEST-1');
        if (paymentResponse.status !== 200) throw new Error('valid simulated payment failed');
        const paymentBody = await paymentResponse.json();
        const payment = paymentBody.payment;
        if (
          !payment.transaction_reference ||
          !payment.invoice_number ||
          payment.status !== 'PAID' ||
          payment.currency !== 'USD' ||
          payment.simulated !== true
        ) {
          throw new Error('payment response omitted the generated transaction or invoice');
        }
        const transactionCount = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM payment_transactions WHERE order_id = 'ORD-PAY-TEST-1'"
        ).get().count;
        const invoiceCount = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM invoices WHERE order_id = 'ORD-PAY-TEST-1'"
        ).get().count;
        if (transactionCount !== 1 || invoiceCount !== 1) {
          throw new Error('payment did not create exactly one transaction and invoice');
        }
        const paidOrder = ecommerceDb.prepare(
          "SELECT status, payment_status FROM orders WHERE id = 'ORD-PAY-TEST-1'"
        ).get();
        const statusHistory = ecommerceDb.prepare(
          "SELECT status, payment_status FROM order_status_history WHERE order_id = 'ORD-PAY-TEST-1'"
        ).all();
        if (
          paidOrder.status !== 'PAYMENT_CONFIRMED' ||
          paidOrder.payment_status !== 'PAID' ||
          statusHistory.length !== 1 ||
          statusHistory[0].status !== 'PAYMENT_CONFIRMED' ||
          statusHistory[0].payment_status !== 'PAID'
        ) {
          throw new Error('payment order status and history were not committed with the records');
        }
        const emailLog = ecommerceDb.prepare(
          "SELECT body_text, order_status FROM email_logs WHERE order_id = 'ORD-PAY-TEST-1' ORDER BY id DESC LIMIT 1"
        ).get();
        for (const expected of [
          payment.transaction_reference,
          payment.invoice_number,
          'Payment Status: PAID',
          'Payment Mode: SIMULATED (prototype only; no bank or payment gateway was used)',
          'Amount: USD 42.50',
          'Invoice Date: ' + payment.invoice_date,
        ]) {
          if (!emailLog.body_text.includes(expected)) {
            throw new Error('payment confirmation email omitted ' + expected);
          }
        }
        if (
          emailLog.order_status !== 'PAYMENT_CONFIRMED' ||
          paymentBody.email_notification.delivered !== false
        ) {
          throw new Error('payment confirmation email did not use the existing order notification');
        }

        const duplicate = await pay('ORD-PAY-TEST-1');
        if (duplicate.status !== 400) throw new Error('duplicate payment was not rejected');
        if (
          ecommerceDb.prepare(
            "SELECT COUNT(*) AS count FROM payment_transactions WHERE order_id = 'ORD-PAY-TEST-1'"
          ).get().count !== 1 ||
          ecommerceDb.prepare(
            "SELECT COUNT(*) AS count FROM invoices WHERE order_id = 'ORD-PAY-TEST-1'"
          ).get().count !== 1
        ) {
          throw new Error('duplicate payment created additional transaction or invoice records');
        }
        if (
          ecommerceDb.prepare(
            "SELECT COUNT(*) AS count FROM email_logs WHERE order_id = 'ORD-PAY-TEST-1'"
          ).get().count !== 1
        ) {
          throw new Error('duplicate payment generated an additional order notification email');
        }

        const validClaims = {
          transaction_reference: payment.transaction_reference,
          invoice_number: payment.invoice_number,
          order_id: 'ORD-PAY-TEST-1',
          claimed_amount: 42.5,
          claimed_currency: 'USD',
          claimed_payment_status: 'PAID',
          claimed_invoice_date: payment.invoice_date,
        };
        const validResponse = await verify(validClaims);
        const validResult = await validResponse.json();
        if (
          validResponse.status !== 200 ||
          !validResult.api_available ||
          !validResult.transaction_found ||
          !validResult.invoice_found ||
          !validResult.records_match ||
          !validResult.order_found ||
          !validResult.customer_ownership_verified ||
          !validResult.amount_matches ||
          !validResult.currency_matches ||
          !validResult.transaction_paid ||
          !validResult.invoice_status_valid ||
          !validResult.invoice_date_matches
        ) {
          throw new Error('valid payment and invoice verification failed');
        }

        const wrongTransaction = await verify({
          ...validClaims,
          transaction_reference: 'KG-TXN-NOT-REAL',
        });
        if ((await wrongTransaction.json()).transaction_found) {
          throw new Error('incorrect transaction reference was accepted');
        }
        const wrongInvoice = await verify({
          ...validClaims,
          invoice_number: 'KG-INV-NOT-REAL',
        });
        if ((await wrongInvoice.json()).invoice_found) {
          throw new Error('incorrect invoice number was accepted');
        }
        const wrongOrder = await verify({ ...validClaims, order_id: 'ORD-PAY-OTHER' });
        if ((await wrongOrder.json()).order_found) {
          throw new Error('payment and invoice records were accepted for a different order');
        }
        const wrongAmount = await verify({ ...validClaims, claimed_amount: 42.51 });
        if ((await wrongAmount.json()).amount_matches) {
          throw new Error('incorrect claimed amount was accepted');
        }
        const wrongCurrency = await verify({ ...validClaims, claimed_currency: 'EUR' });
        if ((await wrongCurrency.json()).currency_matches) {
          throw new Error('incorrect claimed currency was accepted');
        }
        const missingClaims = await verify({
          transaction_reference: null,
          invoice_number: null,
          order_id: null,
          claimed_amount: null,
          claimed_currency: null,
          claimed_payment_status: null,
          claimed_invoice_date: null,
        });
        const missingResult = await missingClaims.json();
        if (missingResult.transaction_found || missingResult.invoice_found || missingResult.order_found) {
          throw new Error('missing payment or invoice identifiers were accepted');
        }
        const otherCustomer = await verify(validClaims, 'other-payment@example.test');
        const otherCustomerResult = await otherCustomer.json();
        if (
          otherCustomerResult.customer_ownership_verified ||
          otherCustomerResult.transaction_found ||
          otherCustomerResult.invoice_found
        ) {
          throw new Error('another customer learned or verified the payment records');
        }

        ecommerceDb.prepare(
          "UPDATE payment_transactions SET status = 'PENDING' WHERE order_id = 'ORD-PAY-TEST-1'"
        ).run();
        const unpaid = await verify(validClaims);
        if ((await unpaid.json()).transaction_paid) {
          throw new Error('unpaid transaction was accepted');
        }
        ecommerceDb.prepare(
          "UPDATE payment_transactions SET status = 'REFUNDED' WHERE order_id = 'ORD-PAY-TEST-1'"
        ).run();
        const refunded = await verify(validClaims);
        if ((await refunded.json()).transaction_paid) {
          throw new Error('refunded transaction was accepted as paid');
        }
        ecommerceDb.prepare(
          "UPDATE payment_transactions SET status = 'PAID' WHERE order_id = 'ORD-PAY-TEST-1'"
        ).run();
        ecommerceDb.prepare(
          "UPDATE orders SET payment_status = 'REFUNDED' WHERE id = 'ORD-PAY-TEST-1'"
        ).run();
        const refundedOrder = await verify(validClaims);
        if ((await refundedOrder.json()).transaction_paid) {
          throw new Error('paid transaction was accepted after its order was refunded');
        }
        ecommerceDb.prepare(
          "UPDATE orders SET payment_status = 'PAID' WHERE id = 'ORD-PAY-TEST-1'"
        ).run();
        ecommerceDb.prepare(
          "UPDATE invoices SET status = 'VOID' WHERE order_id = 'ORD-PAY-TEST-1'"
        ).run();
        const voidInvoice = await verify(validClaims);
        if ((await voidInvoice.json()).invoice_status_valid) {
          throw new Error('void invoice was accepted as valid');
        }

        const { verifyPaymentInvoiceViaEcommerceApi } = await importProject(
          'backend/services/decisionEngine.ts'
        );
        const unavailable = await verifyPaymentInvoiceViaEcommerceApi(
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          'payment@example.test',
          'customer',
          async () => new Response('', { status: 503 })
        );
        if (unavailable.api_available) {
          throw new Error('unavailable payment verification API was treated as available');
        }
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    })().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  `;

  try {
    execFileSync(process.execPath, [tsxCli, '--eval', script], {
      cwd: temporaryDirectory,
      env: {
        ...process.env,
        INTER_APP_API_KEY: 'payment-invoice-test-service-key',
        SMTP_HOST: '',
        SMTP_PORT: '',
        SMTP_USER: '',
        SMTP_PASS: '',
        SMTP_FROM: '',
      },
      stdio: 'pipe',
      timeout: 30_000,
    });
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
