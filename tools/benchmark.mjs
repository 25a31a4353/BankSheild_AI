import esbuild from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const builtEngine = await esbuild.build({
  stdin: {
    contents: `
      export { analyzeLiveDescriptor } from "./extension/src/engine/pipeline";
      export { ReferenceCache } from "./extension/src/engine/reference_cache";
      export { computeSyntheticLayoutPHash } from "./extension/src/engine/layout_hash";
    `,
    resolveDir: rootDir,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "node",
});

const tempModPath = path.join(os.tmpdir(), `bankshield_bench_${Date.now()}.mjs`);
fs.writeFileSync(tempModPath, builtEngine.outputFiles[0].text, "utf-8");
const { analyzeLiveDescriptor, ReferenceCache } = await import(
  `file://${tempModPath.replace(/\\/g, "/")}`
);

const manifestPath = path.join(rootDir, "extension", "reference_data", "reference_manifest.json");
const recordsPath = path.join(rootDir, "extension", "reference_data", "live_descriptors.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
const records = JSON.parse(fs.readFileSync(recordsPath, "utf-8"));

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makePerturbedVariant(ref, id, opts = {}) {
  const d = clone(ref.live_descriptor);
  d.request_id = id;
  d.document_token = `doc_${id}`;
  if (opts.noLoginInitially) {
    d.login_context.context_state = "ABSENT";
    d.login_context.password_inputs = 0;
    d.login_context.otp_like_inputs = 0;
  }
  if (opts.lowCoverageInitially) {
    d.quality.coverage_ratio = 0.2;
    d.quality.sampled_elements = 2;
  }
  if (opts.colourJitter) {
    d.colour_palette.fg_hist = d.colour_palette.fg_hist.map((v, idx) =>
      idx % 2 === 0 ? Number((v * 0.92).toFixed(6)) : Number((v * 1.05).toFixed(6))
    );
  }
  return d;
}

function makeUnrelated(id) {
  const d = clone(records[0].live_descriptor);
  d.request_id = id;
  d.document_token = `doc_${id}`;
  d.brand_indicators = {
    matched_token_ids: {},
    title_token_ids: [],
    heading_token_ids: [],
    logo_cue_token_ids: [],
  };
  d.colour_palette = {
    fg_hist: d.colour_palette.fg_hist.map((_, i) => (i === 25 ? 1 : 0)),
    bg_hist: d.colour_palette.bg_hist.map((_, i) => (i === 24 ? 1 : 0)),
    accent_hist: d.colour_palette.accent_hist.map((_, i) => (i === 5 ? 1 : 0)),
  };
  d.layout.occupancy_grid = d.layout.occupancy_grid.map((_, i) => (i % 7 === 0 ? 0.5 : 0));
  d.layout.category_grid = d.layout.category_grid.map((_, i) => (i % 7 === 0 ? 0.2 : 0));
  d.login_context = {
    password_inputs: 0,
    otp_like_inputs: 0,
    username_like_inputs: 0,
    form_count: 0,
    submit_button_count: 0,
    has_login_button_cue: false,
    context_state: "ABSENT",
  };
  d.logo_cues = { visible_logo_count: 0, has_header_logo: false, absent: true };
  d.quality.missing_features = ["brand_indicators", "logo_cues"];
  return d;
}

// Reproducible labelled workload (14 cases covering genuine, mock no-bank-URL, delayed SPA, benign news, unrelated).
const WORKLOAD = [];
for (const brandId of ["aurelia_trust", "creston_savings", "veridian_commerce"]) {
  const desktopRef = records.find((r) => r.brand_id === brandId && r.viewport_bucket === "desktop");
  const mobileRef = records.find((r) => r.brand_id === brandId && r.viewport_bucket === "mobile");
  const host = manifest.domain_policies[brandId].approved_hosts[0];

  // Genuine desktop & mobile
  WORKLOAD.push({
    id: `GEN_${brandId}_DESKTOP`,
    descriptor: makePerturbedVariant(desktopRef, `gen_d_${brandId}`, { colourJitter: true }),
    url: `https://${host}/login`,
    expectedBrand: brandId,
    expectedVerdict: "LOW_RISK",
    positivePhish: false,
    recheckDescriptor: makePerturbedVariant(desktopRef, `gen_d_${brandId}_re`, { colourJitter: true }),
  });
  WORKLOAD.push({
    id: `GEN_${brandId}_MOBILE`,
    descriptor: makePerturbedVariant(mobileRef, `gen_m_${brandId}`, { colourJitter: true }),
    url: `https://${host}/m/login`,
    expectedBrand: brandId,
    expectedVerdict: "LOW_RISK",
    positivePhish: false,
    recheckDescriptor: makePerturbedVariant(mobileRef, `gen_m_${brandId}_re`, { colourJitter: true }),
  });

  // Mock impersonation with URL lacking bank name
  WORKLOAD.push({
    id: `MOCK_${brandId}_NO_BANK_URL`,
    descriptor: makePerturbedVariant(desktopRef, `mock_${brandId}`, { colourJitter: true }),
    url: `https://portal-node-${brandId.slice(0, 2)}.example/session`,
    expectedBrand: brandId,
    expectedVerdict: "HIGH_RISK",
    positivePhish: true,
    recheckDescriptor: makePerturbedVariant(desktopRef, `mock_${brandId}_re`, { colourJitter: true }),
  });
}

// Delayed-render SPA mock impersonation (starts without login form, renders form on bounded recheck)
const crestonRef = records.find((r) => r.brand_id === "creston_savings" && r.viewport_bucket === "desktop");
WORKLOAD.push({
  id: "DELAYED_SPA_CRESTON_MOCK",
  descriptor: makePerturbedVariant(crestonRef, "delayed_1", { noLoginInitially: true }),
  url: "https://auth-gateway-99.example/start",
  expectedBrand: "creston_savings",
  expectedVerdict: "HIGH_RISK",
  positivePhish: true,
  recheckDelayMs: 12,
  recheckDescriptor: makePerturbedVariant(crestonRef, "delayed_1_re"),
});

const aureliaRef = records.find((r) => r.brand_id === "aurelia_trust" && r.viewport_bucket === "desktop");
WORKLOAD.push({
  id: "BENIGN_NEWS_NO_LOGIN",
  descriptor: makePerturbedVariant(aureliaRef, "news_1", { noLoginInitially: true }),
  url: "https://tech-chronicle.example/ux-review",
  expectedBrand: "aurelia_trust",
  expectedVerdict: "UNVERIFIED",
  positivePhish: false,
  recheckDelayMs: 10,
  recheckDescriptor: makePerturbedVariant(aureliaRef, "news_1_re", { noLoginInitially: true }),
});

for (let i = 1; i <= 3; i++) {
  WORKLOAD.push({
    id: `UNRELATED_${i}`,
    descriptor: makeUnrelated(`unrel_${i}`),
    url: `https://notes-${i}.example/article`,
    expectedBrand: null,
    expectedVerdict: "NO_KNOWN_BANK_MATCH",
    positivePhish: false,
    recheckDelayMs: 10,
    recheckDescriptor: makeUnrelated(`unrel_${i}_re`),
  });
}

function percentile(sortedArr, p) {
  if (sortedArr.length === 0) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.floor((p / 100) * sortedArr.length));
  return Number(sortedArr[idx].toFixed(3));
}

async function runModeBenchmark(executionMode, repetitions = 20) {
  const cache = new ReferenceCache();
  const coldLatencies = [];
  const warmLatencies = [];
  const stageBucket = {};

  let tp = 0, fp = 0, tn = 0, fn = 0;
  let unverifiedCount = 0;
  let correctVerdicts = 0;
  let brandCorrect = 0;
  let brandTotal = 0;
  let cacheHits = 0;
  let earlyExits = 0;
  let dynamicRan = 0;
  let totalRuns = 0;

  const cpuBefore = process.cpuUsage();
  const wallStart = performance.now();

  for (let rep = 0; rep < repetitions; rep++) {
    for (const item of WORKLOAD) {
      totalRuns += 1;
      const recheckCb = async (reqId, docTok) => {
        if (item.recheckDelayMs) {
          await new Promise((r) => setTimeout(r, item.recheckDelayMs));
        }
        const updated = clone(item.recheckDescriptor);
        updated.request_id = reqId;
        updated.document_token = docTok;
        updated.quality.freshness = "RECHECK";
        return updated;
      };

      const res = await analyzeLiveDescriptor({
        descriptor: item.descriptor,
        url: item.url,
        manifest,
        records,
        cache,
        executionMode,
        recheckCallback: recheckCb,
      });

      if (rep === 0) coldLatencies.push(res.elapsed_ms ?? 0);
      else warmLatencies.push(res.elapsed_ms ?? 0);

      for (const [st, ms] of Object.entries(res.stage_times_ms)) {
        if (!stageBucket[st]) stageBucket[st] = [];
        stageBucket[st].push(ms);
      }

      if (res.cache_status === "HIT") cacheHits += 1;
      if (res.early_exit) earlyExits += 1;
      if (res.dynamic_status === "RAN") dynamicRan += 1;

      if (rep === 0) {
        if (res.verdict === item.expectedVerdict) correctVerdicts += 1;
        if (res.verdict === "UNVERIFIED") unverifiedCount += 1;
        if (item.expectedBrand !== null) {
          brandTotal += 1;
          if (res.brand_id === item.expectedBrand) brandCorrect += 1;
        }
        const predictedPositive = res.verdict === "HIGH_RISK";
        if (item.positivePhish && predictedPositive) tp += 1;
        else if (item.positivePhish && !predictedPositive) fn += 1;
        else if (!item.positivePhish && predictedPositive) fp += 1;
        else tn += 1;
      }
    }
  }

  const wallElapsedMs = Number((performance.now() - wallStart).toFixed(2));
  const cpuDelta = process.cpuUsage(cpuBefore);
  const cpuTotalMs = Number(((cpuDelta.user + cpuDelta.system) / 1000).toFixed(2));

  coldLatencies.sort((a, b) => a - b);
  warmLatencies.sort((a, b) => a - b);
  const allLatencies = [...coldLatencies, ...warmLatencies].sort((a, b) => a - b);

  const stageStats = {};
  for (const [st, arr] of Object.entries(stageBucket)) {
    const s = [...arr].sort((a, b) => a - b);
    stageStats[st] = { median_ms: percentile(s, 50), p95_ms: percentile(s, 95) };
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : 0;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : 0;
  const f1 = precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4)) : 0;
  const fpr = fp + tn > 0 ? Number((fp / (fp + tn)).toFixed(4)) : 0;
  const fnr = fn + tp > 0 ? Number((fn / (fn + tp)).toFixed(4)) : 0;

  return {
    execution_mode: executionMode,
    workload_size: WORKLOAD.length,
    repetitions,
    total_executions: totalRuns,
    confusion_matrix: { tp, fp, tn, fn },
    verdict_accuracy: Number((correctVerdicts / WORKLOAD.length).toFixed(4)),
    brand_identification_accuracy: Number((brandCorrect / Math.max(1, brandTotal)).toFixed(4)),
    precision,
    recall,
    f1_score: f1,
    false_positive_rate: fpr,
    false_negative_rate: fnr,
    unverified_rate: Number((unverifiedCount / WORKLOAD.length).toFixed(4)),
    coverage_confident_rate: Number(((WORKLOAD.length - unverifiedCount) / WORKLOAD.length).toFixed(4)),
    cache_hit_rate: Number((cacheHits / totalRuns).toFixed(4)),
    early_exit_rate: Number((earlyExits / totalRuns).toFixed(4)),
    dynamic_recheck_rate: Number((dynamicRan / totalRuns).toFixed(4)),
    dynamic_rechecks_count: dynamicRan,
    latency_ms: {
      cold_median_ms: percentile(coldLatencies, 50),
      warm_median_ms: percentile(warmLatencies, 50),
      warm_p95_ms: percentile(warmLatencies, 95),
      overall_median_ms: percentile(allLatencies, 50),
      overall_p95_ms: percentile(allLatencies, 95),
    },
    stage_latency_ms: stageStats,
    wall_time_ms: wallElapsedMs,
    cpu_time_ms: cpuTotalMs,
  };
}

