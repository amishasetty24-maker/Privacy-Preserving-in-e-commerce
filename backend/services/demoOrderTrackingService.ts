import type { OrderStatus } from './emailService.ts';

export type DemoOrderStatus = Extract<OrderStatus, 'SHIPPED' | 'OUT_FOR_DELIVERY' | 'DELIVERED'>;

export interface DemoTrackingSnapshot {
  order_id: string;
  next_status: DemoOrderStatus;
  scheduled_at: string;
  interval_ms: number;
}

interface ActiveDemo {
  orderId: string;
  stages: DemoOrderStatus[];
  index: number;
  expectedStatus: OrderStatus;
  scheduledAt: number;
  intervalMs: number;
  timer: ReturnType<typeof setTimeout>;
  updateStatus: (nextStatus: DemoOrderStatus, expectedStatus: OrderStatus) => Promise<boolean>;
}

const activeDemos = new Map<string, ActiveDemo>();

function scheduleNext(demo: ActiveDemo): void {
  demo.scheduledAt = Date.now() + demo.intervalMs;
  demo.timer = setTimeout(async () => {
    if (activeDemos.get(demo.orderId) !== demo) return;

    const nextStatus = demo.stages[demo.index];
    if (!nextStatus) {
      activeDemos.delete(demo.orderId);
      return;
    }

    try {
      const updated = await demo.updateStatus(nextStatus, demo.expectedStatus);
      if (!updated || activeDemos.get(demo.orderId) !== demo) {
        activeDemos.delete(demo.orderId);
        return;
      }
      demo.expectedStatus = nextStatus;
      demo.index += 1;
      if (demo.index === demo.stages.length) {
        activeDemos.delete(demo.orderId);
        return;
      }
      scheduleNext(demo);
    } catch (error) {
      console.error(`[Demo tracking] Could not advance order ${demo.orderId}:`, error);
      activeDemos.delete(demo.orderId);
    }
  }, demo.intervalMs);
}

export function startDemoOrderTracking(
  orderId: string,
  currentStatus: OrderStatus,
  intervalMs: number,
  updateStatus: (nextStatus: DemoOrderStatus, expectedStatus: OrderStatus) => Promise<boolean>
): DemoTrackingSnapshot {
  if (activeDemos.has(orderId)) {
    throw new Error('Demo tracking is already running for this order.');
  }

  const stagesByStatus: Partial<Record<OrderStatus, DemoOrderStatus[]>> = {
    PAYMENT_CONFIRMED: ['SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED'],
    SHIPPED: ['OUT_FOR_DELIVERY', 'DELIVERED'],
    OUT_FOR_DELIVERY: ['DELIVERED'],
  };
  const stages = stagesByStatus[currentStatus];
  if (!stages?.length) {
    throw new Error('Demo tracking can only start for paid test orders not yet delivered or cancelled.');
  }

  const demo = {
    orderId,
    stages,
    index: 0,
    expectedStatus: currentStatus,
    scheduledAt: 0,
    intervalMs,
    timer: undefined as unknown as ReturnType<typeof setTimeout>,
    updateStatus,
  } satisfies ActiveDemo;

  activeDemos.set(orderId, demo);
  scheduleNext(demo);
  return getDemoTrackingSnapshot(demo)!;
}

export function stopDemoOrderTracking(orderId: string): boolean {
  const demo = activeDemos.get(orderId);
  if (!demo) return false;
  clearTimeout(demo.timer);
  activeDemos.delete(orderId);
  return true;
}

function getDemoTrackingSnapshot(demo: ActiveDemo): DemoTrackingSnapshot | null {
  const nextStatus = demo.stages[demo.index];
  if (!nextStatus) return null;
  return {
    order_id: demo.orderId,
    next_status: nextStatus,
    scheduled_at: new Date(demo.scheduledAt).toISOString(),
    interval_ms: demo.intervalMs,
  };
}

export function listDemoOrderTracking(): DemoTrackingSnapshot[] {
  return [...activeDemos.values()]
    .map(getDemoTrackingSnapshot)
    .filter((snapshot): snapshot is DemoTrackingSnapshot => snapshot !== null);
}