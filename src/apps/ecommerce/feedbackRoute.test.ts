import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCustomerLandingPage,
  getInitialEcommercePage,
  readFeedbackInvitationId,
  shouldRedirectFeedbackToLogin,
} from './feedbackRoute.ts';

const invitationId = 'c0a80123-4567-489a-8abc-0123456789ab';

test('direct invitation link is parsed and opens the feedback page', () => {
  const parsedId = readFeedbackInvitationId(
    `?app=ecommerce&feedback_invitation=${invitationId}`
  );
  assert.equal(parsedId, invitationId);
  assert.equal(getInitialEcommercePage(parsedId, undefined, ''), 'feedback');
});

test('customer authentication returns to the invitation instead of the shop', () => {
  assert.equal(getCustomerLandingPage(invitationId, true), 'feedback');
  assert.equal(getCustomerLandingPage(undefined, true), 'cart');
});

test('unauthenticated invitation visitors are routed to login after auth initialization', () => {
  assert.equal(shouldRedirectFeedbackToLogin(invitationId, false, undefined), true);
  assert.equal(shouldRedirectFeedbackToLogin(invitationId, true, undefined), false);
  assert.equal(shouldRedirectFeedbackToLogin(invitationId, false, 'customer'), false);
});
