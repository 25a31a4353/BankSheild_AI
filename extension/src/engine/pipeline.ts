/**
 * BankShield AI — End-to-end Adaptive Hybrid Detection Pipeline (Stages 1–7).
 * Supports full adaptive hybrid execution as well as controlled ablation modes
 * for fair empirical benchmarking (PRD Section 11).
 */

import { evaluateEvidenceGate } from "./adaptive_gate";
import { matchBrandFromDescriptors } from "./brand_matcher";
import { verifyDomainForBrand } from "./domain_verifier";
import { runBoundedDynamicRecheck } from "./dynamic_recheck";
import { ReferenceCache } from "./reference_cache";
import { classifyVerdict } from "./risk_classifier";
import {
  buildErrorResult,
  DEFAULT_ENGINE_CONFIG,
  FEATURE_SCHEMA_VERSION,
  PROTOCOL_SCHEMA_VERSION,
  validateFeatureDescriptor,
  type DetectionResult,
  type DynamicStatus,
  type EngineConfig,
  type FeatureDescriptor,
  type RecheckCallback,
} from "./schemas";

export type PipelineExecutionMode =
  | "ADAPTIVE_HYBRID"
  | "FULL_NO_CACHE_NO_EARLY_EXIT"
  | "CACHED_LIGHTWEIGHT_STATIC"
  | "ALWAYS_RECHECK";

