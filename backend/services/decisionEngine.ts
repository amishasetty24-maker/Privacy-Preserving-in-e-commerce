import { env } from '../config/env.ts';
import { phishingDb } from '../database/phishingDb.ts';
import { logPhishingSecurityEvent } from '../middleware/securityLogger.ts';
import {
  AUTHORIZED_KANSO_SENDER,
  classifyEmailEvidence,
  detectContentRiskIndicators,
  isAuthorizedKansoSender,
  type ReturnsRefundsClassificationEvidence,
} from './classification.ts';
import type { ParsedEmailFields } from './emailAnalyzerService.ts';
import { predictEmailWithMl, type MlPredictionResult } from './mlInferenceService.ts';
import { analyzeExtractedUrls, type UrlAnalysisReport } from './urlAnalyzerService.ts';
import type { FeedbackVerificationResult } from './feedbackVerification.ts';

export type FinalVerdict = 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';

export interface OrderVerificationResult {
  checked: boolean;
  api_available: boolean;
  order_id: string | null;
  order_exists: boolean | null;
  order_found: boolean | null;
  ownership_mismatch: boolean;
  actual_status: string | null;
  claimed_status: string | null;
  claimed_event: string | null;
  status_matches: boolean | null;
  ownership_verified: boolean | null;
  payment_status: 'PENDING' | 'PAID' | 'REFUNDED' | null;
  claimed_payment_status: 'PENDING' | 'PAID' | 'REFUNDED' | null;
  payment_status_matches: boolean | null;
  actual_amount: number | null;
  actual_currency: string | null;
  amount_matches: boolean | null;
  historical_statuses: Array<{
    status: string;
    payment_status?: string | null;
    timestamp: string;
  }>;
  historical_event_match: boolean | null;
  explanation: string;
}

export interface SenderVerificationResult {
  sender_email: string;
  authorized_sender: string;
  trusted: boolean;
  exact_authorized_sender: boolean;
  original_headers_available: boolean;
  authentication_results_available: boolean;
  header_from_alignment: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  spf: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dkim: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dmarc: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  organization_name: string | null;
  explanation: string;
}

export interface PaymentInvoiceVerificationResult {
  api_available: boolean;
  transaction_found: boolean;
  invoice_found: boolean;
  transaction_reference_matches: boolean;
  invoice_number_matches: boolean;
  records_match: boolean;
  order_found: boolean;
  customer_ownership_verified: boolean;
  amount_matches: boolean;
  currency_matches: boolean;
  transaction_status: string | null;
  transaction_paid: boolean;
  claimed_payment_status_matches: boolean;
  invoice_status: string | null;
  invoice_status_valid: boolean;
  invoice_date: string | null;
  invoice_date_matches: boolean;
  actual_amount: number | null;
  actual_currency: string | null;
  explanation: string;
}

export interface ReturnsRefundsVerificationResult extends ReturnsRefundsClassificationEvidence {
  api_available: boolean;
  verified: boolean;
  return_request_found: boolean;
  return_request_id_matches: boolean;
  order_ownership_verified: boolean;
  customer_ownership_verified: boolean;
  recipient_email_matches: boolean;
  return_status: string | null;
  return_status_matches: boolean;
  refund_required: boolean;
  refund_reference_found: boolean;
  refund_reference_verified: boolean;
  refund_amount_matches: boolean;
  refund_currency_matches: boolean;
  refund_status: string | null;
  refund_status_matches: boolean;
  original_transaction_reference_verified: boolean;
  refundable_balance_valid: boolean;
  actual_refund_amount: number | null;
  actual_refund_currency: string | null;
  explanation: string;
}

export interface FullPhishingAnalysisResult {
  final_result: FinalVerdict;
  communication_category: ParsedEmailFields['communicationCategory'];
  classification_explanation: string;
  reasons: string[];
  ai_explanation: string;
  extracted: {
    sender_email: string;
    recipient_email: string;
    subject: string;
    body_preview: string;
    urls: string[];
    feedback_invitation_id: string | null;
    feedback_url: string | null;
    order_id: string | null;
    claimed_status: string | null;
    claimed_status_raw: string | null;
    claimed_event: string | null;
    email_date: string | null;
    reply_to: string;
    claimed_amount: number | null;
    claimed_currency: string | null;
    claimed_payment_status: 'PENDING' | 'PAID' | 'REFUNDED' | null;
    transaction_reference: string | null;
    invoice_number: string | null;
    invoice_date: string | null;
    return_request_id: string | null;
    refund_reference: string | null;
    claimed_return_status: string | null;
    claimed_refund_status: 'PENDING' | 'COMPLETED' | 'FAILED' | null;
    claimed_refund_amount: number | null;
    claimed_refund_currency: string | null;
    claimed_return_reason: string | null;
  };
  checks: {
    sender_verification: SenderVerificationResult;
    ml_analysis: MlPredictionResult;
    url_analysis: UrlAnalysisReport;
    content_analysis: {
      suspicious_indicators: string[];
    };
    feedback_verification: FeedbackVerificationResult | null;
    payment_invoice_verification: PaymentInvoiceVerificationResult | null;
    returns_refunds_verification: ReturnsRefundsVerificationResult | null;
    communication_category: ParsedEmailFields['communicationCategory'];
    order_verification: OrderVerificationResult;
  };
}

