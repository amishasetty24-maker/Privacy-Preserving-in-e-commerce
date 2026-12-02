export type UrlRiskLevel = 'NONE' | 'SAFE' | 'LOW_RISK' | 'SUSPICIOUS' | 'DANGEROUS';

export interface UrlFinding {
  url: string;
  hostname: string;
  risk: UrlRiskLevel;
  flags: string[];
}

export interface UrlAnalysisReport {
  total_urls: number;
  overall_risk: UrlRiskLevel;
  findings: UrlFinding[];
  summary: string;
}

const URL_SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'rb.gy',
  'shorturl.at',
  'cutt.ly',
  'tiny.cc',
]);

const UNUSUAL_TLDS = new Set([
  '.xyz',
  '.tk',
  '.ml',
  '.ga',
  '.cf',
  '.gq',
  '.top',
  '.click',
  '.zip',
  '.mov',
  '.work',
  '.loan',
  '.support',
  '.rest',
]);

const KNOWN_SAFE_DOMAINS = new Set(['kansogoods.com', 'localhost', '127.0.0.1']);

const BRAND_LOOKALIKE_PATTERNS = [
  /k[a4@]ns[o0][-._]?g[o0]{2}ds/i,
  /kanso.*verify/i,
  /kanso.*security/i,
  /kanso.*refund/i,
  /paypa[l1!]/i,
  /amaz[o0]n/i,
  /micr[o0]s[o0]ft/i,
  /g[o0]{2}gle/i,
  /app[l1]e/i,
];

function isIpHostname(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '');
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  const ipv6 = /^[0-9a-f:]+$/i;
  return ipv4.test(clean) || (clean.includes(':') && ipv6.test(clean));
}

export function analyzeExtractedUrls(urls: string[], appHost?: string): UrlAnalysisReport {
  if (urls.length === 0) {
    return {
      total_urls: 0,
      overall_risk: 'NONE',
      findings: [],
      summary: 'No URLs were found in this email.',
    };
  }

  const safeDomains = new Set(KNOWN_SAFE_DOMAINS);
  if (appHost) {
    try {
      safeDomains.add(new URL(appHost).hostname.toLowerCase());
    } catch {
      // ignore invalid appHost
    }
  }

  const findings: UrlFinding[] = [];
  let maxSeverity = 0; // 0=SAFE, 1=LOW_RISK, 2=SUSPICIOUS, 3=DANGEROUS

  for (const rawUrl of urls) {
    const flags: string[] = [];
    let severity = 0;
    let hostname = '';

    try {
      const parsed = new URL(rawUrl);
      hostname = parsed.hostname.toLowerCase();

      // 1. Userinfo "@" trick inside URL (e.g. https://kansogoods.com@evil.xyz)
      if (parsed.username || parsed.password || rawUrl.includes('@')) {
        flags.push('Contains "@" credential/obfuscation pattern in URL');
        severity = Math.max(severity, 3);
      }

      // 2. IP address instead of domain name
      if (isIpHostname(hostname) && !safeDomains.has(hostname)) {
        flags.push('Uses raw IP address instead of a registered domain name');
        severity = Math.max(severity, 3);
      }

      // 3. Punycode / IDN homograph
      if (hostname.includes('xn--')) {
        flags.push('Uses Punycode (xn--) internationalized domain that may spoof lookalike characters');
        severity = Math.max(severity, 3);
      }

      // 4. URL shortener
      if (URL_SHORTENERS.has(hostname)) {
        flags.push('Uses URL shortener that obscures the final destination');
        severity = Math.max(severity, 2);
      }

      // 5. Unusual or high-abuse TLD
      for (const tld of UNUSUAL_TLDS) {
        if (hostname.endsWith(tld)) {
          flags.push(`Uses unusual/high-risk top-level domain (${tld})`);
          severity = Math.max(severity, 2);
          break;
        }
      }

      // 6. Misleading brand lookalike domain
      const isExactSafe =
        safeDomains.has(hostname) ||
        Array.from(safeDomains).some((d) => hostname.endsWith(`.${d}`));

      if (!isExactSafe) {
        for (const pattern of BRAND_LOOKALIKE_PATTERNS) {
          if (pattern.test(hostname)) {
            flags.push('Domain resembles a known brand/storefront but does not match the official domain');
            severity = Math.max(severity, 3);
            break;
          }
        }
      }

      // 7. Excessive subdomains (> 3 labels)
      const labels = hostname.split('.');
      if (labels.length > 4) {
        flags.push('Contains excessive subdomain nesting often used to hide the true root domain');
        severity = Math.max(severity, 2);
      }

      // 8. Suspicious query/path keywords or executable extensions on external domains
      const pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
      if (/\.(exe|scr|bat|vbs|js|msi|jar|zip)(\?|$)/i.test(parsed.pathname)) {
        flags.push('Links directly to an executable or archive payload');
        severity = Math.max(severity, 3);
      }
      if (!isExactSafe && /(verify-account|confirm-billing|urgent-refund|suspend|login-check|password-reset)/i.test(pathAndQuery)) {
        flags.push('URL path/query contains credential-harvesting lure keywords');
        severity = Math.max(severity, 2);
      }

      // 9. Plain HTTP instead of HTTPS (ignore localhost dev preview)
      if (parsed.protocol === 'http:' && hostname !== 'localhost' && hostname !== '127.0.0.1') {
        flags.push('Uses unencrypted HTTP instead of HTTPS');
        severity = Math.max(severity, 1);
      }
    } catch {
      flags.push('Malformed or obfuscated URL structure');
      severity = Math.max(severity, 2);
    }

    const riskMap: Record<number, UrlRiskLevel> = {
      0: 'SAFE',
      1: 'LOW_RISK',
      2: 'SUSPICIOUS',
      3: 'DANGEROUS',
    };

    const risk = riskMap[severity];
    maxSeverity = Math.max(maxSeverity, severity);

    findings.push({
      url: rawUrl,
      hostname,
      risk,
      flags,
    });
  }

  const overallMap: Record<number, UrlRiskLevel> = {
    0: 'SAFE',
    1: 'LOW_RISK',
    2: 'SUSPICIOUS',
    3: 'DANGEROUS',
  };

  const overallRisk = overallMap[maxSeverity];
  const flaggedCount = findings.filter((f) => f.flags.length > 0).length;

  let summary = `Inspected ${urls.length} URL(s) statically (no links visited). `;
  if (overallRisk === 'SAFE') {
    summary += 'No suspicious URL characteristics detected.';
  } else {
    summary += `${flaggedCount} URL(s) flagged with ${overallRisk.replace('_', ' ').toLowerCase()} characteristics.`;
  }

  return {
    total_urls: urls.length,
    overall_risk: overallRisk,
    findings,
    summary,
  };
}
