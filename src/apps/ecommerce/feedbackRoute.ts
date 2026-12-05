export type EcommercePage =
  | 'home'
  | 'shop'
  | 'product'
  | 'cart'
  | 'checkout'
  | 'payment'
  | 'orders'
  | 'returns'
  | 'track'
  | 'feedback'
  | 'notifications'
  | 'profile'
  | 'login'
  | 'register'
  | 'admin';

export function readFeedbackInvitationId(search: string): string | undefined {
  const invitationId = new URLSearchParams(search).get('feedback_invitation')?.trim();
  return invitationId || undefined;
}

export function getInitialEcommercePage(
  feedbackInvitationId: string | undefined,
  trackOrderId: string | undefined,
  hash: string
): EcommercePage {
  if (feedbackInvitationId) return 'feedback';
  if (trackOrderId) return 'track';
  if (hash === '#admin') return 'admin';
  return 'home';
}

export function getCustomerLandingPage(
  feedbackInvitationId: string | undefined,
  hasCartItems: boolean
): EcommercePage {
  if (feedbackInvitationId) return 'feedback';
  return hasCartItems ? 'cart' : 'shop';
}

export function shouldRedirectFeedbackToLogin(
  _feedbackInvitationId: string | undefined,
  _authInitializing: boolean,
  _userRole: string | undefined
): boolean {
  // Invitation IDs are bearer tokens. The API validates their status and expiry.
  return false;
}
