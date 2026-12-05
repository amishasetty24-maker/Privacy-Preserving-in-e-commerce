import type { Order, OrderStatus, ReturnRequestRecord } from '../../types/index.ts';

const DELIVERY_STEPS: OrderStatus[] = [
  'ORDER_PLACED',
  'PAYMENT_CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const RETURN_STATUS_LABELS: Record<ReturnRequestRecord['status'], string> = {
  REQUESTED: 'RETURN REQUESTED',
  APPROVED: 'RETURNED',
  REJECTED: 'RETURN REJECTED',
  RETURN_RECEIVED: 'RETURN RECEIVED',
  REFUND_PENDING: 'REFUND INITIATED',
  REFUNDED: 'REFUND COMPLETED',
};

const RETURN_STATUS_ORDER: Record<ReturnRequestRecord['status'], number> = {
  REQUESTED: 0,
  APPROVED: 1,
  REJECTED: 5,
  RETURN_RECEIVED: 2,
  REFUND_PENDING: 3,
  REFUNDED: 4,
};

export interface TrackingTimelineStep {
  key: string;
  label: string;
  kind: 'delivery' | 'return' | 'cancellation';
  timestamp: string | null;
  completed: boolean;
  rejected?: boolean;
  requestId?: string;
  reason?: string | null;
}

export function getEffectiveTrackingStatus(order: Order): OrderStatus {
  return order.status === 'CANCELLED' ||
    order.status_history?.some((entry) => entry.status === 'CANCELLED')
    ? 'CANCELLED'
    : order.status;
}

export function buildTrackingTimeline(
  order: Order,
  returnRequests: ReturnRequestRecord[]
): TrackingTimelineStep[] {
  const history = [...(order.status_history || [])].sort((a, b) => a.id - b.id);
  const cancellationIndex = history.findIndex((entry) => entry.status === 'CANCELLED');
  const cancelled = order.status === 'CANCELLED' || cancellationIndex >= 0;
  const deliverySteps: TrackingTimelineStep[] = [];

  if (cancelled) {
    const beforeCancellation = cancellationIndex >= 0 ? history.slice(0, cancellationIndex) : [];
    for (const status of DELIVERY_STEPS) {
      if (status === 'DELIVERED') continue;
      const event = beforeCancellation.find((entry) => entry.status === status);
      if (status !== 'ORDER_PLACED' && !event) continue;
      deliverySteps.push({
        key: `delivery-${status}`,
        label: status,
        kind: 'delivery',
        timestamp: event?.created_at || (status === 'ORDER_PLACED' ? order.created_at : null),
        completed: true,
      });
    }

    const cancellation = cancellationIndex >= 0 ? history[cancellationIndex] : undefined;
    deliverySteps.push({
      key: 'cancellation',
      label: 'CANCELLED',
      kind: 'cancellation',
      timestamp: cancellation?.created_at || order.updated_at,
      completed: true,
      rejected: true,
      reason: cancellation?.reason || null,
    });
    return deliverySteps;
  }

  const currentStepIndex = DELIVERY_STEPS.indexOf(order.status);
  for (let index = 0; index < DELIVERY_STEPS.length; index += 1) {
    const status = DELIVERY_STEPS[index];
    deliverySteps.push({
      key: `delivery-${status}`,
      label: status,
      kind: 'delivery',
      timestamp: null,
      completed: index <= currentStepIndex,
    });
  }

  const returnSteps: Array<TrackingTimelineStep & { sequence: number }> = [];
  let sequence = 0;
  for (const request of returnRequests) {
    const currentRank = RETURN_STATUS_ORDER[request.status];
    for (const entry of request.history) {
      sequence += 1;
      if (RETURN_STATUS_ORDER[entry.new_status] > currentRank) continue;
      if (request.status === 'REJECTED' && !['REQUESTED', 'REJECTED'].includes(entry.new_status)) {
        continue;
      }

      if (
        entry.new_status === 'REFUND_PENDING' &&
        (!request.refund_reference || !request.refund_created_at || !request.refund_status)
      ) {
        continue;
      }
      if (
        entry.new_status === 'REFUNDED' &&
        (request.status !== 'REFUNDED' ||
          request.refund_status !== 'COMPLETED' ||
          !request.refund_completed_at)
      ) {
        continue;
      }

      returnSteps.push({
        key: `${request.id}-${entry.new_status}-${entry.changed_at}-${sequence}`,
        label: RETURN_STATUS_LABELS[entry.new_status],
        kind: 'return',
        timestamp:
          entry.new_status === 'REFUND_PENDING'
            ? request.refund_created_at
            : entry.new_status === 'REFUNDED'
              ? request.refund_completed_at
              : entry.changed_at,
        completed: true,
        rejected: entry.new_status === 'REJECTED',
        requestId: request.id,
        reason: entry.reason,
        sequence,
      });
    }
  }

  return [
    ...deliverySteps,
    ...returnSteps
      .sort((a, b) => a.timestamp!.localeCompare(b.timestamp!) || a.sequence - b.sequence)
      .map(({ sequence: _sequence, ...step }) => step),
  ];
}
