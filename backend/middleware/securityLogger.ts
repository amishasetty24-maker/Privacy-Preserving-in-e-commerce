import { ecommerceDb } from '../database/ecommerceDb.ts';
import { phishingDb } from '../database/phishingDb.ts';

export interface SecurityEventInput {
  actorUserId?: number | null;
  actorEmail?: string;
  eventType: string;
  severity?: 'INFO' | 'WARN' | 'HIGH';
  details: string;
  ipAddress?: string;
}

export function logEcommerceSecurityEvent(input: SecurityEventInput): void {
  try {
    ecommerceDb
      .prepare(
        `INSERT INTO security_events (actor_user_id, actor_email, event_type, severity, details, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.actorUserId ?? null,
        input.actorEmail ?? '',
        input.eventType,
        input.severity ?? 'INFO',
        input.details,
        input.ipAddress ?? '',
        new Date().toISOString()
      );
  } catch (err) {
    console.error('Failed to log ecommerce security event:', err);
  }
}

export function logPhishingSecurityEvent(input: SecurityEventInput): void {
  try {
    phishingDb
      .prepare(
        `INSERT INTO security_logs (actor_user_id, actor_email, event_type, severity, details, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.actorUserId ?? null,
        input.actorEmail ?? '',
        input.eventType,
        input.severity ?? 'INFO',
        input.details,
        input.ipAddress ?? '',
        new Date().toISOString()
      );
  } catch (err) {
    console.error('Failed to log phishing security event:', err);
  }
}
