import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('customer returns, admin transitions, simulated refunds, and verification use isolated SQLite data', () => {
  const projectRoot = process.cwd();
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'kanso-returns-refunds-'));
  const script = `
    (async () => {
      process.chdir(${JSON.stringify(temporaryDirectory)});
      process.env.SMTP_HOST = '';
      process.env.SMTP_USER = '';
      process.env.SMTP_PASS = '';
      const path = await import('node:path');
      const { pathToFileURL } = await import('node:url');
      const root = ${JSON.stringify(projectRoot)};
      const importProject = (file) => import(pathToFileURL(path.join(root, file)).href);
      const [{ ecommerceRouter, interAppVerifyRouter }, { ecommerceDb }, { signEcommerceToken }, { env }] =
        await Promise.all([
          importProject('backend/api/ecommerceRoutes.ts'),
          importProject('backend/database/ecommerceDb.ts'),
          importProject('backend/middleware/auth.ts'),
          importProject('backend/config/env.ts'),
        ]);
      const [{ verifyReturnsRefundsViaEcommerceApi }, { parseRawEmailText }] = await Promise.all([
        importProject('backend/services/decisionEngine.ts'),
        importProject('backend/services/emailAnalyzerService.ts'),
      ]);
      const assert = (condition, message) => {
        if (!condition) throw new Error(message);
      };
      const app = (await importProject('node_modules/express/index.js')).default();
      app.use((await importProject('node_modules/express/index.js')).default.json());
      app.use('/api/ecommerce', ecommerceRouter);
      app.use('/api', interAppVerifyRouter);
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      try {
        const baseUrl = 'http://127.0.0.1:' + server.address().port;
        const now = new Date().toISOString();
        const addUser = ecommerceDb.prepare(
          "INSERT INTO users (id, name, email, password_hash, role, address, phone, created_at) VALUES (?, ?, ?, '!test', ?, '', '', ?)"
        );
        addUser.run(101, 'Return Customer', 'return@example.test', 'customer', now);
        addUser.run(102, 'Other Customer', 'other-return@example.test', 'customer', now);
        addUser.run(103, 'Return Admin', 'admin-return@example.test', 'admin', now);

        const addOrder = (
          orderId,
          total,
          unitPrice,
          quantity,
          customerId = 101,
          email = 'return@example.test',
          orderStatus = 'DELIVERED',
          paymentStatus = 'PAID',
          transactionStatus = 'PAID'
        ) => {
          ecommerceDb.prepare(
            "INSERT INTO orders (id, user_id, customer_name, customer_email, shipping_address, total_amount, status, payment_status, payment_method, created_at, updated_at) VALUES (?, ?, 'Return Customer', ?, 'Demo address', ?, ?, ?, 'Card', ?, ?)"
          ).run(orderId, customerId, email, total, orderStatus, paymentStatus, now, now);
          const item = ecommerceDb.prepare(
            "INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity) VALUES (?, 1, 'Return test item', ?, ?)"
          ).run(orderId, unitPrice, quantity);
          ecommerceDb.prepare(
            "INSERT INTO payment_transactions (transaction_reference, order_id, user_id, customer_email, amount, currency, payment_method, status, created_at) VALUES (?, ?, ?, ?, ?, 'USD', 'Card', ?, ?)"
          ).run('KG-TXN-' + orderId, orderId, customerId, email, total, transactionStatus, now);
          ecommerceDb.prepare(
            "INSERT INTO order_status_history (order_id, status, payment_status, created_at) VALUES (?, ?, ?, ?)"
          ).run(orderId, orderStatus, paymentStatus, now);
          return Number(item.lastInsertRowid);
        };
        const itemId = addOrder('ORD-RET-TEST-1', 20, 10, 2);
        const oversizeItemId = addOrder('ORD-RET-OVERPAY', 5, 10, 1);
        addOrder('ORD-RET-UNDELIVERED', 10, 10, 1, 101, 'return@example.test', 'SHIPPED');
        addOrder('ORD-RET-UNPAID', 10, 10, 1, 101, 'return@example.test', 'DELIVERED', 'PENDING');
        addOrder('ORD-RET-UNCONFIRMED', 10, 10, 1, 101, 'return@example.test', 'DELIVERED', 'PAID', 'PENDING');
        addOrder('ORD-RET-CANCEL-TEST', 10, 10, 1, 101, 'return@example.test', 'PROCESSING');
        const customerToken = signEcommerceToken({ id: 101, name: 'Return Customer', email: 'return@example.test', role: 'customer' });
        const otherToken = signEcommerceToken({ id: 102, name: 'Other Customer', email: 'other-return@example.test', role: 'customer' });
        const adminToken = signEcommerceToken({ id: 103, name: 'Return Admin', email: 'admin-return@example.test', role: 'admin' });
        const call = (path, method, token, body) => fetch(baseUrl + path, {
          method,
          headers: {
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const createRequest = async (orderId, orderItemId, token = customerToken, quantity = 1) => {
          const response = await call('/api/ecommerce/returns', 'POST', token, {
            order_id: orderId,
            items: [{ order_item_id: orderItemId, quantity }],
            reason: 'Item arrived damaged',
            description: 'Packaging was damaged.',
          });
          return { response, body: await response.json() };
        };
        const getOrderReturns = async (orderId, token = customerToken) => {
          const response = await call(
            '/api/ecommerce/orders/' + encodeURIComponent(orderId) + '/returns',
            'GET',
            token
          );
          return { response, body: await response.json() };
        };
        const changeStatus = (id, status, reason) =>
          call('/api/ecommerce/admin/returns/' + id + '/status', 'PATCH', adminToken, { status, reason });
        const verify = (claims) =>
          fetch(baseUrl + '/api/verify-return-refund', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'X-Service-Api-Key': env.interAppApiKey },
            body: JSON.stringify({
              ...claims,
              requester_email: 'return@example.test',
              email_recipient: claims.email_recipient || 'return@example.test',
              requester_role: 'customer',
            }),
          });
        const unavailable = await verifyReturnsRefundsViaEcommerceApi(
          parseRawEmailText('Subject: Return request received\\n\\nReturn Status: REQUESTED'),
          'return@example.test',
          'customer',
          async () => ({ ok: false, status: 503 })
        );
        assert(!unavailable.api_available && !unavailable.verified, 'unavailable verification API did not fail closed');

        const eligible = await call('/api/ecommerce/returns/eligible-orders', 'GET', customerToken);
        const eligibleBody = await eligible.json();
        assert(
          eligible.status === 200 &&
            eligibleBody.orders.some((order) => order.id === 'ORD-RET-TEST-1') &&
            !eligibleBody.orders.some((order) =>
              ['ORD-RET-UNDELIVERED', 'ORD-RET-UNPAID', 'ORD-RET-UNCONFIRMED'].includes(order.id)
            ),
          'only delivered orders with paid order and transaction statuses should be eligible'
        );
        const otherCustomerEligible = await call('/api/ecommerce/returns/eligible-orders', 'GET', otherToken);
        assert((await otherCustomerEligible.json()).orders.length === 0, 'eligible orders were exposed to another customer');
        assert(
          (await call('/api/ecommerce/returns/eligible-orders', 'GET', adminToken)).status === 403 &&
            (await call('/api/ecommerce/returns', 'GET', adminToken)).status === 403,
          'non-customer account was allowed to use customer return endpoints'
        );
        const unauthorized = await createRequest('ORD-RET-TEST-1', itemId, otherToken);
        assert(unauthorized.response.status === 404, 'another customer could submit a return for this order');
        assert(
          (await createRequest('ORD-RET-NOT-FOUND', itemId)).response.status === 404,
          'return request for a nonexistent order was accepted'
        );
        const noReturns = await getOrderReturns('ORD-RET-OVERPAY');
        assert(noReturns.response.status === 200 && noReturns.body.return_requests.length === 0, 'order without returns should return an empty list');
        assert((await getOrderReturns('ORD-RET-OVERPAY', otherToken)).response.status === 404, 'another customer accessed order return data');
        assert((await getOrderReturns('ORD-RET-OVERPAY', adminToken)).response.status === 200, 'admin order authorization did not follow existing tracking rules');
        assert(
          (await call('/api/ecommerce/admin/orders/ORD-RET-CANCEL-TEST/status', 'PATCH', adminToken, { status: 'CANCELLED' })).status === 200,
          'existing admin cancellation workflow failed'
        );
        const cancelledOrder = await call('/api/ecommerce/orders/ORD-RET-CANCEL-TEST', 'GET', customerToken);
        const cancelledOrderBody = await cancelledOrder.json();
        const cancellationEvent = cancelledOrderBody.order.status_history.find((entry) => entry.status === 'CANCELLED');
        assert(
          cancelledOrder.status === 200 &&
            cancelledOrderBody.order.status === 'CANCELLED' &&
            Boolean(cancellationEvent?.created_at),
          'order tracking did not return the stored cancellation status and timestamp'
        );
        assert(
          (await call('/api/ecommerce/admin/orders/ORD-RET-CANCEL-TEST/status', 'PATCH', adminToken, { status: 'DELIVERED' })).status === 200,
          'existing admin status update did not persist its history'
        );
        const changedAfterCancellation = await call('/api/ecommerce/orders/ORD-RET-CANCEL-TEST', 'GET', customerToken);
        const changedAfterCancellationBody = await changedAfterCancellation.json();
        assert(
          changedAfterCancellationBody.order.status === 'DELIVERED' &&
            changedAfterCancellationBody.order.status_history.some((entry) => entry.status === 'CANCELLED'),
          'tracking API failed to preserve cancellation history after a later status update'
        );
        const created = await createRequest('ORD-RET-TEST-1', itemId);
        assert(created.response.status === 201, 'valid return request was not created');
        const returnId = created.body.return_request.id;
        assert(created.body.return_request.items[0].requested_return_amount === 10, 'return amount was not derived from stored item pricing');
        const requestedReturns = await getOrderReturns('ORD-RET-TEST-1');
        assert(
          requestedReturns.body.return_requests.length === 1 &&
            requestedReturns.body.return_requests[0].status === 'REQUESTED' &&
            requestedReturns.body.return_requests[0].items[0].product_name === 'Return test item' &&
            requestedReturns.body.return_requests[0].items[0].quantity === 1,
          'tracking API did not return the stored requested status and item details'
        );
        const overQuantity = await createRequest('ORD-RET-TEST-1', itemId, customerToken, 2);
        assert(overQuantity.response.status === 409, 'previously requested item quantity was not reserved');
        assert((await changeStatus(returnId, 'RETURN_RECEIVED')).status === 409, 'invalid transition from REQUESTED was accepted');

        const rejected = await createRequest('ORD-RET-TEST-1', itemId);
        assert(rejected.response.status === 201, 'remaining item quantity could not be requested');
        const rejectedId = rejected.body.return_request.id;
        assert((await changeStatus(rejectedId, 'REJECTED')).status === 400, 'rejection without a reason was accepted');
        assert((await changeStatus(rejectedId, 'REJECTED', 'Item is outside the return policy')).status === 200, 'valid rejection failed');
        assert((await call('/api/ecommerce/admin/returns/' + rejectedId + '/refund', 'POST', adminToken, {})).status === 409, 'rejected return was refundable');
        const rejectedReturns = await getOrderReturns('ORD-RET-TEST-1');
        assert(
          rejectedReturns.body.return_requests.some((request) =>
            request.id === rejectedId &&
            request.status === 'REJECTED' &&
            request.history.some((entry) => entry.new_status === 'REJECTED' && entry.reason === 'Item is outside the return policy')
          ),
          'tracking API omitted the stored rejection status or reason'
        );

        assert((await changeStatus(returnId, 'APPROVED')).status === 200, 'return approval failed');
        assert((await changeStatus(returnId, 'RETURN_RECEIVED')).status === 200, 'received return transition failed');
        const receivedReturns = await getOrderReturns('ORD-RET-TEST-1');
        const receivedRequest = receivedReturns.body.return_requests.find((request) => request.id === returnId);
        assert(
          receivedRequest?.history.some((entry) => entry.new_status === 'APPROVED') &&
            receivedRequest.history.some((entry) => entry.new_status === 'RETURN_RECEIVED'),
          'tracking API omitted approved or received return history'
        );
        const initiated = await call('/api/ecommerce/admin/returns/' + returnId + '/refund', 'POST', adminToken, {});
        const initiatedBody = await initiated.json();
        assert(initiated.status === 201 && initiatedBody.simulated === true, 'valid simulated refund was not initiated');
        assert(initiatedBody.return_request.refund_amount === 10, 'refund amount was not derived from return item records');
        const initiatedReturns = await getOrderReturns('ORD-RET-TEST-1');
        const initiatedRequest = initiatedReturns.body.return_requests.find((request) => request.id === returnId);
        assert(
          initiatedRequest?.status === 'REFUND_PENDING' &&
            initiatedRequest.refund_amount === 10 &&
            initiatedRequest.refund_currency === 'USD' &&
            initiatedRequest.refund_status === 'PENDING' &&
            Boolean(initiatedRequest.refund_created_at),
          'tracking API omitted stored refund initiation details'
        );
        assert((await call('/api/ecommerce/admin/returns/' + returnId + '/refund', 'POST', adminToken, {})).status === 409, 'duplicate refund was accepted');
        assert((await call('/api/ecommerce/admin/returns/' + returnId + '/refund/complete', 'POST', adminToken, {})).status === 200, 'pending simulated refund could not be completed');
        const completedReturns = await getOrderReturns('ORD-RET-TEST-1');
        const completedRequest = completedReturns.body.return_requests.find((request) => request.id === returnId);
        assert(
          completedRequest?.status === 'REFUNDED' &&
            completedRequest.refund_status === 'COMPLETED' &&
            Boolean(completedRequest.refund_completed_at) &&
            completedRequest.history.some((entry) => entry.new_status === 'REFUNDED'),
          'tracking API omitted the stored refund completion status or timestamp'
        );

        const refundClaims = {
          return_request_id: returnId,
          order_id: 'ORD-RET-TEST-1',
          claimed_return_status: 'REFUNDED',
          refund_claimed: true,
          refund_reference: initiatedBody.return_request.refund_reference,
          claimed_refund_status: 'COMPLETED',
          claimed_refund_amount: 10,
          claimed_refund_currency: 'USD',
          transaction_reference: 'KG-TXN-ORD-RET-TEST-1',
        };
        const verified = await verify(refundClaims);
        const verifiedBody = await verified.json();
        assert(verified.status === 200 && verifiedBody.verified, 'correct return and refund claims did not verify');
        assert(!(await (await verify({ ...refundClaims, refund_reference: 'KG-REF-NOT-REAL' })).json()).refund_reference_verified, 'incorrect refund reference was accepted');
        assert(!(await (await verify({ ...refundClaims, return_request_id: '18C6F7A2-C09C-4A81-B784-25EEC9D57F70' })).json()).return_request_found, 'tampered return request ID was accepted');
        assert(!(await (await verify({ ...refundClaims, order_id: 'ORD-RET-OTHER' })).json()).order_ownership_verified, 'tampered order ID was accepted');
        assert(!(await (await verify({ ...refundClaims, claimed_refund_amount: 10.01 })).json()).refund_amount_matches, 'incorrect refund amount was accepted');
        assert(!(await (await verify({ ...refundClaims, claimed_refund_currency: 'EUR' })).json()).refund_currency_matches, 'incorrect refund currency was accepted');
        assert(!(await (await verify({ ...refundClaims, claimed_refund_status: 'FAILED' })).json()).refund_status_matches, 'incorrect refund status was accepted');
        assert(!(await (await verify({ ...refundClaims, transaction_reference: 'KG-TXN-OTHER' })).json()).original_transaction_reference_verified, 'incorrect original transaction reference was accepted');
        assert(!(await (await verify({ ...refundClaims, email_recipient: 'attacker@example.test' })).json()).recipient_email_matches, 'mismatched email recipient was accepted');
        assert(!(await (await verify({ ...refundClaims, claimed_return_status: 'CANCELLED' })).json()).return_status_matches, 'incorrect return status was accepted');
        const lifecycleClaims = (status, refundStatus = null) => ({
          ...refundClaims,
          claimed_return_status: status,
          refund_claimed: refundStatus !== null,
          refund_reference: refundStatus ? refundClaims.refund_reference : null,
          claimed_refund_status: refundStatus,
          claimed_refund_amount: refundStatus ? 10 : null,
          claimed_refund_currency: refundStatus ? 'USD' : null,
          transaction_reference: refundStatus ? refundClaims.transaction_reference : null,
        });
        for (const [event, claims] of [
          ['return requested', lifecycleClaims('REQUESTED')],
          ['return approved', lifecycleClaims('APPROVED')],
          ['return received', lifecycleClaims('RETURN_RECEIVED')],
          ['refund initiated', lifecycleClaims('REFUND_PENDING', 'PENDING')],
          ['refund completed', lifecycleClaims('REFUNDED', 'COMPLETED')],
          ['return rejected', { ...lifecycleClaims('REJECTED'), return_request_id: rejectedId }],
        ]) {
          const eventResult = await (await verify(claims)).json();
          assert(eventResult.verified, 'genuine historical ' + event + ' notification was not verified');
        }
        const verifyNotificationEmail = async (returnId, returnStatus, refundStatus) => {
          const refundFields = refundStatus
            ? [
                'Refund Reference: ' + refundClaims.refund_reference,
                'Refund Amount: USD 10.00',
                'Refund Status: ' + refundStatus,
                'Original Transaction Reference: KG-TXN-ORD-RET-TEST-1',
              ]
            : [];
          const parsed = parseRawEmailText([
            'From: Kanso Goods <' + env.smtpFrom + '>',
            'To: Return Customer <return@example.test>',
            'Subject: Return notification for ORD-RET-TEST-1',
            '',
            'Order ID: ORD-RET-TEST-1',
            'Return Request ID: ' + returnId,
            'Return Status: ' + returnStatus,
            ...refundFields,
          ].join('\\n'));
          const result = await verifyReturnsRefundsViaEcommerceApi(
              parsed,
              'return@example.test',
              'customer',
              (_url, init) => fetch(baseUrl + '/api/verify-return-refund', init)
            );
          return { parsed, result };
        };
        for (const [event, id, status, refundStatus] of [
          ['requested', returnId, 'REQUESTED', null],
          ['approved', returnId, 'APPROVED', null],
          ['rejected', rejectedId, 'REJECTED', null],
          ['received', returnId, 'RETURN_RECEIVED', null],
          ['refund initiated', returnId, 'REFUND_PENDING', 'PENDING'],
          ['refund completed', returnId, 'REFUNDED', 'COMPLETED'],
        ]) {
          const { parsed, result } = await verifyNotificationEmail(id, status, refundStatus);
          assert(result.verified, 'genuine parsed ' + event + ' email did not verify: ' + JSON.stringify({ parsed, result }));
        }
        const wrongOwner = await fetch(baseUrl + '/api/verify-return-refund', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Service-Api-Key': env.interAppApiKey },
          body: JSON.stringify({ ...refundClaims, requester_email: 'other-return@example.test', email_recipient: 'other-return@example.test', requester_role: 'customer' }),
        });
        assert(!(await wrongOwner.json()).customer_ownership_verified, 'verification accepted a different customer identity');
        const missingIds = await verify({ ...refundClaims, return_request_id: null, order_id: null });
        assert(!(await missingIds.json()).verified, 'missing return and order identifiers were verified');
        const noServiceAuth = await fetch(baseUrl + '/api/verify-return-refund', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert(noServiceAuth.status === 401, 'verification endpoint accepted a request without inter-app authentication');

        const secondReturn = await createRequest('ORD-RET-TEST-1', itemId);
        assert(secondReturn.response.status === 201, 'rejected return incorrectly consumed the remaining quantity');
        const secondId = secondReturn.body.return_request.id;
        const multipleReturns = await getOrderReturns('ORD-RET-TEST-1');
        assert(multipleReturns.body.return_requests.length === 3, 'tracking API did not return multiple requests for one order');
        const fullyReserved = await call('/api/ecommerce/returns/eligible-orders', 'GET', customerToken);
        assert(
          !(await fullyReserved.json()).orders.some((order) => order.id === 'ORD-RET-TEST-1'),
          'order remained eligible after all item quantities had been requested'
        );
        await changeStatus(secondId, 'APPROVED');
        await changeStatus(secondId, 'RETURN_RECEIVED');
        const partialRefund = await call('/api/ecommerce/admin/returns/' + secondId + '/refund', 'POST', adminToken, {});
        assert(partialRefund.status === 201, 'remaining partial refund balance was not available');
        assert((await call('/api/ecommerce/admin/returns/' + secondId + '/refund/complete', 'POST', adminToken, {})).status === 200, 'second partial refund completion failed');

        const oversize = await createRequest('ORD-RET-OVERPAY', oversizeItemId);
        assert(oversize.response.status === 201, 'oversize test return request was not created');
        await changeStatus(oversize.body.return_request.id, 'APPROVED');
        await changeStatus(oversize.body.return_request.id, 'RETURN_RECEIVED');
        const excessiveRefund = await call('/api/ecommerce/admin/returns/' + oversize.body.return_request.id + '/refund', 'POST', adminToken, {});
        assert(excessiveRefund.status === 409, 'refund exceeding original payment was accepted');

        const adminSearch = await call('/api/ecommerce/admin/returns?search=ORD-RET-TEST-1', 'GET', adminToken);
        assert((await adminSearch.json()).return_requests.length >= 2, 'admin order search did not return matching requests');
        const orderVerification = await fetch(baseUrl + '/api/verify-order', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'X-Service-Api-Key': env.interAppApiKey },
          body: JSON.stringify({
            order_id: 'ORD-RET-TEST-1',
            claimed_status: 'DELIVERED',
            requester_email: 'return@example.test',
            requester_role: 'customer',
            claimed_amount: 20,
            claimed_currency: 'USD',
            claimed_payment_status: 'PAID',
          }),
        });
        const orderResult = await orderVerification.json();
        assert(orderResult.order_found && orderResult.ownership_verified, 'existing order verification failed after returns integration');
        await new Promise((resolve) => setTimeout(resolve, 30));
        const notificationCount = ecommerceDb.prepare(
          "SELECT COUNT(*) AS count FROM return_email_notifications WHERE return_request_id = ?"
        ).get(returnId).count;
        assert(notificationCount === 5, 'return notification events were duplicated or omitted');
      } finally {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        ecommerceDb.close();
      }
    })().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  `;
  try {
    execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: projectRoot,
      stdio: 'inherit',
    });
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
