import assert from 'node:assert/strict';
import test from 'node:test';
import type { Order, OrderStatusHistoryEntry, ReturnRequestRecord, ReturnStatusHistoryEntry } from '../../types/index.ts';
import { buildTrackingTimeline, getEffectiveTrackingStatus } from './orderTracking.ts';

const createdAt = '2026-01-01T10:00:00.000Z';

function makeOrder(
  status: Order['status'],
  statusHistory: OrderStatusHistoryEntry[] = []
): Order {
  return {
    id: 'ORD-TRACK-TEST',
    user_id: 1,
    customer_name: 'Test Customer',
    customer_email: 'customer@example.test',
    shipping_address: 'Test address',
    total_amount: 25,
    status,
    payment_status: 'PAID',
    payment_method: 'Card',
    created_at: createdAt,
    updated_at: createdAt,
    items: [],
    status_history: statusHistory,
  };
}

function makeReturn(
  status: ReturnRequestRecord['status'],
  events: Array<[ReturnStatusHistoryEntry['new_status'], string, string | null]>,
  extras: Partial<ReturnRequestRecord> = {}
): ReturnRequestRecord {
  return {
    id: 'RET-TRACK-TEST',
    order_id: 'ORD-TRACK-TEST',
    user_id: 1,
    customer_name: 'Test Customer',
    customer_email: 'customer@example.test',
    reason: 'Test reason',
    description: '',
    status,
    created_at: createdAt,
    updated_at: createdAt,
    refund_reference: null,
    refund_amount: null,
    refund_currency: null,
    refund_status: null,
    refund_created_at: null,
    refund_completed_at: null,
    transaction_reference: null,
    items: [],
    history: events.map(([new_status, changed_at, reason]) => ({
      previous_status: null,
      new_status,
      changed_at,
      reason,
      changed_by_email: 'admin@example.test',
    })),
    ...extras,
  };
}

const labels = (steps: ReturnType<typeof buildTrackingTimeline>) => steps.map((step) => step.label);

test('normal delivered order retains the delivery timeline without a return section', () => {
  const steps = buildTrackingTimeline(makeOrder('DELIVERED'), []);
  assert.deepEqual(labels(steps), [
    'ORDER_PLACED',
    'PAYMENT_CONFIRMED',
    'PROCESSING',
    'SHIPPED',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ]);
  assert.equal(steps.every((step) => step.kind === 'delivery' && step.completed), true);
});

test('requested and approved returns add only the actual return milestones', () => {
  const requested = makeReturn('REQUESTED', [['REQUESTED', createdAt, null]]);
  const requestedSteps = buildTrackingTimeline(makeOrder('DELIVERED'), [requested]);
  assert.equal(labels(requestedSteps).at(-1), 'RETURN REQUESTED');
  assert.equal(labels(requestedSteps).includes('REFUND COMPLETED'), false);

  const approved = makeReturn('APPROVED', [
    ['REQUESTED', createdAt, null],
    ['APPROVED', '2026-01-02T10:00:00.000Z', null],
  ]);
  assert.deepEqual(
    labels(buildTrackingTimeline(makeOrder('DELIVERED'), [approved])).slice(-2),
    ['RETURN REQUESTED', 'RETURNED']
  );
});

test('received and initiated refund statuses use actual return and refund records', () => {
  const request = makeReturn(
    'REFUND_PENDING',
    [
      ['REQUESTED', createdAt, null],
      ['APPROVED', '2026-01-02T10:00:00.000Z', null],
      ['RETURN_RECEIVED', '2026-01-03T10:00:00.000Z', null],
      ['REFUND_PENDING', '2026-01-04T10:00:00.000Z', null],
    ],
    {
      refund_reference: 'KG-REF-TEST',
      refund_amount: 12.5,
      refund_currency: 'USD',
      refund_status: 'PENDING',
      refund_created_at: '2026-01-04T10:00:00.000Z',
    }
  );
  assert.deepEqual(labels(buildTrackingTimeline(makeOrder('DELIVERED'), [request])).slice(-4), [
    'RETURN REQUESTED',
    'RETURNED',
    'RETURN RECEIVED',
    'REFUND INITIATED',
  ]);
});

test('refund completion requires both completed return history and a completed refund record', () => {
  const completed = makeReturn(
    'REFUNDED',
    [
      ['REQUESTED', createdAt, null],
      ['APPROVED', '2026-01-02T10:00:00.000Z', null],
      ['RETURN_RECEIVED', '2026-01-03T10:00:00.000Z', null],
      ['REFUND_PENDING', '2026-01-04T10:00:00.000Z', null],
      ['REFUNDED', '2026-01-05T10:00:00.000Z', null],
    ],
    {
      refund_reference: 'KG-REF-TEST',
      refund_amount: 12.5,
      refund_currency: 'USD',
      refund_status: 'COMPLETED',
      refund_created_at: '2026-01-04T10:00:00.000Z',
      refund_completed_at: '2026-01-05T10:00:00.000Z',
    }
  );
  const steps = buildTrackingTimeline(makeOrder('DELIVERED'), [completed]);
  assert.equal(labels(steps).at(-1), 'REFUND COMPLETED');
  assert.equal(steps.at(-1)?.timestamp, completed.refund_completed_at);

  const unconfirmed = { ...completed, refund_status: 'PENDING' as const, refund_completed_at: null };
  assert.equal(
    labels(buildTrackingTimeline(makeOrder('DELIVERED'), [unconfirmed])).includes('REFUND COMPLETED'),
    false
  );
});

test('rejected returns show rejection but never a completed refund', () => {
  const rejected = makeReturn('REJECTED', [
    ['REQUESTED', createdAt, null],
    ['REJECTED', '2026-01-02T10:00:00.000Z', 'Outside the return policy'],
  ]);
  const steps = buildTrackingTimeline(makeOrder('DELIVERED'), [rejected]);
  assert.deepEqual(labels(steps).slice(-2), ['RETURN REQUESTED', 'RETURN REJECTED']);
  assert.equal(labels(steps).includes('RETURNED'), false);
  assert.equal(labels(steps).some((label) => label.startsWith('REFUND')), false);
  assert.equal(steps.at(-1)?.reason, 'Outside the return policy');
});

test('cancellation is terminal even if a later record claims delivery', () => {
  const order = makeOrder('DELIVERED', [
    { id: 1, status: 'PAYMENT_CONFIRMED', payment_status: 'PAID', created_at: '2026-01-01T11:00:00.000Z' },
    { id: 2, status: 'SHIPPED', payment_status: 'PAID', created_at: '2026-01-02T11:00:00.000Z' },
    { id: 3, status: 'CANCELLED', payment_status: 'REFUNDED', created_at: '2026-01-03T11:00:00.000Z' },
    { id: 4, status: 'DELIVERED', payment_status: 'REFUNDED', created_at: '2026-01-04T11:00:00.000Z' },
  ]);
  const steps = buildTrackingTimeline(order, []);
  assert.equal(getEffectiveTrackingStatus(order), 'CANCELLED');
  assert.deepEqual(labels(steps), ['ORDER_PLACED', 'PAYMENT_CONFIRMED', 'SHIPPED', 'CANCELLED']);
  assert.equal(steps.at(-1)?.timestamp, '2026-01-03T11:00:00.000Z');
  assert.equal(labels(steps).includes('DELIVERED'), false);
});