const PAYMENT_INVOICE_UNAVAILABLE: PaymentInvoiceVerificationResult = {
  api_available: false,
  transaction_found: false,
  invoice_found: false,
  transaction_reference_matches: false,
  invoice_number_matches: false,
  records_match: false,
  order_found: false,
  customer_ownership_verified: false,
  amount_matches: false,
  currency_matches: false,
  transaction_status: null,
  transaction_paid: false,
  claimed_payment_status_matches: false,
  invoice_status: null,
  invoice_status_valid: false,
  invoice_date: null,
  invoice_date_matches: false,
  actual_amount: null,
  actual_currency: null,
  explanation: 'Payment and invoice verification service is unavailable.',
};

const RETURNS_REFUNDS_UNAVAILABLE: ReturnsRefundsVerificationResult = {
  api_available: false,
  verified: false,
  return_request_found: false,
  return_request_id_matches: false,
  order_ownership_verified: false,
  customer_ownership_verified: false,
  recipient_email_matches: false,
  return_status: null,
  return_status_matches: false,
  refund_required: false,
  refund_reference_found: false,
  refund_reference_verified: false,
  refund_amount_matches: false,
  refund_currency_matches: false,
  refund_status: null,
  refund_status_matches: false,
  original_transaction_reference_verified: false,
  refundable_balance_valid: false,
  actual_refund_amount: null,
  actual_refund_currency: null,
  explanation: 'Returns and refunds verification service is unavailable.',
  apiAvailable: false,
  returnRequestFound: false,
  returnRequestIdMatches: false,
  orderOwnershipVerified: false,
  customerOwnershipVerified: false,
  recipientEmailMatches: false,
  returnStatus: null,
  returnStatusMatches: false,
  refundRequired: false,
  refundReferenceFound: false,
  refundReferenceVerified: false,
  refundAmountMatches: false,
  refundCurrencyMatches: false,
  refundStatus: null,
  refundStatusMatches: false,
  originalTransactionReferenceVerified: false,
  refundableBalanceValid: false,
};

