/**
 * BankShield AI — Stage 7: Conservative verdict state machine and safe explanations (FR-06, NFR-09).
 */

import type { BrandMatchSummary } from "./brand_matcher";
import type { DomainVerificationOutput } from "./domain_verifier";
import { verifyDomainForBrand } from "./domain_verifier";
import type {
  BankDomainPolicy,
  CredentialContextState,
  DynamicStatus,
  EngineConfig,
  FeatureDescriptor,
  Verdict,
} from "./schemas";

export interface ClassificationOutput {
  verdict: Verdict;
  reasons: string[];
  explanation: string;
}

/**
 * Checks whether the current URL is actually verified for a DIFFERENT bank than the top visual match,
 * or whether a domain match has contradictory visual evidence (PRD Page 21 / T08 / NFR-09).
 */
function findAnyApprovedBankForUrl(
  rawUrl: string | null | undefined,
  domainPolicies: Record<string, BankDomainPolicy>
): string | null {
  for (const bankId of Object.keys(domainPolicies)) {
    const res = verifyDomainForBrand(rawUrl, bankId, domainPolicies);
    if (res.status === "MATCH") {
      return bankId;
    }
  }
  return null;
}

export function classifyVerdict(params: {
  descriptor: FeatureDescriptor;
  match: BrandMatchSummary;
  domain: DomainVerificationOutput;
  rawUrl: string | null | undefined;
  domainPolicies: Record<string, BankDomainPolicy>;
  credentialContext: CredentialContextState;
  dynamicStatus: DynamicStatus;
  config: EngineConfig;
}): ClassificationOutput {
  const {
    descriptor,
    match,
    domain,
    rawUrl,
    domainPolicies,
    credentialContext,
    dynamicStatus,
    config,
  } = params;

  const reasons: string[] = [];
  const qualityOk =
    descriptor.quality.coverage_ratio >= config.min_quality_for_confident_verdict &&
    descriptor.quality.sampled_elements >= 3 &&
    descriptor.quality.missing_features.length <= 2;

  if (!qualityOk) {
    reasons.push("EXTRACTION_INADEQUATE");
    if (dynamicStatus === "TIMEOUT") {
      reasons.push("DYNAMIC_RECHECK_TIMEOUT");
    }
    return {
      verdict: "UNVERIFIED",
      reasons,
      explanation:
        "Page visual coverage was insufficient for a reliable verification; BankShield AI cannot certify this page as safe.",
    };
  }

  const hostApprovedBank = findAnyApprovedBankForUrl(rawUrl, domainPolicies);

  // Case A: No recognised bank match.
  if (!match.top_brand_id || match.top_score < config.weak_brand_similarity) {
    // Contradiction check: URL matches a known bank's allowlist, yet visual features do not match any known bank.
    if (hostApprovedBank !== null) {
      reasons.push("DOMAIN_VISUAL_CONTRADICTION");
      return {
        verdict: "UNVERIFIED",
        reasons,
        explanation:
          "This hostname is allowlisted for a known bank, but the visible layout did not match expected bank references.",
      };
    }

    reasons.push("NO_RECOGNISED_BANK_VISUAL_MATCH");
    return {
      verdict: "NO_KNOWN_BANK_MATCH",
      reasons,
      explanation:
        "No known reference bank visual profile matched this page. Absence of a match is not a guarantee of safety.",
    };
  }

  const strongVisual = match.top_score >= config.strong_brand_similarity;
  const verifiedThemeVariant =
    domain.status === "MATCH" &&
    match.top_score >= 0.55 &&
    match.margin >= 0.12 &&
    (match.best_match?.components.brand_token_similarity ?? 0) >= 0.5 &&
    credentialContext === "PRESENT";
  const clearMargin =
    match.second_brand_id === null || match.margin >= config.min_brand_margin;

  // Contradiction check: host is allowlisted for Bank X, but visual profile strongly matches Bank Y.
  if (hostApprovedBank !== null && hostApprovedBank !== match.top_brand_id) {
    reasons.push("DOMAIN_VISUAL_CONTRADICTION", "CROSS_BRAND_MISMATCH");
    return {
      verdict: "UNVERIFIED",
      reasons,
      explanation: `Visual features resemble ${match.top_brand_name ?? match.top_brand_id}, which conflicts with the verified domain policy for this host.`,
    };
  }

  // Case B: Ambiguous or moderate visual match.
  if ((!strongVisual && !verifiedThemeVariant) || !clearMargin) {
    reasons.push("AMBIGUOUS_VISUAL_MATCH");
    if (!clearMargin) {
      reasons.push("NARROW_TOP2_MARGIN");
    }
    if (domain.status === "MISMATCH") {
      reasons.push("HOST_NOT_VERIFIED");
    }
    if (dynamicStatus === "TIMEOUT") {
      reasons.push("DYNAMIC_RECHECK_TIMEOUT");
    }
    return {
      verdict: "UNVERIFIED",
      reasons,
      explanation: `Visual signals partially resemble ${match.top_brand_name ?? match.top_brand_id} but remain inconclusive. Proceed with caution.`,
    };
  }

  // Case C: Strong, clear visual match.
  reasons.push("VISUAL_BRAND_MATCH");

  if (domain.status === "MATCH") {
    reasons.push(domain.reason_code);
    return {
      verdict: "LOW_RISK",
      reasons,
      explanation: `Visual appearance matches ${match.top_brand_name ?? match.top_brand_id} on a verified host (${domain.canonical_hostname ?? "verified"}). Standard caution still applies.`,
    };
  }

  if (domain.status === "MISMATCH") {
    reasons.push("HOST_NOT_VERIFIED");
    if (credentialContext === "PRESENT") {
      reasons.push("CREDENTIAL_CONTEXT_PRESENT");
      return {
        verdict: "HIGH_RISK",
        reasons,
        explanation: `Potential banking impersonation detected. This page resembles ${match.top_brand_name ?? match.top_brand_id}, but its website address is not verified for that bank. Do not enter banking credentials or OTP. Open your bank using a trusted source.`,
      };
    }

    reasons.push(
      credentialContext === "ABSENT"
        ? "CREDENTIAL_CONTEXT_ABSENT"
        : "CREDENTIAL_CONTEXT_UNKNOWN"
    );
    return {
      verdict: "UNVERIFIED",
      reasons,
      explanation: `Visual features resemble ${match.top_brand_name ?? match.top_brand_id} on an unverified host, without clear credential-requesting form structure (such as an informational or non-login page).`,
    };
  }

  // Domain UNKNOWN or INVALID (e.g. URL absent or malformed)
  reasons.push(domain.reason_code);
  return {
    verdict: "UNVERIFIED",
    reasons,
    explanation: `Visual features resemble ${match.top_brand_name ?? match.top_brand_id}, but the host could not be verified.`,
  };
}
