export const RETURN_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'RETURN_RECEIVED',
  'REFUND_PENDING',
  'REFUNDED',
] as const;

export type ReturnStatus = (typeof RETURN_STATUSES)[number];
export type RefundStatus = 'PENDING' | 'COMPLETED' | 'FAILED';

export const RETURN_NOTIFICATION_EVENTS = [
  'REQUEST_RECEIVED',
  'APPROVED',
  'REJECTED',
  'RETURN_RECEIVED',
  'REFUND_INITIATED',
  'REFUND_COMPLETED',
] as const;

export type ReturnNotificationEvent = (typeof RETURN_NOTIFICATION_EVENTS)[number];
