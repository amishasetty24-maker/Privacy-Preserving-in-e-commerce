import { env } from '../config/env.ts';

export function buildOrderTrackingUrl(orderId: string, baseUrl = env.appBaseUrl): string {
  const url = new URL('/', baseUrl);
  url.searchParams.set('app', 'ecommerce');
  url.searchParams.set('track', orderId);
  return url.toString();
}

export function buildFeedbackInvitationUrl(
  invitationId: string,
  baseUrl = env.appBaseUrl
): string {
  const url = new URL('/', baseUrl);
  url.searchParams.set('app', 'ecommerce');
  url.searchParams.set('feedback_invitation', invitationId);
  return url.toString();
}
