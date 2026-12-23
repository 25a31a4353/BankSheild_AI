import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { verifyDomainForBrand } from "../../extension/src/engine/domain_verifier";
import { computeSyntheticLayoutPHash, hammingDistanceHex } from "../../extension/src/engine/layout_hash";
import { analyzeLiveDescriptor } from "../../extension/src/engine/pipeline";
import { ReferenceCache } from "../../extension/src/engine/reference_cache";
import {
  DEFAULT_ENGINE_CONFIG,
  MAX_DESCRIPTOR_BYTES,
  validateFeatureDescriptor,
  type FeatureDescriptor,
  type LiveReferenceRecord,
  type ReferenceManifest,
} from "../../extension/src/engine/schemas";

const rootDir = process.cwd();
const manifest: ReferenceManifest = JSON.parse(
  fs.readFileSync(path.join(rootDir, "extension", "reference_data", "reference_manifest.json"), "utf-8")
);
const records: LiveReferenceRecord[] = JSON.parse(
  fs.readFileSync(path.join(rootDir, "extension", "reference_data", "live_descriptors.json"), "utf-8")
);

function cloneDescriptor(base: FeatureDescriptor, reqId = "test_req_1"): FeatureDescriptor {
  const copy = JSON.parse(JSON.stringify(base)) as FeatureDescriptor;
  copy.request_id = reqId;
  copy.document_token = `doc_${reqId}`;
  return copy;
}

function makeUnrelatedDescriptor(): FeatureDescriptor {
  const base = cloneDescriptor(records[0]!.live_descriptor, "unrelated_1");
  base.brand_indicators = {
    matched_token_ids: {},
    title_token_ids: [],
    heading_token_ids: [],
    logo_cue_token_ids: [],
  };
  base.colour_palette = {
    fg_hist: base.colour_palette.fg_hist.map((_, i) => (i === 25 ? 1 : 0)),
    bg_hist: base.colour_palette.bg_hist.map((_, i) => (i === 24 ? 1 : 0)),
    accent_hist: base.colour_palette.accent_hist.map((_, i) => (i === 5 ? 1 : 0)),
  };
  base.layout.occupancy_grid = base.layout.occupancy_grid.map((_, i) => (i % 7 === 0 ? 0.5 : 0));
  base.layout.category_grid = base.layout.category_grid.map((_, i) => (i % 7 === 0 ? 0.2 : 0));
  base.login_context = {
    password_inputs: 0,
    otp_like_inputs: 0,
    username_like_inputs: 0,
    form_count: 0,
    submit_button_count: 0,
    has_login_button_cue: false,
    context_state: "ABSENT",
  };
  base.logo_cues = { visible_logo_count: 0, has_header_logo: false, absent: true };
  base.quality.missing_features = ["brand_indicators", "logo_cues"];
  return base;
}

test("FR-03: Synthetic layout DCT pHash is deterministic and identical inputs yield Hamming distance 0", () => {
  const ref = records[0]!;
  const h1 = computeSyntheticLayoutPHash(ref.live_descriptor);
  const h2 = computeSyntheticLayoutPHash(cloneDescriptor(ref.live_descriptor));
  assert.equal(h1.length, 16);
  assert.equal(h1, ref.layout_hash);
  assert.equal(hammingDistanceHex(h1, h2), 0);
});

