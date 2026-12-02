import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { ecommerceDb } from '../database/ecommerceDb.ts';
import { phishingDb } from '../database/phishingDb.ts';
import { logEcommerceSecurityEvent, logPhishingSecurityEvent } from './securityLogger.ts';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: 'customer' | 'admin';
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

interface JwtPayload {
  userId: number;
  email: string;
  app: 'ecommerce' | 'phishing';
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  return header.slice(7).trim();
}

export function signEcommerceToken(user: AuthUser): string {
  return jwt.sign(
    { userId: user.id, email: user.email, app: 'ecommerce' },
    env.jwtSecretEcommerce,
    { expiresIn: '12h' }
  );
}

export function signPhishingToken(user: AuthUser): string {
  return jwt.sign(
    { userId: user.id, email: user.email, app: 'phishing' },
    env.jwtSecretPhishing,
    { expiresIn: '12h' }
  );
}

export function requireEcommerceAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required for Kanso Goods.' });
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecretEcommerce) as JwtPayload;
    if (decoded.app !== 'ecommerce') {
      res.status(403).json({ error: 'Invalid application token scope.' });
      return;
    }

    const row = ecommerceDb
      .prepare('SELECT id, name, email, role FROM users WHERE id = ?')
      .get(decoded.userId) as AuthUser | undefined;

    if (!row) {
      res.status(401).json({ error: 'User account not found.' });
      return;
    }

    req.user = row;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

export function requireEcommerceAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  requireEcommerceAuth(req, res, () => {
    if (!req.user || req.user.role !== 'admin') {
      logEcommerceSecurityEvent({
        actorUserId: req.user?.id,
        actorEmail: req.user?.email || '',
        eventType: 'UNAUTHORIZED_ADMIN_ACCESS',
        severity: 'HIGH',
        details: `Blocked non-admin access to ${req.method} ${req.originalUrl}`,
        ipAddress: req.ip || '',
      });
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

export function requirePhishingAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required for AegisMail.' });
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecretPhishing) as JwtPayload;
    if (decoded.app !== 'phishing') {
      res.status(403).json({ error: 'Invalid application token scope.' });
      return;
    }

    const row = phishingDb
      .prepare('SELECT id, name, email, role FROM users WHERE id = ?')
      .get(decoded.userId) as AuthUser | undefined;

    if (!row) {
      res.status(401).json({ error: 'User account not found.' });
      return;
    }

    req.user = row;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

export function requirePhishingAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  requirePhishingAuth(req, res, () => {
    if (!req.user || req.user.role !== 'admin') {
      logPhishingSecurityEvent({
        actorUserId: req.user?.id,
        actorEmail: req.user?.email || '',
        eventType: 'UNAUTHORIZED_ADMIN_ACCESS',
        severity: 'HIGH',
        details: `Blocked non-admin access to ${req.method} ${req.originalUrl}`,
        ipAddress: req.ip || '',
      });
      res.status(403).json({ error: 'Security administrator privileges required.' });
      return;
    }
    next();
  });
}

export function requireInterAppAuth(req: Request, res: Response, next: NextFunction): void {
  const apiKey = req.headers['x-service-api-key'];
  if (!apiKey || apiKey !== env.interAppApiKey) {
    logEcommerceSecurityEvent({
      eventType: 'INVALID_INTER_APP_KEY',
      severity: 'HIGH',
      details: `Rejected unauthenticated /api/verify-order call from ${req.ip || 'unknown'}`,
      ipAddress: req.ip || '',
    });
    res.status(401).json({ error: 'Unauthorized backend service request.' });
    return;
  }
  next();
}
