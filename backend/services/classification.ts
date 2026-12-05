import type { UrlRiskLevel } from './urlAnalyzerService.ts';
import {
  AUTHORIZED_KANSO_SENDER,
  isAuthorizedKansoSender,
} from '../../shared/officialSender.ts';

export { AUTHORIZED_KANSO_SENDER, isAuthorizedKansoSender };

export type AuthenticationResult = 'PASS' | 'FAIL' | 'NOT_AVAILABLE';

export interface FeedbackClassificationEvidence {
  apiAvailable: boolean;
  invitationFound: boolean;
  orderFound: boolean;
  ownershipVerified: boolean;
  actualOrderId: string | null;
  actualOrderStatus: string | null;
  orderRequired?: boolean;
  orderDeliveryRequired?: boolean;
  orderDelivered: boolean;
  invitationCategory?: string | null;
  claimedCategoryMatches?: boolean;
  invitationStatus: string | null;
  invitationValid: boolean;
  claimedOrderMatches: boolean;
  approvedLinkMatches: boolean;
}

export interface PaymentInvoiceClassificationEvidence {
  apiAvailable: boolean;
  transactionFound: boolean;
  invoiceFound: boolean;
  transactionReferenceMatches: boolean;
  invoiceNumberMatches: boolean;
  recordsMatch: boolean;
  orderFound: boolean;
  customerOwnershipVerified: boolean;
  amountMatches: boolean;
  currencyMatches: boolean;
  transactionStatus: string | null;
  transactionPaid: boolean;
  claimedPaymentStatusMatches: boolean;
  invoiceStatus: string | null;
  invoiceStatusValid: boolean;
  invoiceDateMatches: boolean;
}

export interface ReturnsRefundsClassificationEvidence {
  apiAvailable: boolean;
  verified: boolean;
  returnRequestFound: boolean;
  returnRequestIdMatches: boolean;
  orderOwnershipVerified: boolean;
  customerOwnershipVerified: boolean;
  recipientEmailMatches: boolean;
  returnStatus: string | null;
  returnStatusMatches: boolean;
  refundRequired: boolean;
  refundReferenceFound: boolean;
  refundReferenceVerified: boolean;
  refundAmountMatches: boolean;
  refundCurrencyMatches: boolean;
  refundStatus: string | null;
  refundStatusMatches: boolean;
  originalTransactionReferenceVerified: boolean;
  refundableBalanceValid: boolean;
}

export interface ClassificationEvidence {
  senderEmail: string;
  communicationCategory?:
    | 'ORDER_AND_DELIVERY'
    | 'FEEDBACK_AND_REVIEWS'
    | 'PAYMENTS_AND_INVOICES'
    | 'RETURNS_AND_REFUNDS'
    | 'UNKNOWN';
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
  feedback?: FeedbackClassificationEvidence | null;
  paymentInvoice?: PaymentInvoiceClassificationEvidence | null;
  returnsRefunds?: ReturnsRefundsClassificationEvidence | null;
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

