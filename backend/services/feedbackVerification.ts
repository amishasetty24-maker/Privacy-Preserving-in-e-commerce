import { isFeedbackCategory, type FeedbackCategory } from '../../shared/feedbackCategories.ts';

export interface FeedbackInvitationRecord {
  invitationId: string;
  userId: number;
  orderId: string | null;
  orderUserId: number | null;
  orderStatus: string | null;
  category: FeedbackCategory;
  categoryClaimRequired: boolean;
  orderDeliveryRequired: boolean;
  status: string;
  approvedUrl: string;
  sentAt: string | null;
  expiresAt: string;
}

export interface FeedbackVerificationInput {
  authenticatedUserId: number | null;
  invitation: FeedbackInvitationRecord | null;
  claimedOrderId: string | null;
  claimedCategory: FeedbackCategory | null;
  claimedFeedbackUrl: string | null;
  now?: Date;
}

export interface FeedbackVerificationResult {
  api_available: boolean;
  invitation_found: boolean;
  order_found: boolean;
  order_reference_required: boolean;
  order_delivery_required: boolean;
  ownership_verified: boolean;
  actual_order_id: string | null;
  actual_order_status: string | null;
  order_delivered: boolean;
  invitation_category: FeedbackCategory | null;
  claimed_category_matches: boolean;
  invitation_status: string | null;
  invitation_valid: boolean;
  claimed_order_matches: boolean;
  approved_link_matches: boolean;
  approved_feedback_url: string | null;
  expires_at: string | null;
  explanation: string;
}

function urlsMatch(claimedUrl: string | null, approvedUrl: string): boolean {
  if (!claimedUrl) return false;
  try {
    const claimed = new URL(claimedUrl);
    return (
      !claimed.username &&
      !claimed.password &&
      (claimed.protocol === 'https:' || claimed.protocol === 'http:') &&
      claimed.href === new URL(approvedUrl).href
    );
  } catch {
    return false;
  }
}

export function evaluateFeedbackInvitation(
  input: FeedbackVerificationInput
): FeedbackVerificationResult {
  const { invitation, authenticatedUserId, claimedOrderId, claimedCategory, claimedFeedbackUrl } =
    input;
  const orderReferenceRequired = invitation?.orderId !== null && invitation !== null;
  const ownsInvitation =
    invitation !== null &&
    authenticatedUserId !== null &&
    invitation.userId === authenticatedUserId &&
    (!orderReferenceRequired || invitation.orderUserId === authenticatedUserId);

  if (!ownsInvitation || !invitation) {
    return {
      api_available: true,
      invitation_found: false,
      order_found: false,
      order_reference_required: orderReferenceRequired,
      order_delivery_required: invitation?.orderDeliveryRequired ?? false,
      ownership_verified: false,
      actual_order_id: null,
      actual_order_status: null,
      order_delivered: false,
      invitation_category: null,
      claimed_category_matches: false,
      invitation_status: null,
      invitation_valid: false,
      claimed_order_matches: false,
      approved_link_matches: false,
      approved_feedback_url: null,
      expires_at: null,
      explanation: 'No feedback invitation could be verified for this account.',
    };
  }

  const now = input.now || new Date();
  const expiresAt = new Date(invitation.expiresAt);
  const invitationValid =
    (invitation.status === 'SENT' || invitation.status === 'COMPLETED') &&
    Boolean(invitation.sentAt) &&
    Number.isFinite(expiresAt.getTime()) &&
    expiresAt.getTime() > now.getTime();
  const orderFound = !orderReferenceRequired || invitation.orderUserId !== null;
  const orderDelivered = !orderReferenceRequired || invitation.orderStatus === 'DELIVERED';
  const claimedOrderMatches = invitation.orderId
    ? Boolean(claimedOrderId) &&
      claimedOrderId!.trim().toUpperCase() === invitation.orderId.toUpperCase()
    : claimedOrderId === null;
  const claimedCategoryMatches =
    claimedCategory === null
      ? !invitation.categoryClaimRequired
      : claimedCategory === invitation.category;
  const approvedLinkMatches = urlsMatch(claimedFeedbackUrl, invitation.approvedUrl);

  const issues = [
    !isFeedbackCategory(invitation.category) ? 'the feedback invitation category is invalid' : null,
    !orderFound ? 'the related order could not be verified' : null,
    invitation.orderDeliveryRequired && !orderDelivered
      ? 'the related order is not currently marked delivered'
      : null,
    !claimedCategoryMatches ? 'the claimed feedback category does not match the invitation' : null,
    !invitationValid
      ? invitation.status === 'REVOKED'
        ? 'the feedback invitation has been revoked'
        : new Date(invitation.expiresAt).getTime() <= now.getTime()
          ? 'the feedback invitation has expired'
          : 'the feedback invitation has not been successfully sent or is no longer valid'
      : null,
    !claimedOrderMatches ? 'the claimed order reference does not match the invitation' : null,
    !approvedLinkMatches ? 'the feedback link does not match the approved invitation link' : null,
  ].filter((issue): issue is string => issue !== null);

  return {
    api_available: true,
    invitation_found: true,
    order_found: orderFound,
    order_reference_required: orderReferenceRequired,
    order_delivery_required: invitation.orderDeliveryRequired,
    ownership_verified: true,
    actual_order_id: invitation.orderId,
    actual_order_status: invitation.orderStatus,
    order_delivered: orderDelivered,
    invitation_category: invitation.category,
    claimed_category_matches: claimedCategoryMatches,
    invitation_status: invitation.status,
    invitation_valid: invitationValid,
    claimed_order_matches: claimedOrderMatches,
    approved_link_matches: approvedLinkMatches,
    approved_feedback_url: invitation.approvedUrl,
    expires_at: invitation.expiresAt,
    explanation: issues.length
      ? `Feedback invitation evidence is incomplete: ${issues.join('; ')}.`
      : orderReferenceRequired && invitation.orderDeliveryRequired
        ? 'The invitation belongs to this customer, its linked order is delivered, the category and approved link match, and it remains valid.'
        : orderReferenceRequired
          ? 'The invitation belongs to this customer, its optional order reference and category match, and it remains valid.'
          : 'The invitation belongs to this customer, its category and approved link match, and it remains valid.',
  };
}
