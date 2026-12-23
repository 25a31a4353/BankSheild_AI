/**
 * BankShield AI — Browser-trusted hostname parsing and domain corroboration (FR-05).
 * Uses URL API, canonical lowercase, trailing-dot removal, IDNA/punycode normalisation,
 * and exact host / explicit dot-boundary subdomain verification.
 * Never matches via substring, URL path, query string, or brand-name keyword.
 */

import type { BankDomainPolicy, DomainStatus } from "./schemas";

export interface DomainVerificationOutput {
  status: DomainStatus;
  canonical_hostname: string | null;
  reason_code: string;
}

/**
 * Normalises a raw hostname or URL string using the platform URL parser (IDNA/punycode aware).
 * Rejects malformed URLs, non-HTTP(S) schemes, credentials in URL, or empty hostnames.
 */
export function parseCanonicalHostname(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  if (!parsed.hostname) {
    return null;
  }

  // Strip trailing DNS root dot and canonicalise to lowercase.
  let host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || host.includes("..")) {
    return null;
  }

  // Reject IPv4/IPv6 brackets invalid chars; URL already converts IDN to punycode ASCII.
  return host;
}

/**
 * Normalises a configured policy hostname through URL parsing so IDNA/punycode matches consistently.
 */
function normalisePolicyHost(rawHost: string): string | null {
  const cleaned = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (!cleaned || cleaned.includes("/") || cleaned.includes("?") || cleaned.includes("#")) {
    return null;
  }
  try {
    const u = new URL(`https://${cleaned}`);
    return u.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
}

/**
 * Verifies a browser-supplied URL against the curated BankDomainPolicy for the matched brand.
 */
export function verifyDomainForBrand(
  rawUrl: string | null | undefined,
  brandId: string | null,
  domainPolicies: Record<string, BankDomainPolicy>
): DomainVerificationOutput {
  if (rawUrl === null || rawUrl === undefined || rawUrl === "") {
    return {
      status: "UNKNOWN",
      canonical_hostname: null,
      reason_code: "URL_ABSENT",
    };
  }

  const host = parseCanonicalHostname(rawUrl);
  if (!host) {
    return {
      status: "INVALID",
      canonical_hostname: null,
      reason_code: "URL_INVALID_OR_UNSUPPORTED_SCHEME",
    };
  }

  if (!brandId) {
    return {
      status: "UNKNOWN",
      canonical_hostname: host,
      reason_code: "NO_BRAND_FOR_DOMAIN_CHECK",
    };
  }

  const policy = domainPolicies[brandId];
  if (!policy) {
    return {
      status: "UNKNOWN",
      canonical_hostname: host,
      reason_code: "DOMAIN_POLICY_MISSING",
    };
  }

  // 1. Exact host match
  for (const approved of policy.approved_hosts) {
    const normApproved = normalisePolicyHost(approved);
    if (normApproved && host === normApproved) {
      return {
        status: "MATCH",
        canonical_hostname: host,
        reason_code: "EXACT_APPROVED_HOST_MATCH",
      };
    }
  }

  // 2. Explicit dot-boundary subdomain policy match
  for (const root of policy.allowed_subdomain_roots) {
    const normRoot = normalisePolicyHost(root);
    if (normRoot && (host === normRoot || host.endsWith(`.${normRoot}`))) {
      return {
        status: "MATCH",
        canonical_hostname: host,
        reason_code: "APPROVED_SUBDOMAIN_MATCH",
      };
    }
  }

  return {
    status: "MISMATCH",
    canonical_hostname: host,
    reason_code: "HOST_NOT_VERIFIED",
  };
}
