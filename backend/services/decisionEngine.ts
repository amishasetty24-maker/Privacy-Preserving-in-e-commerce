import { env } from '../config/env.ts';
import { phishingDb } from '../database/phishingDb.ts';
import { logPhishingSecurityEvent } from '../middleware/securityLogger.ts';
import type { ParsedEmailFields } from './emailAnalyzerService.ts';
import { predictEmailWithMl, type MlPredictionResult } from './mlInferenceService.ts';
import { analyzeExtractedUrls, type UrlAnalysisReport } from './urlAnalyzerService.ts';

export type FinalVerdict = 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';

export interface OrderVerificationResult {
  checked: boolean;
  api_available: boolean;
  order_id: string | null;
  order_found: boolean | null;
  actual_status: string | null;
  claimed_status: string | null;
  status_matches: boolean | null;
  ownership_verified: boolean | null;
  explanation: string;
}

export interface SenderVerificationResult {
  sender_email: string;
  trusted: boolean;
  organization_name: string | null;
  explanation: string;
}

export interface FullPhishingAnalysisResult {
  final_result: FinalVerdict;
  reasons: string[];
  extracted: {
    sender_email: string;
    recipient_email: string;
    subject: string;
    body_preview: string;
    urls: string[];
    order_id: string | null;
    claimed_status: string | null;
    claimed_status_raw: string | null;
  };
  checks: {
    sender_verification: SenderVerificationResult;
    ml_analysis: MlPredictionResult;
    url_analysis: UrlAnalysisReport;
    order_verification: OrderVerificationResult;
  };
}

