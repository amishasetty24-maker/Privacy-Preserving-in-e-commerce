import { simpleParser } from 'mailparser';
import type { OrderStatus } from './emailService.ts';

export interface ParsedEmailFields {
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  urls: string[];
  orderId: string | null;
  claimedStatus: OrderStatus | null;
  claimedStatusRaw: string | null;
}

function extractEmailAddress(raw: string): string {
  if (!raw) return '';
  const angleMatch = raw.match(/<([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>/);
  if (angleMatch) return angleMatch[1].toLowerCase().trim();
  const plainMatch = raw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return plainMatch ? plainMatch[1].toLowerCase().trim() : '';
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
      urls.add(match[1].trim());
    }
  }

  return Array.from(urls);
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
  const { status, raw } = extractClaimedOrderStatus(subject, bodyText);

  return {
    senderEmail: extractEmailAddress(fromText),
    recipientEmail: extractEmailAddress(toText),
    subject,
    bodyText,
    urls,
    orderId,
    claimedStatus: status,
    claimedStatusRaw: raw,
  };
}

export function parseRawEmailText(rawInput: string): ParsedEmailFields {
  const normalized = rawInput.replace(/\r\n/g, '\n');

  // Split headers and body if standard RFC-style headers appear at top
  let senderEmail = '';
  let recipientEmail = '';
  let subject = '';
  let bodyText = normalized;

  const headerLines = normalized.split('\n');
  let bodyStartIdx = 0;
  let foundHeader = false;

  for (let i = 0; i < Math.min(headerLines.length, 30); i++) {
    const line = headerLines[i];
    if (line.trim() === '' && foundHeader) {
      bodyStartIdx = i + 1;
      break;
    }
    const fromMatch = line.match(/^From\s*:\s*(.+)$/i);
    if (fromMatch) {
      senderEmail = extractEmailAddress(fromMatch[1]);
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    const toMatch = line.match(/^To\s*:\s*(.+)$/i);
    if (toMatch) {
      recipientEmail = extractEmailAddress(toMatch[1]);
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    const subMatch = line.match(/^Subject\s*:\s*(.+)$/i);
    if (subMatch) {
      subject = subMatch[1].trim();
      foundHeader = true;
      bodyStartIdx = i + 1;
      continue;
    }
    if (foundHeader && /^[A-Za-z0-9-]+\s*:/.test(line)) {
      bodyStartIdx = i + 1;
      continue;
    }
    if (!foundHeader && line.trim() !== '') {
      break;
    }
  }

  if (foundHeader) {
    bodyText = headerLines.slice(bodyStartIdx).join('\n').trim();
  }

  if (!senderEmail) {
    const inlineFrom = normalized.match(/\bFrom\s*:\s*([^\n]+)/i);
    if (inlineFrom) senderEmail = extractEmailAddress(inlineFrom[1]);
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
  const { status, raw } = extractClaimedOrderStatus(subject, bodyText || normalized);

  return {
    senderEmail,
    recipientEmail,
    subject,
    bodyText: stripHtmlSafely(bodyText || normalized),
    urls,
    orderId,
    claimedStatus: status,
    claimedStatusRaw: raw,
  };
}
