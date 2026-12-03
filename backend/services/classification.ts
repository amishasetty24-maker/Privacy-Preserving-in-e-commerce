import type { UrlRiskLevel } from './urlAnalyzerService.ts';
import {
  AUTHORIZED_KANSO_SENDER,
  isAuthorizedKansoSender,
} from '../../shared/officialSender.ts';

export { AUTHORIZED_KANSO_SENDER, isAuthorizedKansoSender };

export type AuthenticationResult = 'PASS' | 'FAIL' | 'NOT_AVAILABLE';

export interface ClassificationEvidence {
  senderEmail: string;
  authentication: {
    originalHeadersAvailable: boolean;
    authenticationResultsAvailable: boolean;
    spf: AuthenticationResult;
    dkim: AuthenticationResult;
    dmarc: AuthenticationResult;
    headerFromAlignment: AuthenticationResult;
  };
  order: {
    orderId: string | null;
    apiAvailable: boolean;
    orderFound: boolean | null;
    ownershipMismatch: boolean;
    ownershipVerified: boolean | null;
    claimedEvent: string | null;
    actualStatus: string | null;
    historicalEventMatch: boolean | null;
    claimedAmount: number | null;
    amountMatches: boolean | null;
    claimedPaymentStatus: string | null;
    paymentStatusMatches: boolean | null;
  };
  urlRisk: UrlRiskLevel;
  contentRiskIndicators: string[];
  mlPrediction: 'PHISHING' | 'LEGITIMATE' | 'UNAVAILABLE';
  mlProbability: number | null;
  mlThreshold: number | null;
}

export interface ClassificationDecision {
  finalResult: 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';
  explanation: string;
  reasons: string[];
}

const CONTENT_RISK_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: 'Requests a password, payment credential, or one-time code',
    pattern:
      /\b(?:enter|send|share|reply with|provide|submit|confirm|verify)\s+(?:your\s+)?(?:password|passcode|one[- ]time code|security code|otp|card number|banking login|credentials|credit card)\b/i,
  },
  {
    label: 'Uses an account-lock or identity-verification lure',
    pattern:
      /\b(?:verify|confirm|unlock|restore)\s+your\s+(?:account|identity|payment|card)\b|\baccount.{0,50}(?:suspend|locked|closure)\b/i,
  },
  {
    label: 'Uses coercive urgency or threat language',
    pattern:
      /\b(?:immediately|within\s+\d+\s*(?:hours?|minutes?)|today).{0,80}\b(?:cancel|suspend|penalty|fee|account|order)\b|\b(?:cancel|suspend|penalty|fee|account|order).{0,80}\b(?:immediately|within\s+\d+\s*(?:hours?|minutes?)|today)\b/i,
  },
];

export function detectContentRiskIndicators(text: string): string[] {
  return CONTENT_RISK_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ label }) => label);
}

function addIndependentRiskSignals(
  reasons: string[],
  evidence: ClassificationEvidence
): void {
  if (evidence.urlRisk === 'SUSPICIOUS' || evidence.urlRisk === 'DANGEROUS') {
    reasons.push(`URL RISK: URL inspection reported ${evidence.urlRisk.toLowerCase()} links.`);
  }
  for (const indicator of evidence.contentRiskIndicators) {
    reasons.push(`CONTENT RISK: ${indicator}.`);
  }
  if (evidence.mlPrediction === 'PHISHING') {
    const probability =
      evidence.mlProbability === null
        ? 'unavailable'
        : `${(evidence.mlProbability * 100).toFixed(1)}%`;
    const threshold =
      evidence.mlThreshold === null ? '' : ` (threshold ${(evidence.mlThreshold * 100).toFixed(1)}%)`;
    reasons.push(
      `ML RISK: The separate classifier reports ${probability} phishing probability${threshold}; this signal does not independently determine the final classification.`
    );
  }
}

export function classifyEmailEvidence(evidence: ClassificationEvidence): ClassificationDecision {
  const sender = evidence.senderEmail.replace(/\s+/g, '').toLowerCase();
  const normalizedAuthorizedSender = AUTHORIZED_KANSO_SENDER.replace(/\s+/g, '').toLowerCase();
  const reasons: string[] = [];

  if (!isAuthorizedKansoSender(evidence.senderEmail)) {
    const explanation = `Received sender ${sender || '(not available)'} does not exactly match the authorized Kanso Goods sender ${normalizedAuthorizedSender}. Matching order details do not establish sender authenticity.`;
    reasons.push(`UNVERIFIED: ${explanation}`);
    addIndependentRiskSignals(reasons, evidence);
    return { finalResult: 'UNVERIFIED', explanation, reasons };
  }

  const issues: string[] = [];
  if (!evidence.authentication.originalHeadersAvailable) {
    issues.push('original delivery headers are unavailable');
  }
  if (!evidence.authentication.authenticationResultsAvailable) {
    issues.push('no Authentication-Results evidence is available');
  }
  for (const [label, result] of [
    ['SPF', evidence.authentication.spf],
    ['DKIM', evidence.authentication.dkim],
    ['DMARC', evidence.authentication.dmarc],
    ['Header From alignment', evidence.authentication.headerFromAlignment],
  ] as const) {
    if (result !== 'PASS') {
      issues.push(`${label} is ${result.toLowerCase().replace('_', ' ')}`);
    }
  }

  if (!evidence.order.orderId) {
    issues.push('the message has no verifiable order ID');
  } else if (!evidence.order.apiAvailable) {
    issues.push('the order verification service is unavailable');
  } else if (evidence.order.orderFound !== true) {
    issues.push(`order ${evidence.order.orderId} could not be verified`);
  } else if (evidence.order.ownershipMismatch || evidence.order.ownershipVerified !== true) {
    issues.push('order ownership could not be verified for this account');
  } else {
    if (!evidence.order.claimedEvent) {
      issues.push('the message does not contain a verifiable business event');
    } else if (evidence.order.historicalEventMatch !== true) {
      issues.push(
        `claimed event ${evidence.order.claimedEvent} is not supported by the order status history`
      );
    }
    if (evidence.order.claimedAmount !== null && evidence.order.amountMatches !== true) {
      issues.push('the claimed amount or currency does not match the order');
    }
    if (
      evidence.order.claimedPaymentStatus !== null &&
      evidence.order.paymentStatusMatches !== true
    ) {
      issues.push('the claimed payment status is not supported by the order history');
    }
  }

  if (evidence.urlRisk === 'SUSPICIOUS' || evidence.urlRisk === 'DANGEROUS') {
    issues.push(`URL inspection found ${evidence.urlRisk.toLowerCase()} links`);
  }
  if (evidence.contentRiskIndicators.length > 0) {
    issues.push(...evidence.contentRiskIndicators);
  }

  const finalResult = issues.length === 0 ? 'VERIFIED' : 'SUSPICIOUS';
  const explanation =
    finalResult === 'VERIFIED'
      ? 'The exact authorized sender has passing header-reported authentication; account ownership and the claimed event, amount, and payment details match the order records, with no critical content or URL risks.'
      : `The exact authorized sender address matches, but ${issues.join('; ')}. The message cannot be fully verified.`;

  reasons.push(`${finalResult}: ${explanation}`);
  addIndependentRiskSignals(reasons, evidence);

  return { finalResult, explanation, reasons };
}