export async function verifyReturnsRefundsViaEcommerceApi(
  parsed: ParsedEmailFields,
  customerEmail: string,
  requesterRole: 'customer' | 'admin',
  fetchImpl: typeof fetch = fetch
): Promise<ReturnsRefundsVerificationResult> {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${env.port}/api/verify-return-refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Api-Key': env.interAppApiKey,
      },
      body: JSON.stringify({
        return_request_id: parsed.returnRequestId,
        order_id: parsed.orderId,
        claimed_return_status: parsed.claimedReturnStatus,
        refund_claimed: parsed.refundClaimed,
        refund_reference: parsed.refundReference,
        claimed_refund_status: parsed.claimedRefundStatus,
        claimed_refund_amount: parsed.claimedRefundAmount,
        claimed_refund_currency: parsed.claimedRefundCurrency,
        transaction_reference: parsed.transactionReference,
        requester_email: customerEmail,
        email_recipient: parsed.recipientEmail,
        requester_role: requesterRole,
      }),
    });
    if (!response.ok) {
      return {
        ...RETURNS_REFUNDS_UNAVAILABLE,
        explanation: `Returns and refunds verification service returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as Partial<ReturnsRefundsVerificationResult>;
    const requiredBooleanFields: Array<keyof ReturnsRefundsVerificationResult> = [
      'api_available',
      'verified',
      'return_request_found',
      'return_request_id_matches',
      'order_ownership_verified',
      'customer_ownership_verified',
      'recipient_email_matches',
      'return_status_matches',
      'refund_required',
      'refund_reference_found',
      'refund_reference_verified',
      'refund_amount_matches',
      'refund_currency_matches',
      'refund_status_matches',
      'original_transaction_reference_verified',
      'refundable_balance_valid',
    ];
    if (
      requiredBooleanFields.some((field) => typeof data[field] !== 'boolean') ||
      typeof data.explanation !== 'string' ||
      ['return_status', 'refund_status', 'actual_refund_currency'].some(
        (field) =>
          data[field as keyof ReturnsRefundsVerificationResult] !== null &&
          typeof data[field as keyof ReturnsRefundsVerificationResult] !== 'string'
      ) ||
      (data.actual_refund_amount !== null &&
        (typeof data.actual_refund_amount !== 'number' ||
          !Number.isFinite(data.actual_refund_amount)))
    ) {
      return {
        ...RETURNS_REFUNDS_UNAVAILABLE,
        explanation: 'Returns and refunds verification service returned an invalid response.',
      };
    }
    return {
      ...RETURNS_REFUNDS_UNAVAILABLE,
      ...data,
      api_available: data.api_available === true,
      apiAvailable: data.api_available === true,
      returnRequestFound: data.return_request_found === true,
      returnRequestIdMatches: data.return_request_id_matches === true,
      orderOwnershipVerified: data.order_ownership_verified === true,
      customerOwnershipVerified: data.customer_ownership_verified === true,
      recipientEmailMatches: data.recipient_email_matches === true,
      recipient_email_matches: data.recipient_email_matches === true,
      returnStatus: data.return_status ?? null,
      returnStatusMatches: data.return_status_matches === true,
      refundRequired: data.refund_required === true,
      refundReferenceFound: data.refund_reference_found === true,
      refundReferenceVerified: data.refund_reference_verified === true,
      refundAmountMatches: data.refund_amount_matches === true,
      refundCurrencyMatches: data.refund_currency_matches === true,
      refundStatus: data.refund_status ?? null,
      refundStatusMatches: data.refund_status_matches === true,
      originalTransactionReferenceVerified:
        data.original_transaction_reference_verified === true,
      refundableBalanceValid: data.refundable_balance_valid === true,
    };
  } catch {
    return RETURNS_REFUNDS_UNAVAILABLE;
  }
}

export async function verifyPaymentInvoiceViaEcommerceApi(
  transactionReference: string | null,
  invoiceNumber: string | null,
  orderId: string | null,
  claimedAmount: number | null,
  claimedCurrency: string | null,
  claimedPaymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | null,
  claimedInvoiceDate: string | null,
  customerEmail: string,
  requesterRole: 'customer' | 'admin',
  fetchImpl: typeof fetch = fetch
): Promise<PaymentInvoiceVerificationResult> {
  const verifyEndpoint = `http://127.0.0.1:${env.port}/api/verify-payment-invoice`;
  try {
    const response = await fetchImpl(verifyEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Api-Key': env.interAppApiKey,
      },
      body: JSON.stringify({
        transaction_reference: transactionReference,
        invoice_number: invoiceNumber,
        order_id: orderId,
        claimed_amount: claimedAmount,
        claimed_currency: claimedCurrency,
        claimed_payment_status: claimedPaymentStatus,
        claimed_invoice_date: claimedInvoiceDate,
        requester_email: customerEmail,
        requester_role: requesterRole,
      }),
    });
    if (!response.ok) {
      return {
        ...PAYMENT_INVOICE_UNAVAILABLE,
        explanation: `Payment and invoice verification service returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as Partial<PaymentInvoiceVerificationResult>;
    const requiredBooleanFields: Array<keyof PaymentInvoiceVerificationResult> = [
      'api_available',
      'transaction_found',
      'invoice_found',
      'transaction_reference_matches',
      'invoice_number_matches',
      'records_match',
      'order_found',
      'customer_ownership_verified',
      'amount_matches',
      'currency_matches',
      'transaction_paid',
      'claimed_payment_status_matches',
      'invoice_status_valid',
      'invoice_date_matches',
    ];
    if (
      requiredBooleanFields.some((field) => typeof data[field] !== 'boolean') ||
      typeof data.explanation !== 'string' ||
      ['transaction_status', 'invoice_status', 'invoice_date', 'actual_currency'].some(
        (field) => data[field as keyof PaymentInvoiceVerificationResult] !== null &&
          typeof data[field as keyof PaymentInvoiceVerificationResult] !== 'string'
      ) ||
      (data.actual_amount !== null &&
        (typeof data.actual_amount !== 'number' || !Number.isFinite(data.actual_amount)))
    ) {
      return {
        ...PAYMENT_INVOICE_UNAVAILABLE,
        explanation: 'Payment and invoice verification service returned an invalid response.',
      };
    }
    return {
      ...PAYMENT_INVOICE_UNAVAILABLE,
      ...data,
      api_available: data.api_available === true,
    } as PaymentInvoiceVerificationResult;
  } catch {
    return PAYMENT_INVOICE_UNAVAILABLE;
  }
}

async function verifyOrderViaEcommerceApi(
  orderId: string,
  claimedStatus: string | null,
  claimedEvent: string | null,
  claimedAmount: number | null,
  claimedCurrency: string | null,
  claimedPaymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | null,
  customerEmail: string,
  requesterRole: 'customer' | 'admin'
): Promise<OrderVerificationResult> {
  const verifyEndpoint = `http://127.0.0.1:${env.port}/api/verify-order`;

  try {
    const response = await fetch(verifyEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Api-Key': env.interAppApiKey,
      },
      body: JSON.stringify({
        order_id: orderId,
        claimed_status: claimedStatus,
        claimed_event: claimedEvent,
        requester_email: customerEmail,
        requester_role: requesterRole,
        claimed_amount: claimedAmount,
        claimed_currency: claimedCurrency,
        claimed_payment_status: claimedPaymentStatus,
      }),
    });

    if (!response.ok) {
      return {
        checked: true,
        api_available: false,
        order_id: orderId,
        order_exists: null,
        order_found: null,
        ownership_mismatch: false,
        actual_status: null,
        claimed_status: claimedStatus,
        claimed_event: claimedEvent,
        status_matches: null,
        ownership_verified: null,
        payment_status: null,
        claimed_payment_status: claimedPaymentStatus,
        payment_status_matches: null,
        actual_amount: null,
        actual_currency: null,
        amount_matches: null,
        historical_statuses: [],
        historical_event_match: null,
        explanation: `E-commerce order verification service returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as {
      order_found: boolean;
      order_exists?: boolean;
      ownership_mismatch?: boolean;
      actual_status: string | null;
      status_matches: boolean | null;
      historical_event_match?: boolean | null;
      ownership_verified?: boolean;
      payment_status?: 'PENDING' | 'PAID' | 'REFUNDED';
      payment_status_matches?: boolean | null;
      total_amount?: number;
      currency?: string;
      amount_matches?: boolean | null;
      historical_statuses?: Array<{
        status: string;
        payment_status?: string | null;
        timestamp: string;
      }>;
    };

    if (data.ownership_mismatch) {
      return {
        checked: true,
        api_available: true,
        order_id: orderId,
        order_exists: true,
        order_found: true,
        ownership_mismatch: true,
        actual_status: null,
        claimed_status: claimedStatus,
        claimed_event: claimedEvent,
        status_matches: null,
        ownership_verified: false,
        payment_status: null,
        claimed_payment_status: claimedPaymentStatus,
        payment_status_matches: null,
        actual_amount: null,
        actual_currency: null,
        amount_matches: null,
        historical_statuses: [],
        historical_event_match: null,
        explanation: `Order ${orderId} exists in Kanso Goods, but it does not belong to the signed-in customer account. Sign in with the Kanso Goods account that owns this order. No order details were disclosed.`,
      };
    }

    const historicalEventMatch = data.historical_event_match ?? data.status_matches;

    if (!data.order_found) {
      return {
        checked: true,
        api_available: true,
        order_id: orderId,
        order_exists: data.order_exists ?? false,
        order_found: false,
        ownership_mismatch: false,
        actual_status: null,
        claimed_status: claimedStatus,
        claimed_event: claimedEvent,
        status_matches: null,
        ownership_verified: false,
        payment_status: null,
        claimed_payment_status: claimedPaymentStatus,
        payment_status_matches: null,
        actual_amount: null,
        actual_currency: null,
        amount_matches: null,
        historical_statuses: [],
        historical_event_match: null,
        explanation: `Order ID ${orderId} was not found for your account in Kanso Goods records.`,
      };
    }

    if (claimedEvent && historicalEventMatch === false) {
      return {
        checked: true,
        api_available: true,
        order_id: orderId,
        order_exists: true,
        order_found: true,
        ownership_mismatch: false,
        actual_status: data.actual_status,
        claimed_status: claimedStatus,
        claimed_event: claimedEvent,
        status_matches: false,
        ownership_verified: true,
        payment_status: data.payment_status || null,
        claimed_payment_status: claimedPaymentStatus,
        payment_status_matches: data.payment_status_matches ?? null,
        actual_amount: typeof data.total_amount === 'number' ? data.total_amount : null,
        actual_currency: data.currency || null,
        amount_matches: data.amount_matches ?? null,
        historical_statuses: data.historical_statuses || [],
        historical_event_match: historicalEventMatch,
        explanation: `The email claims event ${claimedEvent}, but that event is not supported by the order status history (current status: ${data.actual_status}).`,
      };
    }

    return {
      checked: true,
      api_available: true,
      order_id: orderId,
      order_exists: true,
      order_found: true,
      ownership_mismatch: false,
      actual_status: data.actual_status,
      claimed_status: claimedStatus,
      claimed_event: claimedEvent,
      status_matches: claimedEvent ? historicalEventMatch : null,
      ownership_verified: true,
      payment_status: data.payment_status || null,
      claimed_payment_status: claimedPaymentStatus,
      payment_status_matches: data.payment_status_matches ?? null,
      actual_amount: typeof data.total_amount === 'number' ? data.total_amount : null,
      actual_currency: data.currency || null,
      amount_matches: data.amount_matches ?? null,
      historical_statuses: data.historical_statuses || [],
      historical_event_match: claimedEvent ? historicalEventMatch : null,
      explanation: claimedEvent
        ? `Order ${orderId} exists on your account; claimed event ${claimedEvent} is supported by its status history (current status: ${data.actual_status}).`
        : `Order ${orderId} exists on your account (actual status: ${data.actual_status}), though no specific status change claim was detected in the email.`,
    };
  } catch (err) {
    return {
      checked: true,
      api_available: false,
      order_id: orderId,
      order_exists: null,
      order_found: null,
      ownership_mismatch: false,
      actual_status: null,
      claimed_status: claimedStatus,
      claimed_event: claimedEvent,
      status_matches: null,
      ownership_verified: null,
      payment_status: null,
      claimed_payment_status: claimedPaymentStatus,
      payment_status_matches: null,
      actual_amount: null,
      actual_currency: null,
      amount_matches: null,
      historical_statuses: [],
      historical_event_match: null,
      explanation:
        err instanceof Error
          ? `E-commerce verification service unreachable (${err.message}).`
          : 'E-commerce verification service unavailable.',
    };
  }
}

async function verifyFeedbackViaEcommerceApi(
  invitationId: string | null,
  orderId: string | null,
  feedbackCategory: ParsedEmailFields['feedbackCategory'],
  feedbackUrl: string | null,
  customerEmail: string,
  requesterRole: 'customer' | 'admin'
): Promise<FeedbackVerificationResult> {
  const unavailable: FeedbackVerificationResult = {
    api_available: false,
    invitation_found: false,
    order_found: false,
    order_reference_required: false,
    order_delivery_required: false,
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
    explanation: 'Feedback invitation verification service is unavailable.',
  };
  const verifyEndpoint = `http://127.0.0.1:${env.port}/api/verify-feedback`;

  try {
    const response = await fetch(verifyEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Api-Key': env.interAppApiKey,
      },
      body: JSON.stringify({
        invitation_id: invitationId,
        claimed_order_id: orderId,
        claimed_category: feedbackCategory,
        claimed_feedback_url: feedbackUrl,
        requester_email: customerEmail,
        requester_role: requesterRole,
      }),
    });
    if (!response.ok) return unavailable;
    return (await response.json()) as FeedbackVerificationResult;
  } catch {
    return unavailable;
  }
}

export async function runFourCheckPhishingAnalysis(params: {
  parsed: ParsedEmailFields;
  authenticatedCustomerEmail: string;
  authenticatedUserId: number;
  authenticatedUserRole: 'customer' | 'admin';
  sourceType: 'pasted_text' | 'eml_upload';
  ipAddress: string;
}): Promise<FullPhishingAnalysisResult> {
  const {
    parsed,
    authenticatedCustomerEmail,
    authenticatedUserId,
    authenticatedUserRole,
    sourceType,
    ipAddress,
  } = params;

  // Check A: Machine Learning Analysis (TF-IDF + Logistic Regression)
  const mlAnalysis = predictEmailWithMl(parsed.subject, parsed.bodyText);

  // Check B: Exact sender identity and reported authentication evidence
  let senderVerification: SenderVerificationResult;
  const authorizedSender = AUTHORIZED_KANSO_SENDER;
  const exactMatch = isAuthorizedKansoSender(parsed.senderEmail);
  const authenticationPassed =
    parsed.originalHeadersAvailable &&
    parsed.authenticationResultsAvailable &&
    parsed.spf === 'PASS' &&
    parsed.dkim === 'PASS' &&
    parsed.dmarc === 'PASS' &&
    parsed.headerFromAlignment === 'PASS';
  if (!parsed.senderEmail) {
    senderVerification = {
      sender_email: '',
      authorized_sender: authorizedSender,
      trusted: false,
      exact_authorized_sender: false,
      original_headers_available: parsed.originalHeadersAvailable,
      authentication_results_available: parsed.authenticationResultsAvailable,
      header_from_alignment: parsed.headerFromAlignment,
      spf: parsed.spf,
      dkim: parsed.dkim,
      dmarc: parsed.dmarc,
      organization_name: null,
      explanation: `No single sender address could be extracted. The authorized sender is ${authorizedSender}.`,
    };
  } else {
    if (exactMatch) {
      senderVerification = {
        sender_email: parsed.senderEmail,
        authorized_sender: authorizedSender,
        trusted: authenticationPassed,
        exact_authorized_sender: true,
        original_headers_available: parsed.originalHeadersAvailable,
        authentication_results_available: parsed.authenticationResultsAvailable,
        header_from_alignment: parsed.headerFromAlignment,
        spf: parsed.spf,
        dkim: parsed.dkim,
        dmarc: parsed.dmarc,
        organization_name: 'Kanso Goods',
        explanation: authenticationPassed
          ? `The visible From address exactly matches ${authorizedSender}; available Authentication-Results report SPF, DKIM, DMARC, and Header From alignment as passing.`
          : `The visible From address exactly matches ${authorizedSender}, but authentication is incomplete or failed. A matching visible address alone does not establish genuine delivery.`,
      };
    } else {
      senderVerification = {
        sender_email: parsed.senderEmail,
        authorized_sender: authorizedSender,
        trusted: false,
        exact_authorized_sender: false,
        original_headers_available: parsed.originalHeadersAvailable,
        authentication_results_available: parsed.authenticationResultsAvailable,
        header_from_alignment: parsed.headerFromAlignment,
        spf: parsed.spf,
        dkim: parsed.dkim,
        dmarc: parsed.dmarc,
        organization_name: null,
        explanation: `Received sender ${parsed.senderEmail} does not exactly match the authorized Kanso Goods sender ${authorizedSender}.`,
      };
    }
  }

  // Check C: Static URL Analysis
  const urlAnalysis = analyzeExtractedUrls(parsed.urls, env.appUrl);

  const feedbackVerification =
    parsed.communicationCategory === 'FEEDBACK_AND_REVIEWS'
      ? await verifyFeedbackViaEcommerceApi(
          parsed.feedbackInvitationId,
          parsed.orderId,
          parsed.feedbackCategory,
          parsed.feedbackUrl,
          authenticatedCustomerEmail,
          authenticatedUserRole
        )
      : null;

  const paymentInvoiceVerification =
    parsed.communicationCategory === 'PAYMENTS_AND_INVOICES'
        ? await verifyPaymentInvoiceViaEcommerceApi(
            parsed.transactionReference,
            parsed.invoiceNumber,
            parsed.orderId,
            parsed.claimedAmount,
            parsed.claimedCurrency,
            parsed.claimedPaymentStatus,
            parsed.invoiceDate,
            authenticatedCustomerEmail,
            authenticatedUserRole
          )
        : null;

  const returnsRefundsVerification =
    parsed.communicationCategory === 'RETURNS_AND_REFUNDS'
      ? await verifyReturnsRefundsViaEcommerceApi(
          parsed,
          authenticatedCustomerEmail,
          authenticatedUserRole
        )
      : null;

  // Check D: E-commerce Order Verification via REST API
  let orderVerification: OrderVerificationResult;
  if (parsed.orderId && parsed.communicationCategory !== 'RETURNS_AND_REFUNDS') {
    orderVerification = await verifyOrderViaEcommerceApi(
      parsed.orderId,
      parsed.claimedStatus,
      parsed.claimedEvent,
      parsed.claimedAmount,
      parsed.claimedCurrency,
      parsed.claimedPaymentStatus,
      authenticatedCustomerEmail,
      authenticatedUserRole
    );
  } else {
    orderVerification = {
      checked: false,
      api_available: true,
      order_id: null,
      order_exists: null,
      order_found: null,
      ownership_mismatch: false,
      actual_status: null,
      claimed_status: parsed.claimedStatus,
      claimed_event: parsed.claimedEvent,
      status_matches: null,
      ownership_verified: null,
      payment_status: null,
      claimed_payment_status: parsed.claimedPaymentStatus,
      payment_status_matches: null,
      actual_amount: null,
      actual_currency: null,
      amount_matches: null,
      historical_statuses: [],
      historical_event_match: null,
      explanation:
        parsed.communicationCategory === 'RETURNS_AND_REFUNDS'
          ? 'Return/refund emails use the dedicated return verification endpoint.'
          : 'No order ID was found in the email to verify against e-commerce records.',
    };
  }

  const contentRiskIndicators = detectContentRiskIndicators(`${parsed.subject}\n${parsed.bodyText}`);
  const decision = classifyEmailEvidence({
    senderEmail: parsed.senderEmail,
    communicationCategory: parsed.communicationCategory,
    authentication: {
      originalHeadersAvailable: senderVerification.original_headers_available,
      authenticationResultsAvailable: senderVerification.authentication_results_available,
      spf: senderVerification.spf,
      dkim: senderVerification.dkim,
      dmarc: senderVerification.dmarc,
      headerFromAlignment: senderVerification.header_from_alignment,
    },
    order: {
      orderId: orderVerification.order_id,
      apiAvailable: orderVerification.api_available,
      orderFound: orderVerification.order_found,
      ownershipMismatch: orderVerification.ownership_mismatch,
      ownershipVerified: orderVerification.ownership_verified,
      claimedEvent: orderVerification.claimed_event,
      actualStatus: orderVerification.actual_status,
      historicalEventMatch: orderVerification.historical_event_match,
      claimedAmount: parsed.claimedAmount,
      amountMatches: orderVerification.amount_matches,
      claimedPaymentStatus: parsed.claimedPaymentStatus,
      paymentStatusMatches: orderVerification.payment_status_matches,
    },
    feedback: feedbackVerification
      ? {
          apiAvailable: feedbackVerification.api_available,
          invitationFound: feedbackVerification.invitation_found,
          orderFound: feedbackVerification.order_found,
          orderRequired: feedbackVerification.order_reference_required,
          orderDeliveryRequired: feedbackVerification.order_delivery_required,
          ownershipVerified: feedbackVerification.ownership_verified,
          actualOrderId: feedbackVerification.actual_order_id,
          actualOrderStatus: feedbackVerification.actual_order_status,
          orderDelivered: feedbackVerification.order_delivered,
          invitationCategory: feedbackVerification.invitation_category,
          claimedCategoryMatches: feedbackVerification.claimed_category_matches,
          invitationStatus: feedbackVerification.invitation_status,
          invitationValid: feedbackVerification.invitation_valid,
          claimedOrderMatches: feedbackVerification.claimed_order_matches,
          approvedLinkMatches: feedbackVerification.approved_link_matches,
        }
      : null,
    paymentInvoice: paymentInvoiceVerification
      ? {
          apiAvailable: paymentInvoiceVerification.api_available,
          transactionFound: paymentInvoiceVerification.transaction_found,
          invoiceFound: paymentInvoiceVerification.invoice_found,
          transactionReferenceMatches:
            paymentInvoiceVerification.transaction_reference_matches,
          invoiceNumberMatches: paymentInvoiceVerification.invoice_number_matches,
          recordsMatch: paymentInvoiceVerification.records_match,
          orderFound: paymentInvoiceVerification.order_found,
          customerOwnershipVerified:
            paymentInvoiceVerification.customer_ownership_verified,
          amountMatches: paymentInvoiceVerification.amount_matches,
          currencyMatches: paymentInvoiceVerification.currency_matches,
          transactionStatus: paymentInvoiceVerification.transaction_status,
          transactionPaid: paymentInvoiceVerification.transaction_paid,
          claimedPaymentStatusMatches:
            paymentInvoiceVerification.claimed_payment_status_matches,
          invoiceStatus: paymentInvoiceVerification.invoice_status,
          invoiceStatusValid: paymentInvoiceVerification.invoice_status_valid,
          invoiceDateMatches: paymentInvoiceVerification.invoice_date_matches,
        }
      : null,
    returnsRefunds: returnsRefundsVerification
        ? {
            apiAvailable: returnsRefundsVerification.api_available,
            verified: returnsRefundsVerification.verified,
            returnRequestFound: returnsRefundsVerification.return_request_found,
            returnRequestIdMatches: returnsRefundsVerification.return_request_id_matches,
            orderOwnershipVerified: returnsRefundsVerification.order_ownership_verified,
            customerOwnershipVerified:
              returnsRefundsVerification.customer_ownership_verified,
            recipientEmailMatches: returnsRefundsVerification.recipient_email_matches,
            returnStatus: returnsRefundsVerification.return_status,
            returnStatusMatches: returnsRefundsVerification.return_status_matches,
            refundRequired: returnsRefundsVerification.refund_required,
            refundReferenceFound: returnsRefundsVerification.refund_reference_found,
            refundReferenceVerified: returnsRefundsVerification.refund_reference_verified,
            refundAmountMatches: returnsRefundsVerification.refund_amount_matches,
            refundCurrencyMatches: returnsRefundsVerification.refund_currency_matches,
            refundStatus: returnsRefundsVerification.refund_status,
            refundStatusMatches: returnsRefundsVerification.refund_status_matches,
            originalTransactionReferenceVerified:
              returnsRefundsVerification.original_transaction_reference_verified,
            refundableBalanceValid: returnsRefundsVerification.refundable_balance_valid,
          }
        : null,
    urlRisk: urlAnalysis.overall_risk,
    contentRiskIndicators,
    mlPrediction: mlAnalysis.model_ready ? mlAnalysis.prediction : 'UNAVAILABLE',
    mlProbability: mlAnalysis.phishing_probability,
    mlThreshold: mlAnalysis.decision_threshold,
  });
  const reasons = decision.reasons;
  const finalResult = decision.finalResult;

  // Persist privacy-preserving analysis metadata (without storing full raw private email body)
  const checksSummary = {
    sender_verification: senderVerification,
    ml_analysis: {
      model_ready: mlAnalysis.model_ready,
      prediction: mlAnalysis.prediction,
      confidence: mlAnalysis.confidence,
      phishing_probability: mlAnalysis.phishing_probability,
      explanation: mlAnalysis.explanation,
      top_signals: mlAnalysis.top_signals,
      decision_threshold: mlAnalysis.decision_threshold,
    },
    url_analysis: urlAnalysis,
    content_analysis: {
      suspicious_indicators: contentRiskIndicators,
    },
    order_verification: orderVerification,
    feedback_verification: feedbackVerification,
    payment_invoice_verification: paymentInvoiceVerification,
    returns_refunds_verification: returnsRefundsVerification,
    communication_category: parsed.communicationCategory,
  };

  phishingDb
    .prepare(
      `INSERT INTO analysis_history (
        user_id, source_type, sender_email, recipient_email, subject, urls_json,
        order_id, claimed_status, actual_status, order_found, status_matches,
        sender_verified, ml_prediction, ml_confidence, url_risk_level,
        final_result, reasons_json, checks_json, communication_category, analyzed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      authenticatedUserId,
      sourceType,
      parsed.senderEmail,
      parsed.recipientEmail,
      parsed.subject.slice(0, 200),
      JSON.stringify(parsed.urls.slice(0, 25)),
      parsed.orderId || '',
      parsed.claimedStatus || '',
      orderVerification.actual_status || '',
      orderVerification.order_found === null ? null : orderVerification.order_found ? 1 : 0,
      orderVerification.status_matches === null ? null : orderVerification.status_matches ? 1 : 0,
      senderVerification.trusted ? 1 : 0,
      mlAnalysis.prediction,
      mlAnalysis.confidence,
      urlAnalysis.overall_risk,
      finalResult,
      JSON.stringify(reasons),
      JSON.stringify(checksSummary),
      parsed.communicationCategory,
      new Date().toISOString()
    );

  if (finalResult === 'SUSPICIOUS') {
    logPhishingSecurityEvent({
      actorUserId: authenticatedUserId,
      actorEmail: authenticatedCustomerEmail,
      eventType: 'SUSPICIOUS_EMAIL_DETECTED',
      severity: 'HIGH',
      details: `Suspicious email flagged (sender=${parsed.senderEmail || 'unknown'}, orderId=${parsed.orderId || 'none'}): ${reasons[0]}`,
      ipAddress,
    });
  } else {
    logPhishingSecurityEvent({
      actorUserId: authenticatedUserId,
      actorEmail: authenticatedCustomerEmail,
      eventType: 'EMAIL_ANALYZED',
      severity: 'INFO',
      details: `Analyzed email (${sourceType}) -> ${finalResult}`,
      ipAddress,
    });
  }

  return {
    final_result: finalResult,
    communication_category: parsed.communicationCategory,
    classification_explanation: decision.explanation,
    reasons,
    ai_explanation: reasons.join(' '),
    extracted: {
      sender_email: parsed.senderEmail,
      recipient_email: parsed.recipientEmail,
      subject: parsed.subject,
      body_preview: parsed.bodyText.slice(0, 320),
      urls: parsed.urls,
      feedback_invitation_id: parsed.feedbackInvitationId,
      feedback_url: parsed.feedbackUrl,
      order_id: parsed.orderId,
      claimed_status: parsed.claimedStatus,
      claimed_status_raw: parsed.claimedStatusRaw,
      claimed_event: parsed.claimedEvent,
      email_date: parsed.emailDate,
      reply_to: parsed.replyTo,
      claimed_amount: parsed.claimedAmount,
      claimed_currency: parsed.claimedCurrency,
      claimed_payment_status: parsed.claimedPaymentStatus,
      transaction_reference: parsed.transactionReference,
      invoice_number: parsed.invoiceNumber,
      invoice_date: parsed.invoiceDate,
      return_request_id: parsed.returnRequestId,
      refund_reference: parsed.refundReference,
      claimed_return_status: parsed.claimedReturnStatus,
      claimed_refund_status: parsed.claimedRefundStatus,
      claimed_refund_amount: parsed.claimedRefundAmount,
      claimed_refund_currency: parsed.claimedRefundCurrency,
      claimed_return_reason: parsed.claimedReturnReason,
    },
    checks: {
      sender_verification: senderVerification,
      ml_analysis: mlAnalysis,
      url_analysis: urlAnalysis,
      content_analysis: {
        suspicious_indicators: contentRiskIndicators,
      },
      feedback_verification: feedbackVerification,
      payment_invoice_verification: paymentInvoiceVerification,
      returns_refunds_verification: returnsRefundsVerification,
      communication_category: parsed.communicationCategory,
      order_verification: orderVerification,
    },
  };
}
