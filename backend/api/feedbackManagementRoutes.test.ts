import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

test('feedback routes enforce admin/customer access and preserve delivery-only notifications', () => {
  const projectRoot = process.cwd();
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'kanso-feedback-routes-'));
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const script = `
    (async () => {
      const path = await import('node:path');
      const { pathToFileURL } = await import('node:url');
      const root = ${JSON.stringify(projectRoot)};
      const importProject = (file) => import(pathToFileURL(path.join(root, file)).href);
      const express = (await importProject('node_modules/express/index.js')).default;
      const [{ ecommerceRouter }, { ecommerceDb }, { signEcommerceToken }] = await Promise.all([
        importProject('backend/api/ecommerceRoutes.ts'),
        importProject('backend/database/ecommerceDb.ts'),
        importProject('backend/middleware/auth.ts'),
      ]);
      const app = express();
      app.use(express.json());
      app.use('/api/ecommerce', ecommerceRouter);
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      try {
        const address = server.address();
        const baseUrl = 'http://127.0.0.1:' + address.port + '/api/ecommerce';
        const now = new Date().toISOString();
        ecommerceDb.prepare(
          "INSERT INTO users (id, name, email, password_hash, role, address, phone, created_at) VALUES (?, ?, ?, ?, ?, '', '', ?)"
        ).run(101, 'Feedback Customer', 'feedback@example.test', '!test', 'customer', now);
        ecommerceDb.prepare(
          "INSERT INTO users (id, name, email, password_hash, role, address, phone, created_at) VALUES (?, ?, ?, ?, ?, '', '', ?)"
        ).run(102, 'Other Customer', 'other@example.test', '!test', 'customer', now);
        ecommerceDb.prepare(
          "INSERT INTO users (id, name, email, password_hash, role, address, phone, created_at) VALUES (?, ?, ?, ?, ?, '', '', ?)"
        ).run(900, 'Admin', 'admin@example.test', '!test', 'admin', now);
        ecommerceDb.prepare(
          "INSERT INTO orders (id, user_id, customer_name, customer_email, shipping_address, total_amount, status, payment_status, payment_method, created_at, updated_at) VALUES (?, ?, ?, ?, '', 12.5, 'PROCESSING', 'PAID', 'Card', ?, ?)"
        ).run('ORD-ROUTE-1', 101, 'Feedback Customer', 'feedback@example.test', now, now);
        ecommerceDb.prepare(
          "INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, 1, ?, 12.5, 1)"
        ).run('ORD-ROUTE-1', 'Test item');

        const adminToken = signEcommerceToken({
          id: 900,
          name: 'Admin',
          email: 'admin@example.test',
          role: 'admin',
        });
        const customerToken = signEcommerceToken({
          id: 101,
          name: 'Feedback Customer',
          email: 'feedback@example.test',
          role: 'customer',
        });
        const otherCustomerToken = signEcommerceToken({
          id: 102,
          name: 'Other Customer',
          email: 'other@example.test',
          role: 'customer',
        });
        const request = (url, token, body, method = 'POST') =>
          fetch(baseUrl + url, {
            method,
            headers: {
              ...(token ? { authorization: 'Bearer ' + token } : {}),
              ...(body ? { 'content-type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });

        const anonymousCustomers = await request('/admin/feedback-customers', null, null, 'GET');
        if (anonymousCustomers.status !== 401) throw new Error('anonymous admin-list request was not rejected');
        const customerListDenied = await request('/admin/feedback-customers', customerToken, null, 'GET');
        if (customerListDenied.status !== 403) throw new Error('customer accessed the admin customer list');

        const unauthorizedCreate = await request(
          '/admin/feedback-invitations',
          customerToken,
          { customer_id: 101, category: 'WEBSITE_EXPERIENCE' }
        );
        if (unauthorizedCreate.status !== 403) throw new Error('customer created an admin invitation');

        const delivery = await request(
          '/admin/orders/ORD-ROUTE-1/status',
          adminToken,
          { status: 'DELIVERED' },
          'PATCH'
        );
        if (delivery.status !== 200) throw new Error('order delivery update failed');
        const emailCount = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM email_logs WHERE order_id = 'ORD-ROUTE-1'"
        ).get().count;
        const invitationCountAfterDelivery = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM feedback_invitations WHERE order_id = 'ORD-ROUTE-1'"
        ).get().count;
        if (emailCount !== 1 || invitationCountAfterDelivery !== 0) {
          throw new Error('delivery did not send only the existing order-status email');
        }

        const failedSend = await request(
          '/admin/feedback-invitations',
          adminToken,
          { customer_id: 101, category: 'WEBSITE_EXPERIENCE' }
        );
        if (failedSend.status !== 502) throw new Error('unconfigured SMTP was reported as success');
        const failedBody = await failedSend.json();
        const invitationId = failedBody.feedback_invitation.invitation_id;
        if (!invitationId) throw new Error('failed invitation record was not returned');
        const failedStatus = ecommerceDb.prepare(
          'SELECT status, email_delivery_status FROM feedback_invitations WHERE id = ?'
        ).get(invitationId);
        if (failedStatus.status !== 'FAILED' || failedStatus.email_delivery_status !== 'FAILED') {
          throw new Error('SMTP failure was not stored on the invitation');
        }
        const failedInvitationEvent = ecommerceDb.prepare(
          "SELECT details FROM security_events WHERE event_type = 'FEEDBACK_INVITATION_FAILED' ORDER BY created_at DESC LIMIT 1"
        ).get().details;
        if (
          failedInvitationEvent.includes(invitationId) ||
          failedInvitationEvent.includes('feedback@example.test') ||
          failedInvitationEvent.includes('101')
        ) {
          throw new Error('feedback invitation security log exposed a token or customer identifier');
        }

        const sentAt = new Date().toISOString();
        ecommerceDb.prepare(
          "UPDATE feedback_invitations SET status = 'SENT', email_delivery_status = 'SENT', sent_at = ? WHERE id = ?"
        ).run(sentAt, invitationId);
        const unauthenticatedInvitation = await request(
          '/feedback-invitations/' + invitationId,
          null,
          null,
          'GET'
        );
        if (unauthenticatedInvitation.status !== 401) {
          throw new Error('an unauthenticated visitor accessed an invitation');
        }
        const ownedInvitation = await request(
          '/feedback-invitations/' + invitationId,
          customerToken,
          null,
          'GET'
        );
        if (ownedInvitation.status !== 200) throw new Error('valid invitation could not be loaded');
        const loadedInvitation = await ownedInvitation.json();
        if (
          loadedInvitation.invitation.category !== 'WEBSITE_EXPERIENCE' ||
          loadedInvitation.invitation.review_submitted
        ) {
          throw new Error('valid invitation returned incorrect feedback data');
        }
        const otherCustomerInvitation = await request(
          '/feedback-invitations/' + invitationId,
          otherCustomerToken,
          null,
          'GET'
        );
        if (otherCustomerInvitation.status !== 404) {
          throw new Error('a different customer accessed an invitation');
        }
        const invalidInvitation = await request(
          '/feedback-invitations/not-a-valid-token',
          customerToken,
          null,
          'GET'
        );
        if (invalidInvitation.status !== 404) throw new Error('invalid invitation token was accepted');

        const feedbackBody = { rating: 5, feedback: 'Clear and easy to use.' };
        const anotherCustomerSubmission = await request(
          '/feedback-invitations/' + invitationId + '/reviews',
          otherCustomerToken,
          feedbackBody
        );
        if (anotherCustomerSubmission.status !== 404) {
          throw new Error('a different customer accessed the invitation');
        }
        const submission = await request(
          '/feedback-invitations/' + invitationId + '/reviews',
          customerToken,
          feedbackBody
        );
        if (submission.status !== 201) throw new Error('valid customer feedback was not accepted');
        const storedReview = ecommerceDb.prepare(
          'SELECT rating, feedback_text, created_at FROM feedback_reviews WHERE invitation_id = ? AND user_id = ?'
        ).get(invitationId, 101);
        if (
          storedReview.rating !== 5 ||
          storedReview.feedback_text !== feedbackBody.feedback ||
          !storedReview.created_at
        ) {
          throw new Error('customer feedback was not stored in SQLite');
        }
        const duplicate = await request(
          '/feedback-invitations/' + invitationId + '/reviews',
          customerToken,
          feedbackBody
        );
        if (duplicate.status !== 409) throw new Error('duplicate feedback submission was accepted');
        const submittedInvitation = await request(
          '/feedback-invitations/' + invitationId,
          customerToken,
          null,
          'GET'
        );
        const submittedBody = await submittedInvitation.json();
        if (
          submittedInvitation.status !== 200 ||
          !submittedBody.invitation.review_submitted ||
          submittedBody.invitation.review_feedback !== feedbackBody.feedback
        ) {
          throw new Error('customer could not see the submitted-feedback confirmation');
        }
        const adminFeedback = await request(
          '/admin/feedback-invitations?category=WEBSITE_EXPERIENCE&submission_status=SUBMITTED',
          adminToken,
          null,
          'GET'
        );
        const adminFeedbackBody = await adminFeedback.json();
        const displayedReview = adminFeedbackBody.invitations.find(
          (row) => row.invitation_id === invitationId
        );
        if (
          adminFeedback.status !== 200 ||
          !displayedReview ||
          displayedReview.feedback_rating !== 5 ||
          displayedReview.feedback_text !== feedbackBody.feedback ||
          !displayedReview.feedback_created_at
        ) {
          throw new Error('admin dashboard endpoint did not return the submitted SQLite feedback');
        }

        const { randomUUID } = await import('node:crypto');
        const insertInactiveInvitation = (status, expiresAt) => {
          const id = randomUUID();
          const url = new URL('http://localhost:3000/');
          url.searchParams.set('app', 'ecommerce');
          url.searchParams.set('feedback_invitation', id);
          ecommerceDb.prepare(
            'INSERT INTO feedback_invitations (id, user_id, category, category_claim_required, order_delivery_required, status, email_delivery_status, approved_url, created_at, sent_at, expires_at) VALUES (?, 101, ?, 1, 0, ?, ?, ?, ?, ?, ?)'
          ).run(id, 'OVERALL_EXPERIENCE', status, status === 'SENT' ? 'SENT' : 'FAILED', url.toString(), now, status === 'SENT' ? now : null, expiresAt);
          return id;
        };
        const expiredId = insertInactiveInvitation('SENT', '2020-01-01T00:00:00.000Z');
        const expiredSubmission = await request(
          '/feedback-invitations/' + expiredId + '/reviews',
          customerToken,
          feedbackBody
        );
        if (expiredSubmission.status !== 410) throw new Error('expired invitation accepted feedback');
        const expiredLoad = await request(
          '/feedback-invitations/' + expiredId,
          customerToken,
          null,
          'GET'
        );
        if (expiredLoad.status !== 410) throw new Error('expired invitation route was not rejected');
        const revokedId = insertInactiveInvitation('REVOKED', '2099-01-01T00:00:00.000Z');
        const revokedSubmission = await request(
          '/feedback-invitations/' + revokedId + '/reviews',
          customerToken,
          feedbackBody
        );
        if (revokedSubmission.status !== 410) throw new Error('revoked invitation accepted feedback');
        const revokedLoad = await request(
          '/feedback-invitations/' + revokedId,
          customerToken,
          null,
          'GET'
        );
        if (revokedLoad.status !== 410) throw new Error('revoked invitation route was not rejected');
        const malformedExpiryId = insertInactiveInvitation('SENT', 'not-a-date');
        const malformedExpirySubmission = await request(
          '/feedback-invitations/' + malformedExpiryId + '/reviews',
          customerToken,
          feedbackBody
        );
        if (malformedExpirySubmission.status !== 410) {
          throw new Error('invitation with an invalid expiry was accepted');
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
