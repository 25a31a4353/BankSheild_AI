/**
 * BankShield AI — Typed schemas, configuration defaults, and strict runtime validators.
 * Enforces PRD Section 9 contracts and NFR-04/NFR-06/NFR-07 security boundaries.
 */

export const PROTOCOL_SCHEMA_VERSION = "1.0.0";
export const FEATURE_SCHEMA_VERSION = "1.0.0";
export const MAX_DESCRIPTOR_BYTES = 64 * 1024; // NFR-04: 64 KiB cap
export const MAX_SAMPLED_ELEMENTS = 500; // NFR-04: 500 sampled elements cap

export type DetectionMode = "LIVE_DOM" | "OFFLINE_SCREENSHOT";
export type DomainStatus = "MATCH" | "MISMATCH" | "UNKNOWN" | "INVALID";
export type CredentialContextState = "PRESENT" | "ABSENT" | "UNKNOWN";
export type Verdict =
  | "LOW_RISK"
  | "HIGH_RISK"
  | "UNVERIFIED"
  | "NO_KNOWN_BANK_MATCH"
  | "NOT_SCANNED"
  | "ERROR";

export type DynamicStatus =
  | "NOT_NEEDED"
  | "RAN"
  | "TIMEOUT"
  | "DISABLED"
  | "NOT_APPLICABLE"
  | "FAILED";

export type CacheStatus = "HIT" | "MISS" | "RELOADED" | "INVALID" | "BYPASSED";

export type MissingFeatureKey =
  | "brand_indicators"
  | "colour_palette"
  | "layout"
  | "typography"
  | "login_context"
  | "logo_cues";

export type ViewportBucket = "mobile" | "tablet" | "desktop" | "wide";

export interface FeatureDescriptor {
  schema_version: string;
  feature_schema_version: string;
  request_id: string;
  document_token: string;
  mode: "LIVE_DOM";
  viewport: {
    width: number;
    height: number;
    bucket: ViewportBucket;
  };
  brand_indicators: {
    matched_token_ids: Record<string, number>;
    title_token_ids: string[];
    heading_token_ids: string[];
    logo_cue_token_ids: string[];
  };
  colour_palette: {
    fg_hist: number[]; // 27 bins (3x3x3 quantised RGB)
    bg_hist: number[]; // 27 bins
    accent_hist: number[]; // 27 bins
  };
  layout: {
    grid_size: 8;
    occupancy_grid: number[]; // 64 values in [0, 1]
    category_grid: number[]; // 64 values in [0, 1] for synthetic DCT pHash
    proportions: {
      header: number;
      logo: number;
      form: number;
      button: number;
      content: number;
    };
  };
  typography: {
    font_size_bins: number[]; // 6 bins
    weight_bins: number[]; // 3 bins
    family_categories: number[]; // 4 bins
  };
  login_context: {
    password_inputs: number;
    otp_like_inputs: number;
    username_like_inputs: number;
    form_count: number;
    submit_button_count: number;
    has_login_button_cue: boolean;
    context_state: CredentialContextState;
  };
  logo_cues: {
    visible_logo_count: number;
    has_header_logo: boolean;
    absent: boolean;
  };
  quality: {
    coverage_ratio: number;
    sampled_elements: number;
    skipped_frames: number;
    shadow_roots_skipped: number;
    freshness: "INITIAL" | "MUTATED_SETTLED" | "RECHECK";
    missing_features: MissingFeatureKey[];
  };
}

export interface BankDomainPolicy {
  approved_hosts: string[];
  allowed_subdomain_roots: string[];
  official_evidence: string;
  verified_at: string;
}

export interface LiveReferenceRecord {
  reference_id: string;
  brand_id: string;
  display_name: string;
  alias_token_ids: string[];
  namespace: "synthetic_test" | "official_verified";
  viewport_bucket: ViewportBucket;
  theme: string;
  language: string;
  source_provenance: string;
  verified_at: string;
  layout_hash: string; // 16-char hex (64-bit)
  live_descriptor: FeatureDescriptor;
}

export interface ReferenceManifest {
  schema_version: string;
  feature_schema_version: string;
  index_version: string;
  generated_at: string;
  namespace: "synthetic_test" | "official_verified";
  bundle_checksum: string;
  brand_vocabulary: Record<string, string[]>; // token_id -> lowercase public match keywords
  domain_policies: Record<string, BankDomainPolicy>; // brand_id -> policy
  descriptor_count: number;
}

