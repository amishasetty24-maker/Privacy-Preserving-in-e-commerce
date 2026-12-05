import { simpleParser } from 'mailparser';
import type { OrderStatus } from './emailService.ts';
import { isFeedbackCategory, type FeedbackCategory } from '../../shared/feedbackCategories.ts';

export interface ParsedEmailFields {
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  urls: string[];
  communicationCategory:
    | 'ORDER_AND_DELIVERY'
    | 'FEEDBACK_AND_REVIEWS'
    | 'PAYMENTS_AND_INVOICES'
    | 'RETURNS_AND_REFUNDS'
    | 'UNKNOWN';
  feedbackInvitationId: string | null;
  feedbackCategory: FeedbackCategory | null;
  feedbackUrl: string | null;
  transactionReference: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  returnRequestId: string | null;
  refundReference: string | null;
  claimedReturnStatus: string | null;
  claimedRefundStatus: 'PENDING' | 'COMPLETED' | 'FAILED' | null;
  claimedRefundAmount: number | null;
  claimedRefundCurrency: string | null;
  claimedReturnReason: string | null;
  refundClaimed: boolean;
  orderId: string | null;
  claimedStatus: OrderStatus | null;
  claimedStatusRaw: string | null;
  claimedEvent: string | null;
  emailDate: string | null;
  replyTo: string;
  authenticationResults: string;
  authenticationResultsAvailable: boolean;
  headerFromAlignment: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  spf: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dkim: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dmarc: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  originalHeadersAvailable: boolean;
  claimedAmount: number | null;
  claimedCurrency: string | null;
  claimedPaymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | null;
}

