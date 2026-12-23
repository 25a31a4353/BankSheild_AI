/**
 * BankShield AI — Stage 5: Confidence, margin, quality, and evidence gate (FR-07).
 * Determines whether current evidence justifies an immediate early exit,
 * warrants a single bounded dynamic DOM recheck, or resolves conservatively.
 */

import type { BrandMatchSummary } from "./brand_matcher";
import type { DomainVerificationOutput } from "./domain_verifier";
import type {
  CredentialContextState,
  EngineConfig,
  FeatureDescriptor,
} from "./schemas";

export type GateDecision =
  | { action: "EARLY_EXIT"; reason_code: string }
  | { action: "RECHECK"; reason_code: string }
  | { action: "FINALIZE"; reason_code: string };

export function evaluateEvidenceGate(params: {
  descriptor: FeatureDescriptor;
  match: BrandMatchSummary;
  domain: DomainVerificationOutput;
  credentialContext: CredentialContextState;
  config: EngineConfig;
  alreadyRechecked: boolean;
  recheckSupported: boolean;
}): GateDecision {
  const {
    descriptor,
    match,
    domain,
    credentialContext,
    config,
    alreadyRechecked,
    recheckSupported,
  } = params;

  const qualityOk =
    descriptor.quality.coverage_ratio >= config.min_quality_for_confident_verdict &&
    descriptor.quality.sampled_elements >= 3 &&
    descriptor.quality.missing_features.length <= 2;

  const canRecheck =
    config.enable_dynamic_recheck && recheckSupported && !alreadyRechecked;

  // 1. Sparse / incomplete initial render: try bounded recheck once before giving up.
  if (!qualityOk) {
    if (canRecheck) {
      return { action: "RECHECK", reason_code: "LOW_EXTRACTION_COVERAGE" };
    }
    return { action: "FINALIZE", reason_code: "EXTRACTION_INADEQUATE" };
  }

  // 2. Clearly no known bank match with adequate page coverage -> early exit.
  if (!match.top_brand_id || match.top_score < config.weak_brand_similarity) {
    if (config.enable_early_exit) {
      return { action: "EARLY_EXIT", reason_code: "NO_RECOGNISED_BRAND" };
    }
    return { action: "FINALIZE", reason_code: "NO_RECOGNISED_BRAND" };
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

  // 3. Strong unambiguous visual match (or verified-host theme variant with matching brand tokens).
  if ((strongVisual && clearMargin) || (verifiedThemeVariant && clearMargin)) {
    if (domain.status === "MATCH") {
      return config.enable_early_exit
        ? { action: "EARLY_EXIT", reason_code: "SUFFICIENT_VERIFIED_EVIDENCE" }
        : { action: "FINALIZE", reason_code: "SUFFICIENT_VERIFIED_EVIDENCE" };
    }

    if (domain.status === "MISMATCH" && credentialContext === "PRESENT") {
      return config.enable_early_exit
        ? { action: "EARLY_EXIT", reason_code: "SUFFICIENT_HIGH_RISK_EVIDENCE" }
        : { action: "FINALIZE", reason_code: "SUFFICIENT_HIGH_RISK_EVIDENCE" };
    }

    // Strong visual match on mismatched host without credential UI yet:
    // could be a delayed-render login form OR a benign article/news mention.
    if (domain.status === "MISMATCH" && credentialContext !== "PRESENT") {
      if (canRecheck) {
        return {
          action: "RECHECK",
          reason_code: "MISMATCH_WITH_ABSENT_OR_UNKNOWN_CREDENTIAL_CONTEXT",
        };
      }
      return {
        action: "FINALIZE",
        reason_code: "MISMATCH_WITHOUT_CREDENTIAL_CONTEXT",
      };
    }

    // URL absent or invalid
    return { action: "FINALIZE", reason_code: "DOMAIN_NOT_VERIFIABLE" };
  }

  // 4. Ambiguous visual match (moderate similarity or narrow top-1/top-2 margin).
  if (canRecheck) {
    return {
      action: "RECHECK",
      reason_code: clearMargin
        ? "MODERATE_SIMILARITY_AMBIGUOUS"
        : "NARROW_TOP2_MARGIN",
    };
  }

  return {
    action: "FINALIZE",
    reason_code: clearMargin
      ? "INSUFFICIENT_VISUAL_CONFIDENCE"
      : "AMBIGUOUS_BRAND_MARGIN",
  };
}