const modes = [
  "FULL_NO_CACHE_NO_EARLY_EXIT",
  "CACHED_LIGHTWEIGHT_STATIC",
  "ADAPTIVE_HYBRID",
  "ALWAYS_RECHECK",
];

const results = {};
for (const m of modes) {
  results[m] = await runModeBenchmark(m, 60);
}

const adaptive = results["ADAPTIVE_HYBRID"];
const alwaysRecheck = results["ALWAYS_RECHECK"];
const fullBaseline = results["FULL_NO_CACHE_NO_EARLY_EXIT"];

const refSizeBytes =
  fs.statSync(manifestPath).size + fs.statSync(recordsPath).size;

const report = {
  generated_at: new Date().toISOString(),
  environment: {
    node_version: process.version,
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    cpu_model: os.cpus()[0]?.model ?? "unknown",
    peak_rss_mb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
    reference_bundle_bytes: refSizeBytes,
  },
  note: "Measured execution across synthetic inert live-DOM descriptors extracted from Chromium. Real bank domains/screenshots remain pending authorised references.",
  modes: results,
  comparisons: {
    dynamic_rechecks_avoided_vs_always_recheck:
      alwaysRecheck.dynamic_rechecks_count - adaptive.dynamic_rechecks_count,
    wall_time_reduction_vs_always_recheck: Number(
      (1 - adaptive.wall_time_ms / Math.max(0.001, alwaysRecheck.wall_time_ms)).toFixed(4)
    ),
    cpu_time_reduction_vs_full_no_cache: Number(
      (1 - adaptive.cpu_time_ms / Math.max(0.001, fullBaseline.cpu_time_ms)).toFixed(4)
    ),
  },
};

fs.mkdirSync(path.join(rootDir, "evidence"), { recursive: true });
fs.writeFileSync(
  path.join(rootDir, "evidence", "live_benchmark_report.json"),
  JSON.stringify(report, null, 2)
);

console.log(JSON.stringify(report, null, 2));
fs.rmSync(tempModPath, { force: true });
