import { ecommerceDb } from '../database/ecommerceDb.ts';
import type { OrderStatus } from './emailService.ts';
import { getDemoTestOrderEligibility } from './orderEligibility.ts';

export type AutomaticTestOrderStatus = Extract<
  OrderStatus,
  'PROCESSING' | 'SHIPPED' | 'OUT_FOR_DELIVERY' | 'DELIVERED'
>;

interface ProgressionJob {
  order_id: string;
  expected_status: OrderStatus;
  next_status: AutomaticTestOrderStatus;
  scheduled_at: number;
  interval_ms: number;
}

type TransitionOrderStatus = (
  orderId: string,
  nextStatus: AutomaticTestOrderStatus,
  expectedStatus: OrderStatus
) => Promise<boolean>;

const NEXT_STATUS: Partial<Record<AutomaticTestOrderStatus, AutomaticTestOrderStatus>> = {
  PROCESSING: 'SHIPPED',
  SHIPPED: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let transitionOrderStatus: TransitionOrderStatus | null = null;

function traceProgression(orderId: string, message: string): void {
  console.info(`[TEST order progression][${orderId}] ${message}`);
}

function deleteProgression(orderId: string, reason: string): void {
  const timer = timers.get(orderId);
  if (timer) clearTimeout(timer);
  timers.delete(orderId);
  const result = ecommerceDb.prepare('DELETE FROM test_order_progressions WHERE order_id = ?').run(orderId);
  if (Number(result.changes) > 0) traceProgression(orderId, `Scheduler stopped/completed: ${reason}.`);
}

function advanceProgression(job: ProgressionJob): void {
  const nextStatus = NEXT_STATUS[job.next_status];
  if (!nextStatus) {
    deleteProgression(job.order_id, 'all stages completed');
    return;
  }

  const scheduledAt = Date.now() + job.interval_ms;
  ecommerceDb
    .prepare(
      `UPDATE test_order_progressions
       SET expected_status = ?, next_status = ?, scheduled_at = ?
       WHERE order_id = ? AND expected_status = ? AND next_status = ?`
    )
    .run(job.next_status, nextStatus, scheduledAt, job.order_id, job.expected_status, job.next_status);
  scheduleProgression({
    ...job,
    expected_status: job.next_status,
    next_status: nextStatus,
    scheduled_at: scheduledAt,
  });
}

async function runProgression(job: ProgressionJob): Promise<void> {
  timers.delete(job.order_id);
  traceProgression(job.order_id, `Transition attempted: ${job.expected_status} -> ${job.next_status}.`);
  const currentJob = ecommerceDb
    .prepare('SELECT * FROM test_order_progressions WHERE order_id = ?')
    .get(job.order_id) as ProgressionJob | undefined;
  if (
    !currentJob ||
    currentJob.expected_status !== job.expected_status ||
    currentJob.next_status !== job.next_status
  ) {
    traceProgression(job.order_id, 'Scheduler skipped: persisted job missing or no longer matches scheduled stage.');
    return;
  }

  const order = ecommerceDb
    .prepare('SELECT id, customer_email, payment_method, status, payment_status, updated_at FROM orders WHERE id = ?')
    .get(job.order_id) as
    | {
        id: string;
        customer_email: string;
        payment_method: string;
        status: OrderStatus;
        payment_status: string;
        updated_at: string;
      }
    | undefined;

  if (!order) {
    deleteProgression(job.order_id, 'order no longer exists');
    return;
  }
  const eligibility = getDemoTestOrderEligibility(order);
  traceProgression(job.order_id, `Eligibility ${eligibility.eligible ? 'passed' : 'failed'}: ${eligibility.reason}.`);
  if (!eligibility.eligible || order.payment_status !== 'PAID') {
    deleteProgression(
      job.order_id,
      !eligibility.eligible ? eligibility.reason : `payment status is ${order.payment_status}, not PAID`
    );
    return;
  }

  if (order.status === job.next_status) {
    const existingNotification = ecommerceDb
      .prepare(
        `SELECT id FROM email_logs
         WHERE order_id = ? AND order_status = ? AND created_at >= ? LIMIT 1`
      )
      .get(job.order_id, job.next_status, order.updated_at);
    if (!existingNotification && transitionOrderStatus) {
      try {
        traceProgression(job.order_id, `Recovering ${job.next_status}: database status was saved but notification history is missing.`);
        const updated = await transitionOrderStatus(
          job.order_id,
          job.next_status,
          job.next_status
        );
        if (!updated) {
          deleteProgression(job.order_id, 'recovery status update did not match expected status');
          return;
        }
      } catch (error) {
        traceProgression(job.order_id, `Recovery failed (${error instanceof Error ? error.name : 'unknown error'}).`);
        deleteProgression(job.order_id, 'recovery transition failed');
        return;
      }
    } else if (existingNotification) {
      traceProgression(job.order_id, `Recovery found existing ${job.next_status} notification; no duplicate sent.`);
    }
    advanceProgression(currentJob);
    return;
  }

  if (order.status !== job.expected_status || !transitionOrderStatus) {
    deleteProgression(
      job.order_id,
      order.status !== job.expected_status
        ? `database status is ${order.status}, expected ${job.expected_status}`
        : 'transition handler is not initialized'
    );
    return;
  }

  try {
    const updated = await transitionOrderStatus(
      job.order_id,
      job.next_status,
      job.expected_status
    );
    if (!updated) {
      deleteProgression(job.order_id, 'database status update did not apply');
      return;
    }
    advanceProgression(currentJob);
  } catch (error) {
    traceProgression(job.order_id, `Transition failed (${error instanceof Error ? error.name : 'unknown error'}).`);
    deleteProgression(job.order_id, 'transition failed');
  }
}

function scheduleProgression(job: ProgressionJob): void {
  const existingTimer = timers.get(job.order_id);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    void runProgression(job);
  }, Math.max(0, job.scheduled_at - Date.now()));
  timers.set(job.order_id, timer);
  traceProgression(
    job.order_id,
    `Next transition ${job.next_status} scheduled for ${new Date(job.scheduled_at).toISOString()} (${Math.max(0, job.scheduled_at - Date.now())}ms from now).`
  );
}