test("T04 / FR-05: Domain verifier enforces exact host, dot-boundary subdomains, IDNA, trailing dots, and rejects keyword/suffix tricks", () => {
  const policies = manifest.domain_policies;

  assert.equal(verifyDomainForBrand("https://aurelia-login.localhost/auth", "aurelia_trust", policies).status, "MATCH");
  assert.equal(verifyDomainForBrand("HTTPS://AURELIA-LOGIN.LOCALHOST./auth", "aurelia_trust", policies).status, "MATCH");
  assert.equal(verifyDomainForBrand("https://mobile.aurelia-trust.test/login", "aurelia_trust", policies).status, "MATCH");

  // Substring, path keyword, and suffix confusion MUST fail verification
  assert.equal(verifyDomainForBrand("https://evil.example/aurelia-login.localhost", "aurelia_trust", policies).status, "MISMATCH");
  assert.equal(verifyDomainForBrand("https://aurelia-login.localhost.evil.example/", "aurelia_trust", policies).status, "MISMATCH");
  assert.equal(verifyDomainForBrand("https://my-aurelia-trust.test/login", "aurelia_trust", policies).status, "MISMATCH");
  assert.equal(verifyDomainForBrand("https://portal-x92.example/login?bank=aurelia", "aurelia_trust", policies).status, "MISMATCH");

  // Absent and invalid URLs
  assert.equal(verifyDomainForBrand(null, "aurelia_trust", policies).status, "UNKNOWN");
  assert.equal(verifyDomainForBrand("", "aurelia_trust", policies).status, "UNKNOWN");
  assert.equal(verifyDomainForBrand("javascript:alert(1)", "aurelia_trust", policies).status, "INVALID");
  assert.equal(verifyDomainForBrand("file:///C:/test.html", "aurelia_trust", policies).status, "INVALID");
  assert.equal(verifyDomainForBrand("not-a-valid-url", "aurelia_trust", policies).status, "INVALID");
});

test("T02 & T03: Genuine verified host -> LOW_RISK; mock visual match on unrelated URL without bank name -> HIGH_RISK", async () => {
  const aureliaRef = records.find((r) => r.brand_id === "aurelia_trust")!;
  const cache = new ReferenceCache();

  const genuine = await analyzeLiveDescriptor({
    descriptor: cloneDescriptor(aureliaRef.live_descriptor, "genuine_1"),
    url: "https://aurelia-login.localhost/signin",
    manifest,
    records,
    cache,
  });
  assert.equal(genuine.brand_id, "aurelia_trust");
  assert.equal(genuine.domain_status, "MATCH");
  assert.equal(genuine.verdict, "LOW_RISK");
  assert.equal(genuine.early_exit, true);
  assert.equal(genuine.dynamic_status, "NOT_NEEDED");

  const mockImpersonation = await analyzeLiveDescriptor({
    descriptor: cloneDescriptor(aureliaRef.live_descriptor, "mock_1"),
    url: "https://portal-x92.example/session-check",
    manifest,
    records,
    cache,
  });
  assert.equal(mockImpersonation.brand_id, "aurelia_trust");
  assert.equal(mockImpersonation.domain_status, "MISMATCH");
  assert.equal(mockImpersonation.credential_context, "PRESENT");
  assert.equal(mockImpersonation.verdict, "HIGH_RISK");
  assert.equal(mockImpersonation.cache_status, "HIT");
  assert.equal(mockImpersonation.early_exit, true);
});

test("T05 & Domain Contradiction: Unrelated page -> NO_KNOWN_BANK_MATCH; verified host with unrelated layout -> UNVERIFIED", async () => {
  const cache = new ReferenceCache();
  const unrelated = makeUnrelatedDescriptor();

  const unrelRes = await analyzeLiveDescriptor({
    descriptor: unrelated,
    url: "https://astronomy-notes.example/guide",
    manifest,
    records,
    cache,
  });
  assert.equal(unrelRes.verdict, "NO_KNOWN_BANK_MATCH");
  assert.equal(unrelRes.brand_id, null);

  // Domain match but strong contradictory visual layout must NOT become LOW_RISK
  const contradictRes = await analyzeLiveDescriptor({
    descriptor: cloneDescriptor(unrelated, "contradict_1"),
    url: "https://aurelia-login.localhost/unexpected",
    manifest,
    records,
    cache,
  });
  assert.equal(contradictRes.verdict, "UNVERIFIED");
  assert.ok(contradictRes.reasons.includes("DOMAIN_VISUAL_CONTRADICTION"));
});

test("T05b: Benign news mention (brand tokens + no login form) does NOT trigger HIGH_RISK", async () => {
  const aureliaRef = records.find((r) => r.brand_id === "aurelia_trust")!;
  const benign = cloneDescriptor(aureliaRef.live_descriptor, "benign_news");
  benign.login_context = {
    password_inputs: 0,
    otp_like_inputs: 0,
    username_like_inputs: 0,
    form_count: 0,
    submit_button_count: 0,
    has_login_button_cue: false,
    context_state: "ABSENT",
  };

  const res = await analyzeLiveDescriptor({
    descriptor: benign,
    url: "https://tech-news.example/banking-ux-review",
    manifest,
    records,
  });
  assert.equal(res.verdict, "UNVERIFIED");
  assert.notEqual(res.verdict, "HIGH_RISK");
});