export interface ReferenceBundle {
  manifest: ReferenceManifest;
  records: LiveReferenceRecord[];
}

export interface SimilarityComponents {
  phash_similarity: number;
  colour_similarity: number;
  layout_similarity: number;
  typography_similarity: number;
  brand_token_similarity: number;
  logo_cue_similarity: number;
}

export interface CandidateMatch {
  reference_id: string;
  brand_id: string;
  display_name: string;
  phash_distance: number;
  phash_similarity: number;
  visual_similarity: number;
  components: SimilarityComponents;
}

export interface DetectionResult {
  schema_version: string;
  request_id: string;
  document_token: string;
  mode: DetectionMode;
  feature_schema_version: string;
  reference_version: string | null;
  brand_id: string | null;
  brand_name: string | null;
  visual_similarity: number | null;
  similarity_method: string;
  similarity_components: SimilarityComponents | null;
  margin: number | null;
  quality: number | null;
  domain_status: DomainStatus;
  credential_context: CredentialContextState;
  verdict: Verdict;
  reasons: string[];
  explanation: string;
  stages_run: string[];
  early_exit: boolean;
  dynamic_status: DynamicStatus;
  elapsed_ms: number | null;
  stage_times_ms: Record<string, number>;
  cache_status: CacheStatus;
  error_code: string | null;
}

/**
 * Provisional engineering thresholds (PRD Section 7.2 / 10 / 11).
 * Explicitly configurable so calibration and ablations never hard-code magic outcomes.
 */
export interface EngineConfig {
  shortlist_size: number;
  phash_max_hamming_shortlist: number;
  strong_brand_similarity: number;
  weak_brand_similarity: number;
  min_brand_margin: number;
  min_quality_for_confident_verdict: number;
  contradictory_similarity_ceiling: number;
  enable_cache: boolean;
  enable_early_exit: boolean;
  enable_dynamic_recheck: boolean;
  dynamic_recheck_delay_ms: number;
  dynamic_recheck_timeout_ms: number;
  total_job_deadline_ms: number;
  cloud_enabled: false; // P2 future boundary: always disabled in MVP
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  shortlist_size: 8,
  phash_max_hamming_shortlist: 24,
  strong_brand_similarity: 0.72,
  weak_brand_similarity: 0.50,
  min_brand_margin: 0.08,
  min_quality_for_confident_verdict: 0.55,
  contradictory_similarity_ceiling: 0.45,
  enable_cache: true,
  enable_early_exit: true,
  enable_dynamic_recheck: true,
  dynamic_recheck_delay_ms: 350,
  dynamic_recheck_timeout_ms: 1500,
  total_job_deadline_ms: 2000,
  cloud_enabled: false,
};

export type RecheckCallback = (
  requestId: string,
  documentToken: string,
  timeoutMs: number
) => Promise<FeatureDescriptor | null>;

const ALLOWED_TOP_KEYS = new Set([
  "schema_version",
  "feature_schema_version",
  "request_id",
  "document_token",
  "mode",
  "viewport",
  "brand_indicators",
  "colour_palette",
  "layout",
  "typography",
  "login_context",
  "logo_cues",
  "quality",
]);

const ALLOWED_MISSING_FEATURES = new Set<MissingFeatureKey>([
  "brand_indicators",
  "colour_palette",
  "layout",
  "typography",
  "login_context",
  "logo_cues",
]);

const ALLOWED_VIEWPORT_BUCKETS = new Set<ViewportBucket>([
  "mobile",
  "tablet",
  "desktop",
  "wide",
]);

const ALLOWED_FRESHNESS = new Set(["INITIAL", "MUTATED_SETTLED", "RECHECK"]);
const ALLOWED_CREDENTIAL_STATES = new Set<CredentialContextState>([
  "PRESENT",
  "ABSENT",
  "UNKNOWN",
]);

const SAFE_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,64}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumberArray(value: unknown, expectedLength: number): value is number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    return false;
  }
  return value.every((item) => typeof item === "number" && Number.isFinite(item) && item >= 0);
}

function isSafeStringArray(value: unknown, maxLen: number): value is string[] {
  if (!Array.isArray(value) || value.length > maxLen) {
    return false;
  }
  return value.every((item) => typeof item === "string" && SAFE_ID_PATTERN.test(item));
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errorCode?: string;
  reason?: string;
}

