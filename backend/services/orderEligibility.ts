export interface DemoTestOrderEligibility {
  eligible: boolean;
  reason: string;
}

export function getDemoTestOrderEligibility(order: {
  id: string;
  customer_email: string;
  payment_method?: string;
}): DemoTestOrderEligibility {
  const emailDomain = order.customer_email.trim().toLowerCase().split('@').pop();
  const paymentMethod = order.payment_method?.trim().toLowerCase();
  const reasons = [
    /^(?:TEST|DEMO)[-_]/i.test(order.id) ? 'TEST/DEMO order ID' : null,
    emailDomain === 'example.com' ? 'example.com fixture email' : null,
    paymentMethod === 'demo test order (simulated)' ? 'explicit simulated TEST payment method' : null,
  ].filter((reason): reason is string => reason !== null);
  return reasons.length
    ? { eligible: true, reason: reasons.join(', ') }
    : { eligible: false, reason: 'order ID, email fixture, and payment method have no TEST marker' };
}

export function isDemoTestOrder(order: {
  id: string;
  customer_email: string;
  payment_method?: string;
}): boolean {
  return getDemoTestOrderEligibility(order).eligible;
}