function extractEmailAddress(raw: string): string {
  if (!raw) return '';
  const angleMatch = raw.match(/<([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>/);
  if (angleMatch) return angleMatch[1].toLowerCase().trim();
  const plainMatch = raw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return plainMatch ? plainMatch[1].toLowerCase().trim() : '';
}

function extractSingleEmailAddress(raw: string): string {
  const addresses = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  return addresses.length === 1 ? addresses[0].toLowerCase().trim() : '';
}

function stripHtmlSafely(htmlContent: string): string {
  return htmlContent
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractUrls(text: string, html?: string): string[] {
  const urls = new Set<string>();
  const urlRegex = /https?:\/\/[^\s<>"')\]}]+/gi;

  for (const m of text.match(urlRegex) || []) {
    urls.add(m.replace(/[.,;:!?]+$/, ''));
  }

  if (html) {
    const hrefRegex = /href=["'](https?:\/\/[^"']+)["']/gi;
    let match: RegExpExecArray | null;
    while ((match = hrefRegex.exec(html)) !== null) {
      urls.add(match[1].trim().replace(/&amp;/gi, '&'));
    }
  }

  return Array.from(urls);
}

function getFeedbackLinkCandidates(urls: string[]): string[] {
  return urls.filter((rawUrl) => {
    try {
      const url = new URL(rawUrl.replace(/&amp;/gi, '&'));
      return (
        url.searchParams.has('feedback_invitation') ||
        /\/(?:feedback|reviews?)(?:\/|$)/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  });
}

function extractFeedbackDetails(
  subject: string,
  body: string,
  urls: string[],
  orderId: string | null,
  paymentInvoiceIntent: boolean,
  returnsRefundIntent: boolean
): {
  communicationCategory: ParsedEmailFields['communicationCategory'];
  feedbackInvitationId: string | null;
  feedbackCategory: FeedbackCategory | null;
  feedbackUrl: string | null;
} {
  const candidates = getFeedbackLinkCandidates(urls);
  const invitationIds = new Set<string>();
  for (const rawUrl of candidates) {
    try {
      const id = new URL(rawUrl.replace(/&amp;/gi, '&')).searchParams.get('feedback_invitation');
      if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        invitationIds.add(id);
      }
    } catch {
      // Invalid links remain available to static URL inspection but cannot identify an invitation.
    }
  }

  const intentPresent = /\b(?:feedback|review|rate your order|share your experience)\b/i.test(
    `${subject}\n${body}`
  );
  const claimedCategory = `${subject}\n${body}`.match(
    /\bfeedback category\s*:\s*([A-Z_]+)\b/i
  )?.[1]?.toUpperCase();
  const isFeedback = invitationIds.size === 1 || (intentPresent && (Boolean(orderId) || candidates.length > 0));
  const isExplicitFeedbackInvitation = invitationIds.size === 1;

  return {
    communicationCategory: isExplicitFeedbackInvitation
      ? 'FEEDBACK_AND_REVIEWS'
      : returnsRefundIntent
        ? 'RETURNS_AND_REFUNDS'
        : isFeedback
          ? 'FEEDBACK_AND_REVIEWS'
        : paymentInvoiceIntent
          ? 'PAYMENTS_AND_INVOICES'
          : orderId
            ? 'ORDER_AND_DELIVERY'
            : 'UNKNOWN',
    feedbackInvitationId: invitationIds.size === 1 ? Array.from(invitationIds)[0] : null,
    feedbackCategory: claimedCategory && isFeedbackCategory(claimedCategory) ? claimedCategory : null,
    feedbackUrl: candidates.length === 1 ? candidates[0] : null,
  };
}

function extractPaymentInvoiceDetails(subject: string, body: string): {
  transactionReference: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  hasPaymentInvoiceIntent: boolean;
} {
  const combined = `${subject}\n${body}`;
  const transactionReference =
    combined.match(
      /\b(?:transaction\s+(?:reference|ref|id|number|no\.?)|txn\s*(?:ref|id|no\.?)|payment\s+reference)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9-]{5,79})\b/i
    )?.[1]?.toUpperCase() || null;
  const invoiceNumber =
    combined.match(
      /\binvoice\s*(?:number|no\.?|#)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9-]{3,79})\b/i
    )?.[1]?.toUpperCase() || null;
  const rawInvoiceDate = combined.match(/\binvoice\s+date\s*[:=]\s*([^\r\n,;]+)/i)?.[1]?.trim();
  let invoiceDate: string | null = null;
  if (rawInvoiceDate) {
    const isoDate = rawInvoiceDate.match(/^(\d{4}-\d{2}-\d{2})\b/)?.[1];
    if (isoDate && !Number.isNaN(Date.parse(`${isoDate}T00:00:00Z`))) {
      invoiceDate = isoDate;
    } else {
      const parsed = new Date(rawInvoiceDate);
      if (!Number.isNaN(parsed.getTime())) invoiceDate = parsed.toISOString().slice(0, 10);
    }
  }
  const hasPaymentInvoiceIntent =
    /\b(?:invoice|transaction\s+(?:reference|ref|id|number|no\.?)|txn\s*(?:ref|id|no\.?)|payment\s+receipt)\b/i.test(
      combined
    );

  return {
    transactionReference,
    invoiceNumber,
    invoiceDate,
    hasPaymentInvoiceIntent,
  };
}

function extractReturnsRefundDetails(subject: string, body: string): {
  returnRequestId: string | null;
  refundReference: string | null;
  claimedReturnStatus: string | null;
  claimedRefundStatus: 'PENDING' | 'COMPLETED' | 'FAILED' | null;
  claimedRefundAmount: number | null;
  claimedRefundCurrency: string | null;
  claimedReturnReason: string | null;
  refundClaimed: boolean;
  hasReturnsRefundIntent: boolean;
} {
  const combined = `${subject}\n${body}`;
  const returnRequestId =
    combined.match(
      /\breturn\s+request\s+(?:id|number|no\.?|#)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9-]{5,79})\b/i
    )?.[1]?.toUpperCase() || null;
  const refundReference =
    combined.match(
      /\brefund\s+(?:reference|ref|id|number|no\.?)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9-]{5,79})\b/i
    )?.[1]?.toUpperCase() || null;
  const explicitReturnStatus = combined.match(
    /\breturn\s+status\s*[:=]\s*(REQUESTED|APPROVED|REJECTED|RETURN_RECEIVED|REFUND_PENDING|REFUNDED)\b/i
  )?.[1]?.toUpperCase();
  const returnPhrase = combined.match(
    /\breturn\s+request\s+(?:has\s+been\s+|was\s+)?(approved|rejected|received|requested)\b/i
  )?.[1]?.toUpperCase();
  const claimedReturnStatus =
    explicitReturnStatus ||
    (returnPhrase === 'RECEIVED'
      ? 'RETURN_RECEIVED'
      : returnPhrase || null);
  const explicitRefundStatus = combined.match(
    /\brefund\s+status\s*[:=]\s*(PENDING|COMPLETED|FAILED)\b/i
  )?.[1]?.toUpperCase();
  const claimedRefundStatus = (explicitRefundStatus ||
    (/\brefund\s+(?:has\s+been\s+)?(?:initiated|pending)\b/i.test(combined)
      ? 'PENDING'
      : /\brefund\s+(?:has\s+been\s+)?(?:completed|complete|refunded)\b/i.test(combined)
        ? 'COMPLETED'
        : /\brefund\s+(?:has\s+been\s+)?failed\b/i.test(combined)
          ? 'FAILED'
          : null)) as 'PENDING' | 'COMPLETED' | 'FAILED' | null;
  const amountMatch = combined.match(
    /\brefund\s+amount\s*[:=]?\s*(?:(USD|INR|EUR|GBP)\s*)?([$€£₹])?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  );
  const parsedAmount = amountMatch ? Number(amountMatch[3].replace(/,/g, '')) : NaN;
  const claimedRefundAmount = Number.isFinite(parsedAmount) ? parsedAmount : null;
  const symbol = amountMatch?.[2];
  const claimedRefundCurrency =
    amountMatch?.[1]?.toUpperCase() ||
    (symbol === '$' ? 'USD' : symbol === '€' ? 'EUR' : symbol === '£' ? 'GBP' : symbol === '₹' ? 'INR' : null);
  const claimedReturnReason =
    combined.match(/\breturn\s+reason\s*[:=]\s*([^\r\n]+)/i)?.[1]?.trim().slice(0, 300) || null;
  const hasReturnsRefundIntent =
    /\breturn\s+request\b|\breturn\s+(?:status|approved|rejected|received|request|items?)\b|\brefund\s+(?:reference|ref|status|amount|initiated|pending|completed|complete|failed)\b/i.test(
      combined
    );
  return {
    returnRequestId,
    refundReference,
    claimedReturnStatus,
    claimedRefundStatus,
    claimedRefundAmount,
    claimedRefundCurrency,
    claimedReturnReason,
    refundClaimed:
      /\brefund\s+(?:reference|ref|id|number|no\.?|status|amount|initiated|pending|completed|complete|failed|refunded)\b|\breturn\s+status\s*[:=]\s*(?:REFUND_PENDING|REFUNDED)\b/i.test(
        combined
      ),
    hasReturnsRefundIntent,
  };
}

function extractOrderId(subject: string, body: string): string | null {
  const combined = `${subject}\n${body}`;

  // Explicit ORD-KG-12345 or ORD-12345 patterns
  const ordPattern = /\b(ORD-[A-Z0-9-]{4,24})\b/i;
  const ordMatch = combined.match(ordPattern);
  if (ordMatch) return ordMatch[1].toUpperCase();

  // Order ID: #12345 or Order #12345 or Order ID: ABC-123
  const labeledPattern = /order\s*(?:id|number|no|#)?\s*[:#]\s*([A-Z0-9][A-Z0-9-]{3,24})/i;
  const labeledMatch = combined.match(labeledPattern);
  if (labeledMatch) return labeledMatch[1].toUpperCase();

  return null;
}

function extractClaimedOrderStatus(
  subject: string,
  body: string
): { status: OrderStatus | null; raw: string | null } {
  const combined = `${subject}\n${body}`;

  // 1. Check explicit status constants first
  const exactStatuses: OrderStatus[] = [
    'CANCELLED',
    'OUT_FOR_DELIVERY',
    'PAYMENT_CONFIRMED',
    'PROCESSING',
    'ORDER_PLACED',
    'DELIVERED',
    'SHIPPED',
  ];

  for (const st of exactStatuses) {
    const re = new RegExp(`\\b${st}\\b`, 'i');
    if (re.test(combined)) {
      return { status: st, raw: st };
    }
  }

  // 2. Check explicit "Current Order Status: ..." or "Order Status: ..."
  const explicitLine = combined.match(/(?:current\s+)?(?:order\s+)?status\s*[:\-]\s*([a-zA-Z_ ]{4,30})/i);
  const textToScan = explicitLine ? `${explicitLine[1]} ${combined}` : combined;

  const phraseRules: Array<{ status: OrderStatus; regex: RegExp }> = [
    { status: 'CANCELLED', regex: /\b(cancel+ed|cancellation|voided|order\s+has\s+been\s+cancel+ed)\b/i },
    { status: 'OUT_FOR_DELIVERY', regex: /\b(out\s+for\s+delivery|arriving\s+today|en\s+route\s+today)\b/i },
    { status: 'DELIVERED', regex: /\b(has\s+been\s+delivered|was\s+delivered|marked\s+delivered|delivery\s+complete)\b/i },
    { status: 'SHIPPED', regex: /\b(has\s+shipped|been\s+shipped|order\s+shipped|dispatched|in\s+transit)\b/i },
    { status: 'PROCESSING', regex: /\b(order\s+processing|being\s+prepared|processing\s+your\s+order)\b/i },
    { status: 'PAYMENT_CONFIRMED', regex: /\b(payment\s+confirmed|payment\s+received|paid\s+in\s+full)\b/i },
    { status: 'ORDER_PLACED', regex: /\b(order\s+placed|received\s+your\s+order|order\s+received)\b/i },
  ];

  for (const rule of phraseRules) {
    const m = textToScan.match(rule.regex);
    if (m) {
      return { status: rule.status, raw: m[0] };
    }
  }

  return { status: null, raw: null };
}

function extractClaimedEvent(subject: string, body: string): string | null {
  const status = extractClaimedOrderStatus(subject, body).status;
  if (status) return status;
  const combined = `${subject}\n${body}`;
  if (/\brefund\s+(has\s+been\s+)?completed|refund\s+complete\b/i.test(combined)) return 'REFUND_COMPLETED';
  if (/\brefund\s+(has\s+been\s+)?initiated|refund\s+pending\b/i.test(combined)) return 'REFUND_INITIATED';
  return null;
}

function extractBusinessDetails(subject: string, body: string): {
  amount: number | null;
  currency: string | null;
  paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | null;
} {
  const combined = `${subject}\n${body}`;
  const amountMatch = combined.match(
    /(?:total(?:\s+amount)?|amount(?:\s+paid)?|payment)\s*[:=]?\s*(?:(USD|INR|EUR|GBP)\s*)?([$€£₹])?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  );
  let amount: number | null = null;
  if (amountMatch) {
    const parsed = Number(amountMatch[3].replace(/,/g, ''));
    if (Number.isFinite(parsed)) amount = parsed;
  }
  const currencyCode = amountMatch?.[1]?.toUpperCase();
  const currencySymbol = amountMatch?.[2];
  const currency = currencyCode ||
    (currencySymbol === '$' ? 'USD' : currencySymbol === '€' ? 'EUR' : currencySymbol === '£' ? 'GBP' : currencySymbol === '₹' ? 'INR' : null);

  let paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | null = null;
  const explicitPaymentStatus = combined.match(
    /\bpayment\s+status(?:\s+is)?\s*[:=]?\s*(PENDING|PAID|REFUNDED)\b/i
  );
  if (explicitPaymentStatus) paymentStatus = explicitPaymentStatus[1].toUpperCase() as 'PENDING' | 'PAID' | 'REFUNDED';
  else if (/refund(ed| has been completed| completed)/i.test(combined)) paymentStatus = 'REFUNDED';
  else if (/payment\s+(confirmed|received|successful)|paid\s+in\s+full|payment\s+complete/i.test(combined)) paymentStatus = 'PAID';
  else if (/payment\s+(pending|awaiting)|awaiting\s+payment/i.test(combined)) paymentStatus = 'PENDING';

  return { amount, currency, paymentStatus };
}

function parseAuthenticationResults(
  authenticationText: string,
  receivedSpfText: string,
  senderEmail: string
): {
  spf: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dkim: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  dmarc: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
  headerFromAlignment: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
} {
  const getResult = (mechanism: 'spf' | 'dkim' | 'dmarc'): 'PASS' | 'FAIL' | 'NOT_AVAILABLE' => {
    const re = new RegExp(`\\b${mechanism}\\s*=\\s*(pass|fail|neutral|softfail|temperror|permerror|none)\\b`, 'gi');
    const matches = Array.from(authenticationText.matchAll(re), (match) => match[1].toLowerCase());
    if (mechanism === 'spf' && matches.length === 0) {
      const receivedSpf = receivedSpfText.match(/^\s*(pass|fail|neutral|softfail|temperror|permerror|none)\b/i);
      if (receivedSpf) matches.push(receivedSpf[1].toLowerCase());
    }
    if (matches.length === 0) return 'NOT_AVAILABLE';
    return matches.every((result) => result === 'pass') ? 'PASS' : 'FAIL';
  };
  const headerFrom = authenticationText.match(/\bheader\.from\s*=\s*"?<?([^;>\s"]+)/i)?.[1];
  const headerFromDomain = headerFrom?.includes('@')
    ? headerFrom.slice(headerFrom.lastIndexOf('@') + 1).toLowerCase()
    : headerFrom?.toLowerCase();
  const senderDomain = senderEmail.includes('@')
    ? senderEmail.slice(senderEmail.lastIndexOf('@') + 1).toLowerCase()
    : '';
  const headerFromAlignment =
    headerFromDomain && senderDomain
      ? headerFromDomain === senderDomain
        ? 'PASS'
        : 'FAIL'
      : 'NOT_AVAILABLE';
  return {
    spf: getResult('spf'),
    dkim: getResult('dkim'),
    dmarc: getResult('dmarc'),
    headerFromAlignment,
  };
}

export async function parseEmlBuffer(buffer: Buffer): Promise<ParsedEmailFields> {
  const parsed = await simpleParser(buffer, { skipHtmlToText: false });

  const fromText = parsed.from?.text || '';
  const toText = Array.isArray(parsed.to)
    ? parsed.to.map((t) => t.text).join(', ')
    : parsed.to?.text || '';

  const subject = (parsed.subject || '').trim();
  const htmlBody = typeof parsed.html === 'string' ? parsed.html : '';
  const bodyText = (parsed.text || stripHtmlSafely(htmlBody)).trim();

  const urls = extractUrls(bodyText, htmlBody);
  const orderId = extractOrderId(subject, bodyText);
  const paymentInvoiceDetails = extractPaymentInvoiceDetails(subject, bodyText);
  const returnsRefundDetails = extractReturnsRefundDetails(subject, bodyText);
  const feedbackDetails = extractFeedbackDetails(
    subject,
    bodyText,
    urls,
    orderId,
    paymentInvoiceDetails.hasPaymentInvoiceIntent,
    returnsRefundDetails.hasReturnsRefundIntent
  );
  const { status, raw } = extractClaimedOrderStatus(subject, bodyText);
  const claimedEvent = extractClaimedEvent(subject, bodyText);
  const business = extractBusinessDetails(subject, bodyText);
  const replyToText = parsed.replyTo?.text || '';
  const authenticationResults = parsed.headers.get('authentication-results')?.toString() || '';
  const receivedSpf = parsed.headers.get('received-spf')?.toString() || '';
  const authenticationText = [authenticationResults, receivedSpf].filter(Boolean).join(' ');
  const senderEmail = extractSingleEmailAddress(fromText);
  const auth = parseAuthenticationResults(authenticationResults, receivedSpf, senderEmail);
  const hasOriginalHeaders =
    parsed.headers.has('received') ||
    parsed.headers.has('authentication-results') ||
    parsed.headers.has('received-spf');

  return {
    senderEmail,
    recipientEmail: extractEmailAddress(toText),
    subject,
    bodyText,
    urls,
    ...feedbackDetails,
    transactionReference: paymentInvoiceDetails.transactionReference,
    invoiceNumber: paymentInvoiceDetails.invoiceNumber,
    invoiceDate: paymentInvoiceDetails.invoiceDate,
    returnRequestId: returnsRefundDetails.returnRequestId,
    refundReference: returnsRefundDetails.refundReference,
    claimedReturnStatus: returnsRefundDetails.claimedReturnStatus,
    claimedRefundStatus: returnsRefundDetails.claimedRefundStatus,
    claimedRefundAmount: returnsRefundDetails.claimedRefundAmount,
    claimedRefundCurrency: returnsRefundDetails.claimedRefundCurrency,
    claimedReturnReason: returnsRefundDetails.claimedReturnReason,
    refundClaimed: returnsRefundDetails.refundClaimed,
    orderId,
    claimedStatus: status,
    claimedStatusRaw: raw,
    claimedEvent,
    emailDate: parsed.date?.toISOString() || null,
    replyTo: extractEmailAddress(replyToText),
    authenticationResults: authenticationText,
    authenticationResultsAvailable: Boolean(authenticationResults),
    headerFromAlignment: auth.headerFromAlignment,
    spf: auth.spf,
    dkim: auth.dkim,
    dmarc: auth.dmarc,
    originalHeadersAvailable: hasOriginalHeaders,
    claimedAmount: business.amount,
    claimedCurrency: business.currency,
    claimedPaymentStatus: business.paymentStatus,
  };
}

export function parseRawEmailText(rawInput: string): ParsedEmailFields {
  const normalized = rawInput.replace(/\r\n/g, '\n');

  // Split headers and body if standard RFC-style headers appear at top
  let senderEmail = '';
  let recipientEmail = '';
  let subject = '';
  let emailDate: string | null = null;
  let replyTo = '';
  let fromHeaderCount = 0;
  let authenticationResults = '';
  let receivedSpfText = '';
  let authenticationResultsAvailable = false;
  let receivedHeaderAvailable = false;
  let originalHeadersAvailable = false;
  let bodyText = normalized;

  const headerLines = normalized.split('\n');
  let bodyStartIdx = 0;
  let foundHeader = false;
  let lastHeaderType: 'authentication-results' | 'received-spf' | 'other' | null = null;

  for (let i = 0; i < Math.min(headerLines.length, 30); i++) {
    const line = headerLines[i];
    if (line.trim() === '' && foundHeader) {
      bodyStartIdx = i + 1;
      break;
    }
    if (/^[ \t]/.test(line) && foundHeader) {
      if (lastHeaderType === 'authentication-results') {
        authenticationResults = `${authenticationResults} ${line.trim()}`;
      } else if (lastHeaderType === 'received-spf') {
        receivedSpfText = `${receivedSpfText} ${line.trim()}`;
      }
      bodyStartIdx = i + 1;
      continue;
    }
    const fromMatch = line.match(/^From\s*:\s*(.+)$/i);
    if (fromMatch) {
      fromHeaderCount += 1;
      senderEmail = extractSingleEmailAddress(fromMatch[1]);
      lastHeaderType = 'other';
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    const toMatch = line.match(/^To\s*:\s*(.+)$/i);
    if (toMatch) {
      recipientEmail = extractEmailAddress(toMatch[1]);
      lastHeaderType = 'other';
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    const subMatch = line.match(/^Subject\s*:\s*(.+)$/i);
    if (subMatch) {
      subject = subMatch[1].trim();
      lastHeaderType = 'other';
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    const dateMatch = line.match(/^Date\s*:\s*(.+)$/i);
    if (dateMatch) {
      const parsedDate = new Date(dateMatch[1].trim());
      emailDate = Number.isNaN(parsedDate.getTime()) ? null : parsedDate.toISOString();
      foundHeader = true;
      originalHeadersAvailable = true;
      lastHeaderType = 'other';
      bodyStartIdx = i + 1;
      continue;
    }
    const replyMatch = line.match(/^Reply-To\s*:\s*(.+)$/i);
    if (replyMatch) {
      replyTo = extractEmailAddress(replyMatch[1]);
      foundHeader = true;
      originalHeadersAvailable = true;
      lastHeaderType = 'other';
      bodyStartIdx = i + 1;
      continue;
    }
    const authMatch = line.match(/^(Authentication-Results|Received-SPF)\s*:\s*(.+)$/i);
    if (authMatch) {
      if (authMatch[1].toLowerCase() === 'authentication-results') {
        authenticationResults = `${authenticationResults} ${authMatch[2]}`;
        authenticationResultsAvailable = true;
        lastHeaderType = 'authentication-results';
      } else {
        receivedSpfText = authMatch[2];
        lastHeaderType = 'received-spf';
      }
      foundHeader = true;
      originalHeadersAvailable = true;
      bodyStartIdx = i + 1;
      continue;
    }
    if (/^Received\s*:/i.test(line)) {
      receivedHeaderAvailable = true;
      foundHeader = true;
      lastHeaderType = 'other';
      originalHeadersAvailable = true;
      bodyStartIdx = i + 1;
      continue;
    }
    if (foundHeader && /^[A-Za-z0-9-]+\s*:/.test(line)) {
      bodyStartIdx = i + 1;
      lastHeaderType = 'other';
      continue;
    }
    if (!foundHeader && line.trim() !== '') {
      break;
    }
  }

  if (foundHeader) {
    bodyText = headerLines.slice(bodyStartIdx).join('\n').trim();
  }

  if (fromHeaderCount > 1) {
    senderEmail = '';
  }
  if (!recipientEmail) {
    const inlineTo = normalized.match(/\bTo\s*:\s*([^\n]+)/i);
    if (inlineTo) recipientEmail = extractEmailAddress(inlineTo[1]);
  }
  if (!subject) {
    const inlineSub = normalized.match(/\bSubject\s*:\s*([^\n]+)/i);
    if (inlineSub) subject = inlineSub[1].trim();
  }

  const urls = extractUrls(normalized);
  const orderId = extractOrderId(subject, bodyText || normalized);
  const paymentInvoiceDetails = extractPaymentInvoiceDetails(subject, bodyText || normalized);
  const returnsRefundDetails = extractReturnsRefundDetails(subject, bodyText || normalized);
  const feedbackDetails = extractFeedbackDetails(
    subject,
    bodyText || normalized,
    urls,
    orderId,
    paymentInvoiceDetails.hasPaymentInvoiceIntent,
    returnsRefundDetails.hasReturnsRefundIntent
  );
  const { status, raw } = extractClaimedOrderStatus(subject, bodyText || normalized);
  const claimedEvent = extractClaimedEvent(subject, bodyText || normalized);
  const business = extractBusinessDetails(subject, bodyText || normalized);
  const auth = parseAuthenticationResults(authenticationResults, receivedSpfText, senderEmail);

  originalHeadersAvailable =
    originalHeadersAvailable &&
    (authenticationResultsAvailable || receivedSpfText.length > 0 || receivedHeaderAvailable);

  return {
    senderEmail,
    recipientEmail,
    subject,
    bodyText: stripHtmlSafely(bodyText || normalized),
    urls,
    ...feedbackDetails,
    transactionReference: paymentInvoiceDetails.transactionReference,
    invoiceNumber: paymentInvoiceDetails.invoiceNumber,
    invoiceDate: paymentInvoiceDetails.invoiceDate,
    returnRequestId: returnsRefundDetails.returnRequestId,
    refundReference: returnsRefundDetails.refundReference,
    claimedReturnStatus: returnsRefundDetails.claimedReturnStatus,
    claimedRefundStatus: returnsRefundDetails.claimedRefundStatus,
    claimedRefundAmount: returnsRefundDetails.claimedRefundAmount,
    claimedRefundCurrency: returnsRefundDetails.claimedRefundCurrency,
    claimedReturnReason: returnsRefundDetails.claimedReturnReason,
    refundClaimed: returnsRefundDetails.refundClaimed,
    orderId,
    claimedStatus: status,
    claimedStatusRaw: raw,
    claimedEvent,
    emailDate,
    replyTo,
    authenticationResults: [authenticationResults.trim(), receivedSpfText].filter(Boolean).join(' '),
    authenticationResultsAvailable,
    headerFromAlignment: auth.headerFromAlignment,
    spf: auth.spf,
    dkim: auth.dkim,
    dmarc: auth.dmarc,
    originalHeadersAvailable,
    claimedAmount: business.amount,
    claimedCurrency: business.currency,
    claimedPaymentStatus: business.paymentStatus,
  };
}