/**
 * Strictly validates an untrusted FeatureDescriptor coming from a content script.
 * Rejects unknown keys, oversized payloads, invalid schemas, and unsafe strings.
 */
export function validateFeatureDescriptor(raw: unknown): ValidationResult<FeatureDescriptor> {
  if (!isPlainObject(raw)) {
    return { ok: false, errorCode: "INVALID_SCHEMA", reason: "Descriptor must be a plain object" };
  }

  let byteLength = 0;
  try {
    byteLength = new TextEncoder().encode(JSON.stringify(raw)).length;
  } catch {
    return { ok: false, errorCode: "SERIALIZATION_ERROR", reason: "Descriptor could not be encoded" };
  }
  if (byteLength > MAX_DESCRIPTOR_BYTES) {
    return { ok: false, errorCode: "PAYLOAD_TOO_LARGE", reason: "Descriptor exceeds 64 KiB budget" };
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      return { ok: false, errorCode: "UNKNOWN_FIELD", reason: `Rejected unexpected field: ${key}` };
    }
  }

  if (
    raw["schema_version"] !== PROTOCOL_SCHEMA_VERSION ||
    raw["feature_schema_version"] !== FEATURE_SCHEMA_VERSION ||
    raw["mode"] !== "LIVE_DOM"
  ) {
    return { ok: false, errorCode: "SCHEMA_VERSION_MISMATCH", reason: "Unsupported schema or mode" };
  }

  if (
    typeof raw["request_id"] !== "string" ||
    !SAFE_ID_PATTERN.test(raw["request_id"]) ||
    typeof raw["document_token"] !== "string" ||
    !SAFE_ID_PATTERN.test(raw["document_token"])
  ) {
    return { ok: false, errorCode: "INVALID_IDENTIFIERS", reason: "Invalid request or document token" };
  }

  const vp = raw["viewport"];
  if (
    !isPlainObject(vp) ||
    typeof vp["width"] !== "number" ||
    typeof vp["height"] !== "number" ||
    !Number.isFinite(vp["width"]) ||
    !Number.isFinite(vp["height"]) ||
    vp["width"] < 0 ||
    vp["height"] < 0 ||
    typeof vp["bucket"] !== "string" ||
    !ALLOWED_VIEWPORT_BUCKETS.has(vp["bucket"] as ViewportBucket)
  ) {
    return { ok: false, errorCode: "INVALID_VIEWPORT", reason: "Malformed viewport descriptor" };
  }

  const bi = raw["brand_indicators"];
  if (!isPlainObject(bi)) {
    return { ok: false, errorCode: "INVALID_BRAND_INDICATORS", reason: "Missing brand_indicators" };
  }
  const tokenMap = bi["matched_token_ids"];
  if (!isPlainObject(tokenMap) || Object.keys(tokenMap).length > 32) {
    return { ok: false, errorCode: "INVALID_BRAND_TOKENS", reason: "Invalid matched_token_ids" };
  }
  for (const [tokenId, count] of Object.entries(tokenMap)) {
    if (!SAFE_ID_PATTERN.test(tokenId) || typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 500) {
      return { ok: false, errorCode: "INVALID_BRAND_TOKENS", reason: "Invalid token count entry" };
    }
  }
  if (
    !isSafeStringArray(bi["title_token_ids"], 16) ||
    !isSafeStringArray(bi["heading_token_ids"], 16) ||
    !isSafeStringArray(bi["logo_cue_token_ids"], 16)
  ) {
    return { ok: false, errorCode: "INVALID_BRAND_TOKENS", reason: "Invalid token ID arrays" };
  }

  const cp = raw["colour_palette"];
  if (
    !isPlainObject(cp) ||
    !isFiniteNumberArray(cp["fg_hist"], 27) ||
    !isFiniteNumberArray(cp["bg_hist"], 27) ||
    !isFiniteNumberArray(cp["accent_hist"], 27)
  ) {
    return { ok: false, errorCode: "INVALID_COLOUR_PALETTE", reason: "Invalid 27-bin colour histograms" };
  }

  const lay = raw["layout"];
  if (
    !isPlainObject(lay) ||
    lay["grid_size"] !== 8 ||
    !isFiniteNumberArray(lay["occupancy_grid"], 64) ||
    !isFiniteNumberArray(lay["category_grid"], 64) ||
    !isPlainObject(lay["proportions"])
  ) {
    return { ok: false, errorCode: "INVALID_LAYOUT", reason: "Invalid layout descriptor" };
  }
  const props = lay["proportions"];
  for (const k of ["header", "logo", "form", "button", "content"]) {
    const val = props[k];
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1) {
      return { ok: false, errorCode: "INVALID_LAYOUT_PROPORTIONS", reason: `Invalid proportion: ${k}` };
    }
  }

  const typo = raw["typography"];
  if (
    !isPlainObject(typo) ||
    !isFiniteNumberArray(typo["font_size_bins"], 6) ||
    !isFiniteNumberArray(typo["weight_bins"], 3) ||
    !isFiniteNumberArray(typo["family_categories"], 4)
  ) {
    return { ok: false, errorCode: "INVALID_TYPOGRAPHY", reason: "Invalid typography bins" };
  }

  const lc = raw["login_context"];
  if (
    !isPlainObject(lc) ||
    typeof lc["password_inputs"] !== "number" ||
    typeof lc["otp_like_inputs"] !== "number" ||
    typeof lc["username_like_inputs"] !== "number" ||
    typeof lc["form_count"] !== "number" ||
    typeof lc["submit_button_count"] !== "number" ||
    typeof lc["has_login_button_cue"] !== "boolean" ||
    typeof lc["context_state"] !== "string" ||
    !ALLOWED_CREDENTIAL_STATES.has(lc["context_state"] as CredentialContextState)
  ) {
    return { ok: false, errorCode: "INVALID_LOGIN_CONTEXT", reason: "Invalid login_context" };
  }

  const logo = raw["logo_cues"];
  if (
    !isPlainObject(logo) ||
    typeof logo["visible_logo_count"] !== "number" ||
    typeof logo["has_header_logo"] !== "boolean" ||
    typeof logo["absent"] !== "boolean"
  ) {
    return { ok: false, errorCode: "INVALID_LOGO_CUES", reason: "Invalid logo_cues" };
  }

  const qual = raw["quality"];
  if (
    !isPlainObject(qual) ||
    typeof qual["coverage_ratio"] !== "number" ||
    qual["coverage_ratio"] < 0 ||
    qual["coverage_ratio"] > 1 ||
    typeof qual["sampled_elements"] !== "number" ||
    qual["sampled_elements"] < 0 ||
    qual["sampled_elements"] > MAX_SAMPLED_ELEMENTS ||
    typeof qual["skipped_frames"] !== "number" ||
    typeof qual["shadow_roots_skipped"] !== "number" ||
    typeof qual["freshness"] !== "string" ||
    !ALLOWED_FRESHNESS.has(qual["freshness"]) ||
    !Array.isArray(qual["missing_features"]) ||
    !qual["missing_features"].every((m) => ALLOWED_MISSING_FEATURES.has(m as MissingFeatureKey))
  ) {
    return { ok: false, errorCode: "INVALID_QUALITY", reason: "Invalid quality metadata" };
  }

  return { ok: true, value: raw as unknown as FeatureDescriptor };
}