export interface AnalyzePageInput {
  descriptor: unknown;
  url?: string | null;
  manifest: unknown;
  records: unknown;
  config?: Partial<EngineConfig>;
  cache?: ReferenceCache;
  recheckCallback?: RecheckCallback;
  executionMode?: PipelineExecutionMode;
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function roundMs(value: number): number {
  return Number(Math.max(0, value).toFixed(3));
}

export async function analyzeLiveDescriptor(
  input: AnalyzePageInput
): Promise<DetectionResult> {
  const totalStart = nowMs();
  const stageTimes: Record<string, number> = {};
  const stagesRun: string[] = [];

  const execMode: PipelineExecutionMode = input.executionMode ?? "ADAPTIVE_HYBRID";
  const baseConfig: EngineConfig = { ...DEFAULT_ENGINE_CONFIG, ...input.config, cloud_enabled: false };

  // Apply ablation overrides deterministically without touching core algorithms.
  const effectiveConfig: EngineConfig = {
    ...baseConfig,
    enable_cache:
      execMode === "FULL_NO_CACHE_NO_EARLY_EXIT" ? false : baseConfig.enable_cache,
    enable_early_exit:
      execMode === "FULL_NO_CACHE_NO_EARLY_EXIT" || execMode === "ALWAYS_RECHECK"
        ? false
        : baseConfig.enable_early_exit,
    enable_dynamic_recheck:
      execMode === "CACHED_LIGHTWEIGHT_STATIC" || execMode === "FULL_NO_CACHE_NO_EARLY_EXIT"
        ? false
        : baseConfig.enable_dynamic_recheck,
  };

  // Stage 1: Validate untrusted descriptor payload.
  const tValidateStart = nowMs();
  const validated = validateFeatureDescriptor(input.descriptor);
  stageTimes["validate"] = roundMs(nowMs() - tValidateStart);
  stagesRun.push("extract_validate");

  if (!validated.ok || !validated.value) {
    const rawObj =
      input.descriptor && typeof input.descriptor === "object"
        ? (input.descriptor as Record<string, unknown>)
        : {};
    const reqId = typeof rawObj["request_id"] === "string" ? rawObj["request_id"] : "invalid_req";
    const docTok =
      typeof rawObj["document_token"] === "string" ? rawObj["document_token"] : "invalid_doc";
    return buildErrorResult({
      requestId: reqId,
      documentToken: docTok,
      errorCode: validated.errorCode ?? "INVALID_DESCRIPTOR",
      reasonCode: validated.errorCode ?? "INVALID_DESCRIPTOR",
      explanation: validated.reason ?? "Invalid feature descriptor payload.",
      verdict: "ERROR",
      elapsedMs: roundMs(nowMs() - totalStart),
    });
  }

  let activeDescriptor: FeatureDescriptor = validated.value;

  // Stage 1b: Reference bundle load / cache verification.
  const tCacheStart = nowMs();
  const cache = input.cache ?? new ReferenceCache();
  const cacheRes = cache.load(input.manifest, input.records, effectiveConfig.enable_cache);
  stageTimes["cache"] = roundMs(nowMs() - tCacheStart);
  stagesRun.push("reference_cache");

  if (!cacheRes.ok || !cacheRes.bundle) {
    return buildErrorResult({
      requestId: activeDescriptor.request_id,
      documentToken: activeDescriptor.document_token,
      errorCode: cacheRes.errorCode ?? "REFERENCE_BUNDLE_ERROR",
      reasonCode: cacheRes.errorCode ?? "REFERENCE_BUNDLE_ERROR",
      explanation: cacheRes.reason ?? "Reference bundle missing or invalid.",
      cacheStatus: cacheRes.cacheStatus,
      verdict: "ERROR",
      elapsedMs: roundMs(nowMs() - totalStart),
    });
  }

  const bundle = cacheRes.bundle;
  const bypassShortlist = execMode === "FULL_NO_CACHE_NO_EARLY_EXIT";

  // Stage 2 & 3: pHash shortlist + weighted visual feature matching.
  const tMatchStart = nowMs();
  let match = matchBrandFromDescriptors(activeDescriptor, bundle.records, effectiveConfig, {
    bypassShortlist,
  });
  stageTimes["fingerprint_and_match"] = roundMs(nowMs() - tMatchStart);
  stagesRun.push("fingerprint", "match");

  // Stage 4: Canonical browser-trusted hostname verification.
  const tDomainStart = nowMs();
  let domain = verifyDomainForBrand(
    input.url,
    match.top_brand_id,
    bundle.manifest.domain_policies
  );
  stageTimes["domain"] = roundMs(nowMs() - tDomainStart);
  stagesRun.push("domain");

  // Stage 5: Confidence & evidence gate.
  const tGateStart = nowMs();
  const gateDecision = evaluateEvidenceGate({
    descriptor: activeDescriptor,
    match,
    domain,
    credentialContext: activeDescriptor.login_context.context_state,
    config: effectiveConfig,
    alreadyRechecked: false,
    recheckSupported: Boolean(input.recheckCallback),
  });
  stageTimes["gate"] = roundMs(nowMs() - tGateStart);
  stagesRun.push("gate");

  let earlyExit = gateDecision.action === "EARLY_EXIT";
  let dynamicStatus: DynamicStatus = "NOT_NEEDED";
  let errorCode: string | null = null;

  const shouldRecheck =
    execMode === "ALWAYS_RECHECK"
      ? effectiveConfig.enable_dynamic_recheck && Boolean(input.recheckCallback)
      : gateDecision.action === "RECHECK";

  if (shouldRecheck) {
    earlyExit = false;
    const tRecheckStart = nowMs();
    const elapsedSoFar = nowMs() - totalStart;
    const remainingBudget = effectiveConfig.total_job_deadline_ms - elapsedSoFar;

    const recheckOutcome = await runBoundedDynamicRecheck({
      requestId: activeDescriptor.request_id,
      documentToken: activeDescriptor.document_token,
      config: effectiveConfig,
      recheckCallback: input.recheckCallback,
      remainingBudgetMs: remainingBudget,
    });
    stageTimes["dynamic_recheck"] = roundMs(nowMs() - tRecheckStart);
    stagesRun.push("dynamic_recheck");
    dynamicStatus = recheckOutcome.status;

    if (recheckOutcome.status === "RAN" && recheckOutcome.descriptor) {
      activeDescriptor = recheckOutcome.descriptor;
      const tReMatchStart = nowMs();
      match = matchBrandFromDescriptors(activeDescriptor, bundle.records, effectiveConfig, {
        bypassShortlist,
      });
      domain = verifyDomainForBrand(
        input.url,
        match.top_brand_id,
        bundle.manifest.domain_policies
      );
      stageTimes["rematch"] = roundMs(nowMs() - tReMatchStart);
      stagesRun.push("rematch");
    } else if (recheckOutcome.errorCode) {
      errorCode = recheckOutcome.errorCode;
    }
  } else if (!effectiveConfig.enable_dynamic_recheck && gateDecision.action === "RECHECK") {
    dynamicStatus = "DISABLED";
  }

  // Stage 7: Conservative risk classification.
  const tClassifyStart = nowMs();
  const classification = classifyVerdict({
    descriptor: activeDescriptor,
    match,
    domain,
    rawUrl: input.url,
    domainPolicies: bundle.manifest.domain_policies,
    credentialContext: activeDescriptor.login_context.context_state,
    dynamicStatus,
    config: effectiveConfig,
  });
  stageTimes["classify"] = roundMs(nowMs() - tClassifyStart);
  stagesRun.push("classify");

  return {
    schema_version: PROTOCOL_SCHEMA_VERSION,
    request_id: activeDescriptor.request_id,
    document_token: activeDescriptor.document_token,
    mode: "LIVE_DOM",
    feature_schema_version: FEATURE_SCHEMA_VERSION,
    reference_version: bundle.manifest.index_version,
    brand_id: match.top_brand_id,
    brand_name: match.top_brand_name,
    visual_similarity: match.best_match ? match.best_match.visual_similarity : null,
    similarity_method: "layout_hash_and_visual_features",
    similarity_components: match.best_match ? match.best_match.components : null,
    margin: match.top_brand_id ? match.margin : null,
    quality: activeDescriptor.quality.coverage_ratio,
    domain_status: domain.status,
    credential_context: activeDescriptor.login_context.context_state,
    verdict: classification.verdict,
    reasons: classification.reasons,
    explanation: classification.explanation,
    stages_run: stagesRun,
    early_exit: earlyExit,
    dynamic_status: dynamicStatus,
    elapsed_ms: roundMs(nowMs() - totalStart),
    stage_times_ms: stageTimes,
    cache_status: cacheRes.cacheStatus,
    error_code: errorCode,
  };
}
