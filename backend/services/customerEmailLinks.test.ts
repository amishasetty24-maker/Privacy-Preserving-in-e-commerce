import assert from 'node:assert/strict';
import test from 'node:test';
import { env } from '../config/env.ts';
import { buildFeedbackInvitationUrl, buildOrderTrackingUrl } from './customerEmailLinks.ts';

test('customer email links use the configured localhost base URL and keep their route parameters', () => {
  assert.equal(env.appBaseUrl, 'http://localhost:3000');

  const trackingUrl = new URL(buildOrderTrackingUrl('ORD / 42'));
  assert.equal(trackingUrl.origin, env.appBaseUrl);
  assert.equal(trackingUrl.pathname, '/');
  assert.equal(trackingUrl.searchParams.get('app'), 'ecommerce');
  assert.equal(trackingUrl.searchParams.get('track'), 'ORD / 42');

  const invitationUrl = new URL(buildFeedbackInvitationUrl('token/with+reserved=chars'));
  assert.equal(invitationUrl.origin, env.appBaseUrl);
  assert.equal(invitationUrl.pathname, '/');
  assert.equal(invitationUrl.searchParams.get('app'), 'ecommerce');
  assert.equal(invitationUrl.searchParams.get('feedback_invitation'), 'token/with+reserved=chars');
});

test('all customer email link builders honor the same explicitly configured base URL', () => {
  const configuredBaseUrl = 'https://shop.example.test/store/';
  assert.equal(
    new URL(buildOrderTrackingUrl('ORD-1', configuredBaseUrl)).origin,
    'https://shop.example.test'
  );
  assert.equal(
    new URL(buildFeedbackInvitationUrl('invitation-1', configuredBaseUrl)).origin,
    'https://shop.example.test'
  );
});
