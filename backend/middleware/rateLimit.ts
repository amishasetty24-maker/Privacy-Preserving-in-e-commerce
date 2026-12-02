import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { isIP } from 'node:net';
import type { AuthenticatedRequest } from './auth.ts';

function resolveClientIp(req: Request): string {
  const forwarded = req.headers.forwarded;
  if (typeof forwarded === 'string') {
    const match = forwarded.match(/for=(?:"([^"]+)"|([^;\s,]+))/i);
    const raw = (match?.[1] || match?.[2] || '').trim();
    if (raw) {
      let candidate = raw;
      if (raw.startsWith('[')) {
        const endBracket = raw.indexOf(']');
        if (endBracket > 1) {
          candidate = raw.slice(1, endBracket);
        }
      } else {
        const colonCount = (raw.match(/:/g) || []).length;
        if (colonCount === 1) {
          candidate = raw.split(':')[0];
        }
      }
      if (isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }
  return req.ip || req.socket?.remoteAddress || '127.0.0.1';
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(resolveClientIp(req)),
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

export const analysisRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    return authReq.user?.id
      ? `phish_user_${authReq.user.id}`
      : ipKeyGenerator(resolveClientIp(req));
  },
  message: { error: 'Analysis rate limit exceeded for your account. Please wait a minute.' },
});

export const orderRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    return authReq.user?.id
      ? `ecom_user_${authReq.user.id}`
      : ipKeyGenerator(resolveClientIp(req));
  },
  message: { error: 'Too many order requests. Please wait a moment.' },
});

export const verifyOrderRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(resolveClientIp(req)),
  message: { error: 'Order verification rate limit exceeded.' },
});

export const smtpTestRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const authReq = req as AuthenticatedRequest;
    return authReq.user?.email
      ? `smtp_test_${authReq.user.email}`
      : ipKeyGenerator(resolveClientIp(req));
  },
  message: { error: 'Too many SMTP test requests. Please wait a few minutes before retrying.' },
});