export function enqueueAutomaticTestOrderProgression(
  orderId: string,
  intervalMs: number,
  transition: TransitionOrderStatus
): boolean {
  transitionOrderStatus = transition;
  traceProgression(orderId, 'Order received for scheduling.');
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
    traceProgression(orderId, 'Eligibility failed: order not found.');
    return false;
  }
  const eligibility = getDemoTestOrderEligibility(order);
  traceProgression(
    orderId,
    `Eligibility ${eligibility.eligible ? 'passed' : 'failed'}: ${eligibility.reason}; status=${order.status}; payment=${order.payment_status}.`
  );
  if (!eligibility.eligible || order.status !== 'PAYMENT_CONFIRMED' || order.payment_status !== 'PAID') {
    return false;
  }

  const scheduledAt = Date.now() + intervalMs;
  const result = ecommerceDb
    .prepare(
      `INSERT INTO test_order_progressions
        (order_id, expected_status, next_status, scheduled_at, interval_ms)
       VALUES (?, 'PAYMENT_CONFIRMED', 'PROCESSING', ?, ?)
       ON CONFLICT(order_id) DO NOTHING`
    )
    .run(orderId, scheduledAt, intervalMs);
  if (Number(result.changes) === 0) {
    traceProgression(orderId, 'Scheduling rejected: a progression job already exists.');
    return false;
  }

  scheduleProgression({
    order_id: orderId,
    expected_status: 'PAYMENT_CONFIRMED',
    next_status: 'PROCESSING',
    scheduled_at: scheduledAt,
    interval_ms: intervalMs,
  });
  return true;
}

export function resumeAutomaticTestOrderProgressions(
  transition: TransitionOrderStatus
): void {
  transitionOrderStatus = transition;
  const jobs = ecommerceDb
    .prepare('SELECT * FROM test_order_progressions ORDER BY scheduled_at ASC')
    .all() as unknown as ProgressionJob[];
  console.info(`[TEST order progression] Scheduler initialized; ${jobs.length} persisted job(s) found.`);
  for (const job of jobs) scheduleProgression(job);
}