export function buildErrorResult(params: {
  requestId: string;
  documentToken: string;
  errorCode: string;
  reasonCode: string;
  explanation: string;
  referenceVersion?: string | null;
  cacheStatus?: CacheStatus;
  verdict?: "ERROR" | "NOT_SCANNED" | "UNVERIFIED";
  elapsedMs?: number | null;
}): DetectionResult {
  return {
    schema_version: PROTOCOL_SCHEMA_VERSION,
    request_id: params.requestId,
    document_token: params.documentToken,
    mode: "LIVE_DOM",
    feature_schema_version: FEATURE_SCHEMA_VERSION,
    reference_version: params.referenceVersion ?? null,
    brand_id: null,
    brand_name: null,
    visual_similarity: null,
    similarity_method: "layout_hash_and_visual_features",
    similarity_components: null,
    margin: null,
    quality: null,
    domain_status: "UNKNOWN",
    credential_context: "UNKNOWN",
    verdict: params.verdict ?? "ERROR",
    reasons: [params.reasonCode],
    explanation: params.explanation,
    stages_run: [],
    early_exit: false,
    dynamic_status: "NOT_APPLICABLE",
    elapsed_ms: params.elapsedMs ?? null,
    stage_times_ms: {},
    cache_status: params.cacheStatus ?? "BYPASSED",
    error_code: params.errorCode,
  };
}