async function verifyOrderViaEcommerceApi(
  orderId: string,
  claimedStatus: string | null,
  customerEmail: string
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
        customer_email: customerEmail,
      }),
    });

    if (!response.ok) {
      return {
        checked: true,
        api_available: false,
        order_id: orderId,
        order_found: null,
        actual_status: null,
        claimed_status: claimedStatus,
        status_matches: null,
        ownership_verified: null,
        explanation: `E-commerce order verification service returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as {
      order_found: boolean;
      actual_status: string | null;
      status_matches: boolean | null;
      ownership_verified?: boolean;
    };

    if (!data.order_found) {
      return {
        checked: true,
        api_available: true,
        order_id: orderId,
        order_found: false,
        actual_status: null,
        claimed_status: claimedStatus,
        status_matches: null,
        ownership_verified: false,
        explanation: `Order ID ${orderId} was not found for your account in Kanso Goods records.`,
      };
    }

    if (claimedStatus && data.status_matches === false) {
      return {
        checked: true,
        api_available: true,
        order_id: orderId,
        order_found: true,
        actual_status: data.actual_status,
        claimed_status: claimedStatus,
        status_matches: false,
        ownership_verified: true,
        explanation: `The email claims order ${orderId} status is ${claimedStatus}, but the actual e-commerce order status is ${data.actual_status}. The information does not match.`,
      };
    }

    return {
      checked: true,
      api_available: true,
      order_id: orderId,
      order_found: true,
      actual_status: data.actual_status,
      claimed_status: claimedStatus,
      status_matches: claimedStatus ? data.status_matches : null,
      ownership_verified: true,
      explanation: claimedStatus
        ? `Order ${orderId} exists on your account and its actual status (${data.actual_status}) matches the email claim.`
        : `Order ${orderId} exists on your account (actual status: ${data.actual_status}), though no specific status change claim was detected in the email.`,
    };
  } catch (err) {
    return {
      checked: true,
      api_available: false,
      order_id: orderId,
      order_found: null,
      actual_status: null,
      claimed_status: claimedStatus,
      status_matches: null,
      ownership_verified: null,
      explanation:
        err instanceof Error
          ? `E-commerce verification service unreachable (${err.message}).`
          : 'E-commerce verification service unavailable.',
    };
  }
}

export async function runFourCheckPhishingAnalysis(params: {
  parsed: ParsedEmailFields;
  authenticatedCustomerEmail: string;
  authenticatedUserId: number;
  sourceType: 'pasted_text' | 'eml_upload';
  ipAddress: string;
}): Promise<FullPhishingAnalysisResult> {
  const { parsed, authenticatedCustomerEmail, authenticatedUserId, sourceType, ipAddress } = params;

  // Check A: Machine Learning Analysis (TF-IDF + Logistic Regression)
  const mlAnalysis = predictEmailWithMl(parsed.subject, parsed.bodyText);

  // Check B: Sender Verification (Trusted Sender DB)
  let senderVerification: SenderVerificationResult;
  if (!parsed.senderEmail) {
    senderVerification = {
      sender_email: '',
      trusted: false,
      organization_name: null,
      explanation: 'No sender email address could be extracted from the submitted email.',
    };
  } else {
    const trustedRow = phishingDb
      .prepare('SELECT email_address, organization_name FROM trusted_senders WHERE lower(email_address) = ?')
      .get(parsed.senderEmail.toLowerCase()) as
      | { email_address: string; organization_name: string }
      | undefined;

    if (trustedRow) {
      senderVerification = {
        sender_email: parsed.senderEmail,
        trusted: true,
        organization_name: trustedRow.organization_name,
        explanation: `Sender ${parsed.senderEmail} matches approved trusted sender (${trustedRow.organization_name}).`,
      };
    } else {
      senderVerification = {
        sender_email: parsed.senderEmail,
        trusted: false,
        organization_name: null,
        explanation: `Sender ${parsed.senderEmail} is not in the approved trusted senders list. Unknown senders are not automatically malicious, but require caution.`,
      };
    }
  }

  // Check C: Static URL Analysis
  const urlAnalysis = analyzeExtractedUrls(parsed.urls, env.appUrl);

  // Check D: E-commerce Order Verification via REST API
  let orderVerification: OrderVerificationResult;
  if (parsed.orderId) {
    orderVerification = await verifyOrderViaEcommerceApi(
      parsed.orderId,
      parsed.claimedStatus,
      authenticatedCustomerEmail
    );
  } else {
    orderVerification = {
      checked: false,
      api_available: true,
      order_id: null,
      order_found: null,
      actual_status: null,
      claimed_status: parsed.claimedStatus,
      status_matches: null,
      ownership_verified: null,
      explanation: 'No order ID was found in the email to verify against e-commerce records.',
    };
  }

  // =========================================================================
  // Final Decision Rules (Strictly adhering to Section 6 specification)
  // =========================================================================
  const reasons: string[] = [];
  let finalResult: FinalVerdict;

  const bodyLower = `${parsed.subject} ${parsed.bodyText}`.toLowerCase();
  const hasCredentialOrUrgencyLure =
    /(verify your account|account suspend|credit card|password|login-check|penalty fee|immediately to avoid|confirm your identity|social security)/i.test(
      bodyLower
    );

  const hasOrderMismatch =
    orderVerification.checked &&
    orderVerification.api_available &&
    orderVerification.order_found === true &&
    orderVerification.status_matches === false;

  const hasStrongPhishingMl =
    mlAnalysis.model_ready &&
    mlAnalysis.prediction === 'PHISHING' &&
    (mlAnalysis.phishing_probability ?? 0) >= 0.78;

  const hasImpersonationEvidence =
    !senderVerification.trusted &&
    Boolean(parsed.orderId) &&
    (bodyLower.includes('kanso goods') || bodyLower.includes('ord-kg-'));

  const hasStrongMaliciousIndicators =
    hasOrderMismatch ||
    urlAnalysis.overall_risk === 'DANGEROUS' ||
    (urlAnalysis.overall_risk === 'SUSPICIOUS' && (hasStrongPhishingMl || !senderVerification.trusted || hasCredentialOrUrgencyLure)) ||
    (hasStrongPhishingMl && (!senderVerification.trusted || hasCredentialOrUrgencyLure)) ||
    (hasImpersonationEvidence && (hasStrongPhishingMl || urlAnalysis.overall_risk === 'SUSPICIOUS'));

  if (hasOrderMismatch) {
    finalResult = 'SUSPICIOUS';
    reasons.push(
      `SUSPICIOUS: The email claims that order ${orderVerification.order_id} is ${orderVerification.claimed_status}, but the actual e-commerce order status is ${orderVerification.actual_status}. The information does not match.`
    );
  } else if (hasStrongMaliciousIndicators) {
    finalResult = 'SUSPICIOUS';
    if (urlAnalysis.overall_risk === 'DANGEROUS') {
      reasons.push('SUSPICIOUS: Dangerous or deceptive URL(s) detected inside the email.');
    } else if (urlAnalysis.overall_risk === 'SUSPICIOUS') {
      reasons.push('SUSPICIOUS: Suspicious URL characteristics combined with phishing indicators.');
    }
    if (hasCredentialOrUrgencyLure && hasStrongPhishingMl) {
      reasons.push(
        'SUSPICIOUS: Email contains credential-harvesting or urgent threat phrasing flagged by the ML phishing classifier.'
      );
    } else if (hasStrongPhishingMl && !senderVerification.trusted) {
      reasons.push(
        `SUSPICIOUS: The trained ML classifier flagged strong phishing language (${((mlAnalysis.phishing_probability ?? 0) * 100).toFixed(1)}% phishing probability) from an untrusted sender.`
      );
    }
    if (hasImpersonationEvidence) {
      reasons.push(
        'SUSPICIOUS: The email references Kanso Goods order details from an unapproved sender with phishing indicators.'
      );
    }
  } else {
    // Not immediately SUSPICIOUS; evaluate VERIFIED vs UNVERIFIED
    const hasOrderClaim = Boolean(parsed.orderId || parsed.claimedStatus);
    const orderVerifiedCleanly =
      !hasOrderClaim ||
      (orderVerification.checked &&
        orderVerification.api_available &&
        orderVerification.order_found === true &&
        orderVerification.ownership_verified === true &&
        (parsed.claimedStatus ? orderVerification.status_matches === true : true));

    const noConflictingPhishingEvidence =
      urlAnalysis.overall_risk !== 'DANGEROUS' &&
      urlAnalysis.overall_risk !== 'SUSPICIOUS' &&
      !hasCredentialOrUrgencyLure;

    // ML prediction alone NEVER produces VERIFIED; sender MUST be trusted
    if (senderVerification.trusted && orderVerifiedCleanly && noConflictingPhishingEvidence) {
      finalResult = 'VERIFIED';
      if (parsed.orderId) {
        reasons.push(
          'This email is verified. The sender is trusted and the order information matches the e-commerce records.'
        );
      } else {
        reasons.push(
          'This email is verified. The sender matches an approved trusted sender record and no suspicious URL or phishing indicators were found.'
        );
      }
    } else {
      finalResult = 'UNVERIFIED';
      if (!senderVerification.trusted) {
        reasons.push(
          parsed.senderEmail
            ? `UNVERIFIED: Sender (${parsed.senderEmail}) is not in the approved trusted senders directory.`
            : 'UNVERIFIED: No verified sender email address was present.'
        );
      }
      if (hasOrderClaim && !orderVerification.api_available) {
        reasons.push(
          'UNVERIFIED: The e-commerce order verification service is currently unavailable; authenticity cannot be confirmed.'
        );
      } else if (parsed.orderId && orderVerification.order_found === false) {
        reasons.push(
          `UNVERIFIED: Order ID ${parsed.orderId} could not be confirmed on your e-commerce account.`
        );
      } else if (!parsed.orderId && parsed.claimedStatus) {
        reasons.push(
          'UNVERIFIED: The email mentions an order status without a verifiable order ID.'
        );
      }
      if (mlAnalysis.model_ready && mlAnalysis.prediction === 'PHISHING') {
        reasons.push(
          `Caution: ML classifier noted potential phishing patterns (${((mlAnalysis.phishing_probability ?? 0) * 100).toFixed(1)}% probability).`
        );
      }
      if (reasons.length === 0) {
        reasons.push(
          'UNVERIFIED: We could not confirm the sender or verify the order information. Treat this email cautiously.'
        );
      }
    }
  }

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
    },
    url_analysis: urlAnalysis,
    order_verification: orderVerification,
  };

  phishingDb
    .prepare(
      `INSERT INTO analysis_history (
        user_id, source_type, sender_email, recipient_email, subject, urls_json,
        order_id, claimed_status, actual_status, order_found, status_matches,
        sender_verified, ml_prediction, ml_confidence, url_risk_level,
        final_result, reasons_json, checks_json, analyzed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    reasons,
    extracted: {
      sender_email: parsed.senderEmail,
      recipient_email: parsed.recipientEmail,
      subject: parsed.subject,
      body_preview: parsed.bodyText.slice(0, 320),
      urls: parsed.urls,
      order_id: parsed.orderId,
      claimed_status: parsed.claimedStatus,
      claimed_status_raw: parsed.claimedStatusRaw,
    },
    checks: {
      sender_verification: senderVerification,
      ml_analysis: mlAnalysis,
      url_analysis: urlAnalysis,
      order_verification: orderVerification,
    },
  };
}
