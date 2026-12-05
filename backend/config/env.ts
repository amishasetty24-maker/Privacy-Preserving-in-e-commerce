import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTHORIZED_KANSO_SENDER,
  isAuthorizedKansoSender,
} from '../../shared/officialSender.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const projectEnvPath = path.join(projectRoot, '.env');
const inheritedAppBaseUrl = process.env.APP_BASE_URL;
const inheritedAppUrl = process.env.APP_URL;
const dotenvResult = dotenv.config({ path: projectEnvPath });
const projectAppBaseUrl = dotenvResult.parsed?.APP_BASE_URL;
const nodeEnv = process.env.NODE_ENV || dotenvResult.parsed?.NODE_ENV || 'development';

// In local development, make this project's explicit APP_BASE_URL authoritative.
// Keep dotenv's normal no-override behavior for every other setting and in production.
if (nodeEnv !== 'production' && cleanEnvValue(projectAppBaseUrl)) {
  process.env.APP_BASE_URL = cleanEnvValue(projectAppBaseUrl);
}

const appBaseUrlSource =
  nodeEnv !== 'production' && cleanEnvValue(projectAppBaseUrl)
    ? 'project .env'
    : cleanEnvValue(inheritedAppBaseUrl)
      ? 'process environment APP_BASE_URL'
      : cleanEnvValue(inheritedAppUrl)
        ? 'process environment APP_URL'
        : cleanEnvValue(projectAppBaseUrl)
          ? 'project .env APP_BASE_URL'
          : cleanEnvValue(dotenvResult.parsed?.APP_URL)
            ? 'project .env APP_URL'
            : 'development fallback';

function cleanEnvValue(value: string | undefined): string {
  let trimmed = (value || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeSmtpPassword(rawPass: string | undefined, smtpHost: string): string {
  const cleaned = cleanEnvValue(rawPass);
  if (
    smtpHost.toLowerCase().includes('gmail') &&
    /^[a-zA-Z]{4}(?:\s+[a-zA-Z]{4}){3}$/.test(cleaned)
  ) {
    return cleaned.replace(/\s+/g, '');
  }
  return cleaned;
}

const port = Number(process.env.PORT || 3000);

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '::1' ||
    normalized === '0.0.0.0' ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

export function resolveAppBaseUrl(
  configuredBaseUrl: string | undefined,
  legacyAppUrl: string | undefined,
  environment: string,
  developmentPort: number
): string {
  const configured = cleanEnvValue(configuredBaseUrl) || cleanEnvValue(legacyAppUrl);
  if (!configured && environment === 'production') {
    throw new Error('APP_BASE_URL must be configured with the public application URL in production.');
  }

  const rawUrl = configured || `http://localhost:${developmentPort}`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('APP_BASE_URL must be an absolute HTTP or HTTPS URL.');
  }

  if (
    !['http:', 'https:'].includes(parsedUrl.protocol) ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    throw new Error('APP_BASE_URL must be an absolute HTTP or HTTPS URL without credentials or query parameters.');
  }
  if (environment === 'production' && isLoopbackHostname(parsedUrl.hostname)) {
    throw new Error('APP_BASE_URL must use the public application domain in production, not a localhost address.');
  }

  return parsedUrl.toString().replace(/\/+$/, '');
}

const appBaseUrl = resolveAppBaseUrl(
  process.env.APP_BASE_URL,
  process.env.APP_URL,
  nodeEnv,
  port
);
const appUrl = appBaseUrl;

const smtpHost = cleanEnvValue(process.env.SMTP_HOST);
const smtpPort = Number(cleanEnvValue(process.env.SMTP_PORT) || 587);
const smtpSecureEnv = cleanEnvValue(process.env.SMTP_SECURE).toLowerCase();
const smtpSecure =
  smtpSecureEnv === 'true' ? true : smtpSecureEnv === 'false' ? false : smtpPort === 465;
const demoTrackingIntervalSeconds = Number(process.env.DEMO_TRACKING_INTERVAL_SECONDS || 30);
const configuredSmtpFrom = cleanEnvValue(process.env.SMTP_FROM);
const configuredSmtpFromAddresses =
  configuredSmtpFrom.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
const configuredSmtpFromAuthorized =
  configuredSmtpFromAddresses.length === 1 &&
  isAuthorizedKansoSender(configuredSmtpFromAddresses[0]);
if (configuredSmtpFrom && !configuredSmtpFromAuthorized) {
  console.warn(
    `Ignoring SMTP_FROM because it must use the authorized Kanso Goods sender ${AUTHORIZED_KANSO_SENDER}.`
  );
}
const smtpFrom = configuredSmtpFromAuthorized
  ? configuredSmtpFrom
  : `Kanso Goods <${AUTHORIZED_KANSO_SENDER}>`;

export const env = {
  port,
  appUrl,
  appBaseUrl,
  appBaseUrlSource,
  nodeEnv,
  demoTrackingIntervalMs:
    Number.isInteger(demoTrackingIntervalSeconds) && demoTrackingIntervalSeconds > 0
      ? demoTrackingIntervalSeconds * 1000
      : 30_000,

  // Separate secrets per application for strict isolation
  jwtSecretEcommerce:
    process.env.JWT_SECRET_ECOMMERCE || 'dev_ecommerce_jwt_secret_change_in_production_2026',
  jwtSecretPhishing:
    process.env.JWT_SECRET_PHISHING || 'dev_phishing_jwt_secret_change_in_production_2026',

  // Backend-to-backend service key for POST /api/verify-order
  interAppApiKey:
    process.env.INTER_APP_API_KEY || 'dev_inter_app_verify_key_change_in_production_2026',

  // Separate admin accounts & passwords configured strictly via environment variables / AI Studio Secrets
  ecommerceAdminEmail: (process.env.ECOMMERCE_ADMIN_EMAIL || 'admin@kansogoods.com')
    .trim()
    .toLowerCase(),
  ecommerceAdminPassword: cleanEnvValue(process.env.ECOMMERCE_ADMIN_PASSWORD),

  phishingAdminEmail: (process.env.PHISHING_ADMIN_EMAIL || 'secadmin@aegismail.io')
    .trim()
    .toLowerCase(),
  phishingAdminPassword: cleanEnvValue(process.env.PHISHING_ADMIN_PASSWORD),

  // SMTP configuration for Nodemailer
  smtpHost,
  smtpPort: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 587,
  smtpSecure,
  smtpUser: cleanEnvValue(process.env.SMTP_USER),
  smtpPass: normalizeSmtpPassword(process.env.SMTP_PASS, smtpHost),
  smtpFrom,

  get smtpConfigured(): boolean {
    return Boolean(this.smtpHost && this.smtpUser && this.smtpPass);
  },

  get missingSmtpVars(): string[] {
    const missing: string[] = [];
    if (!this.smtpHost) missing.push('SMTP_HOST');
    if (!cleanEnvValue(process.env.SMTP_PORT)) missing.push('SMTP_PORT');
    if (!this.smtpUser) missing.push('SMTP_USER');
    if (!this.smtpPass) missing.push('SMTP_PASS');
    if (!cleanEnvValue(process.env.SMTP_FROM)) missing.push('SMTP_FROM');
    return missing;
  },
};