  if (evidence.communicationCategory === 'FEEDBACK_AND_REVIEWS') {
    const feedback = evidence.feedback;
    if (!feedback || !feedback.apiAvailable) {
      issues.push('the feedback invitation verification service is unavailable');
    } else if (!feedback.ownershipVerified) {
      issues.push('feedback invitation and order ownership could not be verified for this account');
    } else if ((feedback.orderRequired ?? true) && !feedback.orderFound) {
      issues.push('the order related to the feedback invitation could not be verified');
    } else if (
      (feedback.orderDeliveryRequired ?? feedback.orderRequired ?? true) &&
      !feedback.orderDelivered
    ) {
      issues.push('the related order is not verified as delivered');
    } else if (!feedback.invitationFound) {
      issues.push('no genuine feedback invitation was found');
    } else if (feedback.claimedCategoryMatches === false) {
      issues.push('the claimed feedback category does not match the invitation');
    } else if (!feedback.invitationValid) {
      issues.push(`feedback invitation is not valid (${feedback.invitationStatus || 'status unavailable'})`);
    } else if (!feedback.claimedOrderMatches) {
      issues.push('the claimed order reference does not match the feedback invitation');
    } else if (!feedback.approvedLinkMatches) {
      issues.push('the feedback link does not match the approved invitation destination');
    }
  } else if (evidence.communicationCategory === 'PAYMENTS_AND_INVOICES') {
    const paymentInvoice = evidence.paymentInvoice;
    if (!paymentInvoice || !paymentInvoice.apiAvailable) {
      issues.push('the payment and invoice verification service is unavailable');
    } else {
      if (!paymentInvoice.transactionFound || !paymentInvoice.transactionReferenceMatches) {
        issues.push('the claimed payment transaction reference could not be verified');
      }
      if (!paymentInvoice.invoiceFound || !paymentInvoice.invoiceNumberMatches) {
        issues.push('the claimed invoice number could not be verified');
      }
      if (!paymentInvoice.recordsMatch) {
        issues.push('the transaction and invoice do not form a matching record pair');
      }
      if (!paymentInvoice.orderFound) {
        issues.push('the payment and invoice do not match the claimed order');
      }
      if (!paymentInvoice.customerOwnershipVerified) {
        issues.push('customer ownership of the transaction and invoice could not be verified');
      }
      if (!paymentInvoice.amountMatches || !paymentInvoice.currencyMatches) {
        issues.push('the claimed amount or currency does not match the stored order and payment records');
      }
      if (!paymentInvoice.transactionPaid || !paymentInvoice.claimedPaymentStatusMatches) {
        issues.push('the transaction is not verified as paid or the claimed payment status does not match');
      }
      if (!paymentInvoice.invoiceStatusValid) {
        issues.push(`the invoice status is not valid (${paymentInvoice.invoiceStatus || 'unavailable'})`);
      }
      if (!paymentInvoice.invoiceDateMatches) {
        issues.push('the claimed invoice date does not match the stored invoice');
      }
    }
  } else if (evidence.communicationCategory === 'RETURNS_AND_REFUNDS') {
    const returnsRefunds = evidence.returnsRefunds;
    if (!returnsRefunds || !returnsRefunds.apiAvailable) {
      issues.push('the returns and refunds verification service is unavailable');
    } else {
      if (!returnsRefunds.returnRequestFound || !returnsRefunds.returnRequestIdMatches) {
        issues.push('the claimed return request could not be verified');
      }
      if (!returnsRefunds.orderOwnershipVerified) {
        issues.push('the return request does not match the owned order');
      }
      if (!returnsRefunds.customerOwnershipVerified) {
        issues.push('customer ownership of the return request could not be verified');
      }
      if (!returnsRefunds.recipientEmailMatches) {
        issues.push('the email recipient does not match the authenticated customer');
      }
      if (!returnsRefunds.returnStatusMatches) {
        issues.push(`the claimed return status does not match the stored status (${returnsRefunds.returnStatus || 'unavailable'})`);
      }
      if (returnsRefunds.refundRequired) {
        if (!returnsRefunds.refundReferenceFound || !returnsRefunds.refundReferenceVerified) {
          issues.push('the claimed refund reference could not be verified');
        }
        if (!returnsRefunds.refundAmountMatches || !returnsRefunds.refundCurrencyMatches) {
          issues.push('the claimed refund amount or currency does not match the stored refund');
        }
        if (!returnsRefunds.refundStatusMatches) {
          issues.push(`the claimed refund status does not match the stored status (${returnsRefunds.refundStatus || 'unavailable'})`);
        }
        if (!returnsRefunds.originalTransactionReferenceVerified) {
          issues.push('the original payment transaction reference could not be verified');
        }
        if (!returnsRefunds.refundableBalanceValid) {
          issues.push('the refund exceeds the original transaction or remaining refundable balance');
        }
      }
      if (!returnsRefunds.verified) {
        issues.push('the returns and refunds verification API did not confirm all required claims');
      }
    }
  } else {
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
      ? evidence.communicationCategory === 'FEEDBACK_AND_REVIEWS'
        ? 'The exact authorized sender has passing header-reported authentication; the valid feedback invitation and its category and approved link match this customer, and any linked order is verified with no critical content or URL risks.'
        : evidence.communicationCategory === 'PAYMENTS_AND_INVOICES'
          ? 'The exact authorized sender has passing header-reported authentication; the paid transaction, valid invoice, matching order, customer ownership, amount, and currency are verified with no critical content or URL risks.'
          : evidence.communicationCategory === 'RETURNS_AND_REFUNDS'
            ? 'The exact authorized sender has passing header-reported authentication; the return request, owned order, current return status, and any claimed simulated refund match stored records, with no critical content or URL risks.'
        : 'The exact authorized sender has passing header-reported authentication; account ownership and the claimed event, amount, and payment details match the order records, with no critical content or URL risks.'
      : `The exact authorized sender address matches, but ${issues.join('; ')}. The message cannot be fully verified.`;

  reasons.push(`${finalResult}: ${explanation}`);
  addIndependentRiskSignals(reasons, evidence);

  return { finalResult, explanation, reasons };
}
