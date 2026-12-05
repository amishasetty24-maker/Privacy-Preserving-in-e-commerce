import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTHORIZED_KANSO_SENDER,
  classifyEmailEvidence,
  type ClassificationEvidence,
} from './classification.ts';
import { parseRawEmailText } from './emailAnalyzerService.ts';
import {
  evaluateFeedbackInvitation,
  type FeedbackInvitationRecord,
} from './feedbackVerification.ts';
import { FEEDBACK_CATEGORIES } from '../../shared/feedbackCategories.ts';

const invitationId = 'c0a80123-4567-489a-8abc-0123456789ab';
const approvedUrl = `https://shop.example.test/?app=ecommerce&feedback_invitation=${invitationId}`;

function record(overrides: Partial<FeedbackInvitationRecord> = {}): FeedbackInvitationRecord {
  return {
    invitationId,
    userId: 7,
    orderId: 'ORD-KG-12345',
    orderUserId: 7,
    orderStatus: 'DELIVERED',
    category: 'OVERALL_EXPERIENCE',
    categoryClaimRequired: false,
    orderDeliveryRequired: true,
    status: 'SENT',
    approvedUrl,
    sentAt: '2026-12-01T10:00:00.000Z',
    expiresAt: '2027-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function evidence(
  feedbackOverrides: Partial<FeedbackInvitationRecord> = {},
  claims: {
    orderId?: string | null;
    category?: FeedbackInvitationRecord['category'] | null;
    url?: string | null;
    sender?: string;
  } = {}
): ClassificationEvidence {
  const invitation = record(feedbackOverrides);
  const verified = evaluateFeedbackInvitation({
    authenticatedUserId: 7,
    invitation,
    claimedOrderId: claims.orderId ?? 'ORD-KG-12345',
    claimedCategory: claims.category ?? invitation.category,
    claimedFeedbackUrl: claims.url ?? approvedUrl,
    now: new Date('2026-12-04T00:00:00.000Z'),
  });
  return {
    senderEmail: claims.sender ?? AUTHORIZED_KANSO_SENDER,
    communicationCategory: 'FEEDBACK_AND_REVIEWS',
    authentication: {
      originalHeadersAvailable: true,
      authenticationResultsAvailable: true,
      spf: 'PASS',
      dkim: 'PASS',
      dmarc: 'PASS',
      headerFromAlignment: 'PASS',
    },
    order: {
      orderId: 'ORD-KG-12345',
      apiAvailable: true,
      orderFound: true,
      ownershipMismatch: false,
      ownershipVerified: true,
      claimedEvent: 'DELIVERED',
      actualStatus: 'DELIVERED',
      historicalEventMatch: true,
      claimedAmount: null,
      amountMatches: null,
      claimedPaymentStatus: null,
      paymentStatusMatches: null,
    },
    feedback: {
      apiAvailable: verified.api_available,
      invitationFound: verified.invitation_found,
      orderFound: verified.order_found,
      ownershipVerified: verified.ownership_verified,
      actualOrderId: verified.actual_order_id,
      actualOrderStatus: verified.actual_order_status,
      orderRequired: verified.order_reference_required,
      orderDeliveryRequired: verified.order_delivery_required,
      orderDelivered: verified.order_delivered,
      invitationCategory: verified.invitation_category,
      claimedCategoryMatches: verified.claimed_category_matches,
      invitationStatus: verified.invitation_status,
      invitationValid: verified.invitation_valid,
      claimedOrderMatches: verified.claimed_order_matches,
      approvedLinkMatches: verified.approved_link_matches,
    },
    urlRisk: 'SAFE',
    contentRiskIndicators: [],
    mlPrediction: 'LEGITIMATE',
    mlProbability: 0.01,
    mlThreshold: 0.27,
  };
}

function verify(
  feedbackOverrides: Partial<FeedbackInvitationRecord> = {},
  claims: {
    orderId?: string | null;
    category?: FeedbackInvitationRecord['category'] | null;
    url?: string | null;
    sender?: string;
  } = {}
) {
  return classifyEmailEvidence(evidence(feedbackOverrides, claims));
}

test('genuine feedback invitation for an owned delivered order is VERIFIED', () => {
  assert.equal(verify().finalResult, 'VERIFIED');
});

test('category invitation with a non-delivered optional order is verified', () => {
  const verified = evaluateFeedbackInvitation({
    authenticatedUserId: 7,
    invitation: record({
      orderStatus: 'PROCESSING',
      category: 'PAYMENT_EXPERIENCE',
      categoryClaimRequired: true,
      orderDeliveryRequired: false,
    }),
    claimedOrderId: 'ORD-KG-12345',
    claimedCategory: 'PAYMENT_EXPERIENCE',
    claimedFeedbackUrl: approvedUrl,
    now: new Date('2026-12-04T00:00:00.000Z'),
  });
  assert.equal(verified.order_found, true);
  assert.equal(verified.order_delivered, false);
  assert.equal(verified.order_delivery_required, false);
  assert.equal(verified.invitation_valid, true);
});

test('AegisMail verifies invitations for every supported feedback category', () => {
  for (const category of FEEDBACK_CATEGORIES) {
    assert.equal(
      verify(
        {
          category: category.value,
          categoryClaimRequired: true,
          orderDeliveryRequired: false,
          orderStatus: 'PROCESSING',
        },
        { category: category.value }
      ).finalResult,
      'VERIFIED',
      `${category.value} should be verifiable`
    );
  }
});

test('feedback invitation for an undelivered order is SUSPICIOUS', () => {
  assert.equal(verify({ orderStatus: 'SHIPPED' }).finalResult, 'SUSPICIOUS');
});

test('missing feedback invitation is not verified', () => {
  const evaluated = evaluateFeedbackInvitation({
    authenticatedUserId: 7,
    invitation: null,
    claimedOrderId: 'ORD-KG-12345',
    claimedCategory: null,
    claimedFeedbackUrl: approvedUrl,
    now: new Date('2026-12-04T00:00:00.000Z'),
  });
  assert.equal(evaluated.invitation_found, false);
  assert.equal(evaluated.actual_order_id, null);
});

test('expired feedback invitation is SUSPICIOUS', () => {
  assert.equal(
    verify({ expiresAt: '2026-12-03T00:00:00.000Z' }).finalResult,
    'SUSPICIOUS'
  );
});

test('revoked feedback invitation is SUSPICIOUS', () => {
  assert.equal(verify({ status: 'REVOKED' }).finalResult, 'SUSPICIOUS');
});

test('another customer cannot verify or learn invitation details', () => {
  const evaluated = evaluateFeedbackInvitation({
    authenticatedUserId: 8,
    invitation: record(),
    claimedOrderId: 'ORD-KG-12345',
    claimedCategory: 'OVERALL_EXPERIENCE',
    claimedFeedbackUrl: approvedUrl,
    now: new Date('2026-12-04T00:00:00.000Z'),
  });
  assert.equal(evaluated.ownership_verified, false);
  assert.equal(evaluated.invitation_found, false);
  assert.equal(evaluated.actual_order_id, null);
  assert.equal(verify({}, { sender: 'attacker@example.test' }).finalResult, 'UNVERIFIED');
});

test('mismatched order reference is SUSPICIOUS', () => {
  assert.equal(
    verify({}, { orderId: 'ORD-KG-54321' }).finalResult,
    'SUSPICIOUS'
  );
});

test('unapproved feedback link is SUSPICIOUS', () => {
  assert.equal(
    verify({}, { url: 'https://attacker.example.test/review' }).finalResult,
    'SUSPICIOUS'
  );
});

test('category invitation without an order can be verified when its category matches', () => {
  const invitation = record({
    orderId: null,
    orderUserId: null,
    orderStatus: null,
    category: 'WEBSITE_EXPERIENCE',
    categoryClaimRequired: true,
    orderDeliveryRequired: false,
  });
  const verified = evaluateFeedbackInvitation({
    authenticatedUserId: 7,
    invitation,
    claimedOrderId: null,
    claimedCategory: 'WEBSITE_EXPERIENCE',
    claimedFeedbackUrl: approvedUrl,
    now: new Date('2026-12-04T00:00:00.000Z'),
  });
  assert.equal(verified.invitation_valid, true);
  assert.equal(verified.order_reference_required, false);
  assert.equal(verified.claimed_category_matches, true);
  assert.equal(
    classifyEmailEvidence({
      ...evidence(),
      order: {
        ...evidence().order,
        orderId: null,
        orderFound: null,
        ownershipVerified: null,
      },
      feedback: {
        ...evidence().feedback!,
        orderRequired: false,
        orderDeliveryRequired: false,
        orderFound: true,
        orderDelivered: true,
        invitationCategory: 'WEBSITE_EXPERIENCE',
        claimedCategoryMatches: true,
        actualOrderId: null,
        actualOrderStatus: null,
        claimedOrderMatches: true,
      },
    }).finalResult,
    'VERIFIED'
  );
});

test('mismatched category claim is SUSPICIOUS', () => {
  assert.equal(
    verify(
      { category: 'PRODUCT_QUALITY', categoryClaimRequired: true },
      { category: 'PAYMENT_EXPERIENCE' }
    ).finalResult,
    'SUSPICIOUS'
  );
});

test('the exact official sender can be VERIFIED when all feedback evidence passes', () => {
  assert.equal(verify({}, { sender: ' DasRameshDas1234@GMAIL.COM ' }).finalResult, 'VERIFIED');
});

test('lookalike or unauthorized sender remains UNVERIFIED despite matching feedback evidence', () => {
  assert.equal(
    verify({}, { sender: 'dasrameshdass1234@gmail.com' }).finalResult,
    'UNVERIFIED'
  );
});

test('suspicious URLs prevent a feedback message from being VERIFIED', () => {
  const suspicious = evidence();
  suspicious.urlRisk = 'DANGEROUS';
  assert.equal(classifyEmailEvidence(suspicious).finalResult, 'SUSPICIOUS');
});

test('missing authentication evidence prevents a feedback message from being VERIFIED', () => {
  const missing = evidence();
  missing.authentication = {
    originalHeadersAvailable: false,
    authenticationResultsAvailable: false,
    spf: 'NOT_AVAILABLE',
    dkim: 'NOT_AVAILABLE',
    dmarc: 'NOT_AVAILABLE',
    headerFromAlignment: 'NOT_AVAILABLE',
  };
  assert.equal(classifyEmailEvidence(missing).finalResult, 'SUSPICIOUS');
});

test('feedback category detection uses invitation/order/link evidence, not keywords alone', () => {
  const parsed = parseRawEmailText(
    [
      `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>`,
      'Subject: Your review invitation',
      '',
      `Feedback category: PRODUCT_QUALITY`,
      `Please share feedback for order ORD-KG-12345 at ${approvedUrl}`,
    ].join('\n')
  );
  assert.equal(parsed.communicationCategory, 'FEEDBACK_AND_REVIEWS');
  assert.equal(parsed.feedbackInvitationId, invitationId);
  assert.equal(parsed.feedbackCategory, 'PRODUCT_QUALITY');
  assert.equal(parsed.feedbackUrl, approvedUrl);

  const keywordsOnly = parseRawEmailText('Please leave a review and share feedback sometime.');
  assert.equal(keywordsOnly.communicationCategory, 'UNKNOWN');
  assert.equal(keywordsOnly.feedbackCategory, null);
});

test('multiple feedback destinations do not select an arbitrary approved link', () => {
  const secondId = 'c0a80123-4567-489a-8abc-0123456789ac';
  const parsed = parseRawEmailText(
    `Please review order ORD-KG-12345: ${approvedUrl} or https://shop.example.test/?feedback_invitation=${secondId}`
  );
  assert.equal(parsed.communicationCategory, 'FEEDBACK_AND_REVIEWS');
  assert.equal(parsed.feedbackInvitationId, null);
  assert.equal(parsed.feedbackUrl, null);
});