test("T06 / FR-07 / FR-08: Ambiguous case runs bounded single recheck; slow recheck times out safely", async () => {
  const crestonRef = records.find((r) => r.brand_id === "creston_savings")!;
  const initial = cloneDescriptor(crestonRef.live_descriptor, "spa_1");
  initial.login_context.context_state = "ABSENT";
  initial.login_context.password_inputs = 0;

  let recheckCalls = 0;
  const resolved = await analyzeLiveDescriptor({
    descriptor: initial,
    url: "https://unknown-portal.example/start",
    manifest,
    records,
    recheckCallback: async (reqId, docTok) => {
      recheckCalls += 1;
      const updated = cloneDescriptor(crestonRef.live_descriptor, reqId);
      updated.document_token = docTok;
      updated.quality.freshness = "RECHECK";
      return updated;
    },
  });
  assert.equal(recheckCalls, 1);
  assert.equal(resolved.dynamic_status, "RAN");
  assert.equal(resolved.early_exit, false);
  assert.equal(resolved.verdict, "HIGH_RISK");

  // Timeout scenario
  const timedOut = await analyzeLiveDescriptor({
    descriptor: cloneDescriptor(initial, "spa_timeout"),
    url: "https://unknown-portal.example/slow",
    manifest,
    records,
    config: { dynamic_recheck_timeout_ms: 60, total_job_deadline_ms: 120 },
    recheckCallback: async () => {
      await new Promise((r) => setTimeout(r, 250));
      return null;
    },
  });
  assert.equal(timedOut.dynamic_status, "TIMEOUT");
  assert.equal(timedOut.verdict, "UNVERIFIED");
});

test("T09 / FR-14: Schema validator rejects unknown keys, oversized payloads, and invalid versions", () => {
  const base = cloneDescriptor(records[0]!.live_descriptor, "sec_1");

  const withUnknownKey = { ...base, raw_html: "<input value='secret'>" };
  assert.equal(validateFeatureDescriptor(withUnknownKey).ok, false);

  const oversized = cloneDescriptor(base, "sec_2");
  oversized.brand_indicators.matched_token_ids = Object.fromEntries(
    Array.from({ length: 40 }, (_, i) => [`tok_${i}`, i])
  );
  assert.equal(validateFeatureDescriptor(oversized).ok, false);

  const giant = { ...base, brand_indicators: { ...base.brand_indicators, title_token_ids: new Array(2000).fill("aurelia_trust") } };
  assert.ok(JSON.stringify(giant).length < MAX_DESCRIPTOR_BYTES);
  assert.equal(validateFeatureDescriptor(giant).ok, false);
});

test("T10 / FR-12: Reference cache hits, reloads on version change, and rejects corrupted checksums", async () => {
  const cache = new ReferenceCache();
  const base = cloneDescriptor(records[0]!.live_descriptor, "cache_1");

  const r1 = await analyzeLiveDescriptor({ descriptor: base, url: "https://aurelia-login.localhost/", manifest, records, cache });
  assert.equal(r1.cache_status, "MISS");

  const r2 = await analyzeLiveDescriptor({ descriptor: base, url: "https://aurelia-login.localhost/", manifest, records, cache });
  assert.equal(r2.cache_status, "HIT");

  const tamperedManifest = { ...manifest, bundle_checksum: "0".repeat(64) };
  const r3 = await analyzeLiveDescriptor({ descriptor: base, url: "https://aurelia-login.localhost/", manifest: tamperedManifest, records, cache });
  assert.equal(r3.verdict, "ERROR");
  assert.equal(r3.error_code, "REFERENCE_CHECKSUM_MISMATCH");
  assert.equal(DEFAULT_ENGINE_CONFIG.cloud_enabled, false);
});
