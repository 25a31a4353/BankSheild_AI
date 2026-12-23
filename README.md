# BankShield AI (CS05)

**Project:** ZEITGEIST'26 Cybersecurity Innovation — Team SYNAP TECH (PS ID: CS05)  
**Architecture:** Self-contained Chromium Manifest V3 Extension (`LIVE_DOM`) + Separate Developer Offline CS05 Screenshot Toolkit (`OFFLINE_SCREENSHOT`)

BankShield AI is a local-first, event-driven browser security prototype that detects visual impersonations of banking login pages independently of bank names in URLs.

- **Live Browser Mode (`LIVE_DOM`):** Runs inside a self-contained Chromium MV3 extension (`extension/`). The content script (`extension/src/content.ts`) extracts bounded, privacy-minimised DOM/computed-style descriptors (no `captureVisibleTab`, no screen recording, no region-based CNN, and no input values, passwords, OTPs, cookies, or raw HTML). The service worker (`extension/src/service_worker.ts`) validates messages, computes a synthetic DOM layout DCT perceptual hash, compares weighted visual features against a cached versioned reference bundle, verifies the browser-trusted hostname, applies a confidence-driven gate with at most one bounded DOM recheck, and raises an extension-owned warning on `HIGH_RISK`.
- **Offline CS05 Mode (`OFFLINE_SCREENSHOT`):** Separate Python CLI (`offline/screenshot_cli.py`) using whole-image DCT pHash, Wang et al. SSIM, colour histogram intersection, and spatial signatures against a separate offline reference index (`offline/build_reference_index.py`).

> **Reference Data Policy:** Authorised public screenshots and verified host allowlists for real banks (SBI, HDFC, ICICI) were not supplied in this workspace. In strict compliance with PRD Section 9, Section 11, and Section 13, all bundled references and fixtures use clearly fictitious generic banks (`aurelia_trust`, `creston_savings`, `veridian_commerce`) in the `synthetic_test` namespace. Real-bank CS05 verification (`T11`) remains **PENDING** authorised bank imagery.

---

## Repository Structure

```text
├── README.md
├── PRD.md
├── package.json / package-lock.json
├── tsconfig.json
├── .gitignore
├── extension/
│   ├── manifest.json
│   ├── icons/ (icon16.png, icon48.png, icon128.png)
│   ├── reference_data/ (reference_manifest.json, live_descriptors.json)
│   ├── src/
│   │   ├── content.ts
│   │   ├── service_worker.ts
│   │   ├── metrics.ts
│   │   ├── engine/ (schemas.ts, dom_extractor.ts, layout_hash.ts, feature_vector.ts,
│   │   │            reference_cache.ts, brand_matcher.ts, domain_verifier.ts,
│   │   │            adaptive_gate.ts, dynamic_recheck.ts, risk_classifier.ts, pipeline.ts)
│   │   └── warning/ (warning.html, warning.ts, popup.html, popup.ts)
│   ├── warning/ (built HTML targets)
│   └── dist/ (esbuild compiled MV3 bundles)
├── offline/
│   ├── requirements.txt
│   ├── image_hash.py
│   ├── image_similarity.py
│   ├── build_reference_index.py
│   └── screenshot_cli.py
├── tests/
│   ├── unit/ (engine.test.ts, test_offline_cs05.py)
│   ├── integration/ (browser_extension.test.mjs)
│   ├── fixtures/ (inert HTML pages)
│   └── offline/ (disjoint refs, calibration, and heldout PNG/JPG fixtures)
├── tools/
│   ├── generate_synthetic_data.py
│   ├── build_live_reference_bundle.mjs
│   ├── build_extension.mjs
│   ├── run_ts_tests.mjs
│   ├── demo_server.mjs
│   ├── benchmark.mjs
│   └── benchmark_offline.py
├── evidence/
│   ├── live_benchmark_report.json
│   ├── offline_cs05_report.json
│   ├── browser_integration_results.json
│   ├── cs05_evidence_table.md
│   └── acceptance_matrix_results.md
└── docs/
    ├── setup.md
    └── limitations.md
```

---

## Setup, Build, and Test Commands

```powershell
# Install JS dev dependencies and Python offline packages
npm install
python -m pip install -r offline/requirements.txt

# Generate synthetic fixtures, offline index, and Chrome-extracted live descriptors
python tools/generate_synthetic_data.py
python -m offline.build_reference_index
node tools/build_live_reference_bundle.mjs

# Typecheck, build MV3 extension, and run unit tests (TypeScript + Python pytest)
npm test

# Run real Chromium MV3 browser integration tests (uses Microsoft Edge / Chromium)
node tests/integration/browser_extension.test.mjs

# Run empirical benchmarks
npm run benchmark
python -m tools.benchmark_offline
```

See [docs/setup.md](docs/setup.md) for manual **Load unpacked** instructions in Chrome/Edge, localhost demo routes, troubleshooting, and uninstall steps, and [docs/limitations.md](docs/limitations.md) for scope and calibration limits.

---

## Measured Verification Summary

- **TypeScript Unit Tests (`npm run test:ts`):** 8/8 passed.
- **Python Offline CS05 Tests (`npm run test:py`):** 5/5 passed.
- **Chromium MV3 Integration Tests (`node tests/integration/browser_extension.test.mjs`):** 7/7 automated browser checks passed in `msedge.exe` (`T08` `NOT_SCANNED`, `T01`/`T02` `LOW_RISK`, `T03` `HIGH_RISK` + extension `warning.html` popup on URL lacking bank name, `T05` benign news non-`HIGH_RISK`, `T06` delayed SPA `HIGH_RISK`, `T09` zero sentinel leakage, `T07` clean state replacement on navigation).
- **Live-DOM Ablation Benchmark (`tools/benchmark.mjs`, 840 executions/mode, Intel Core Ultra 5 125H, Node v24.14.1):**
  - `ADAPTIVE_HYBRID`: `verdict_accuracy = 1.0`, `precision = 1.0`, `recall = 1.0`, `f1_score = 1.0`, `overall_median_ms = 0.284 ms` (p95 `25.459 ms`), `early_exit_rate = 85.71%`, `cache_hit_rate = 99.88%`, `720` dynamic rechecks avoided vs `ALWAYS_RECHECK` (`53.9%` wall-time reduction; `45.87%` CPU time reduction vs uncached full scan), peak RSS `63.44 MB`.
  - `FULL_NO_CACHE_NO_EARLY_EXIT` & `CACHED_LIGHTWEIGHT_STATIC`: `recall = 0.75` (`1` false negative on delayed SPA).
- **Offline CS05 Benchmark (`tools/benchmark_offline.py`, 11 held-out synthetic images):**
  - `heldout_shortlist_phash_ssim`: `brand_identification_accuracy = 1.0`, `verdict_accuracy = 1.0`, `median_ms = 222.186 ms`, `p95_ms = 268.978 ms` (vs `304.043 ms` median for unshortlisted full baseline).
  - `heldout_shortlist_no_ssim`: `median_ms = 24.465 ms`, `verdict_accuracy = 0.8182` (`unverified_rate = 0.4545`), illustrating the accuracy trade-off without SSIM.

---

## Implementation Status Checklist (PRD Section 6 & 11)

### Functional Requirements (`FR-01` – `FR-15`)
| ID | Description | Status | Evidence |
|---|---|---|---|
| FR-01 | Install/load MV3 extension & recognise consent state (`NOT_SCANNED`) | **COMPLETED** | `extension/manifest.json`, `browser_extension.test.mjs` (`T08`) |
| FR-02 | Direct whole-page DOM/style descriptors (no `captureVisibleTab`) | **COMPLETED** | `extension/src/engine/dom_extractor.ts`, `manifest.json` |
| FR-03 | Synthetic layout DCT pHash & cached versioned references | **COMPLETED** | `layout_hash.ts`, `reference_cache.ts`, `engine.test.ts` |
| FR-04 | Brand identification independent of URL keywords | **COMPLETED** | `brand_matcher.ts`, `browser_extension.test.mjs` (`T03`) |
| FR-05 | Robust canonical hostname & dot-boundary domain verification | **COMPLETED** | `domain_verifier.ts`, `engine.test.ts` (`T04`) |
| FR-06 | Conservative verdict state machine & explanations | **COMPLETED** | `risk_classifier.ts`, `engine.test.ts` |
| FR-07 | Confidence-gated adaptive early exit | **COMPLETED** | `adaptive_gate.ts`, `live_benchmark_report.json` |
| FR-08 | Bounded single selective dynamic DOM re-analysis | **COMPLETED** | `dynamic_recheck.ts`, `engine.test.ts` (`T06`), `browser_extension.test.mjs` |
| FR-09 | Extension-owned warning surface & coverage badge | **COMPLETED** | `extension/src/warning/`, `service_worker.ts`, `browser_extension.test.mjs` |
| FR-10 | Mutation debounce, navigation cancellation, worker recovery | **COMPLETED** | `content.ts`, `service_worker.ts`, `browser_extension.test.mjs` (`T07`) |
| FR-11 | Separate offline CS05 screenshot challenge CLI | **COMPLETED (Synthetic)** / **PENDING (Real-Bank Imagery)** | `offline/screenshot_cli.py`, `cs05_evidence_table.md` |
| FR-12 | Versioned reference ingestion & checksum validation | **COMPLETED** | `build_live_reference_bundle.mjs`, `build_reference_index.py`, `engine.test.ts` (`T10`) |
| FR-13 | Reproducible benchmarks & developer evidence | **COMPLETED** | `tools/benchmark.mjs`, `tools/benchmark_offline.py`, `evidence/` |
| FR-14 | Strict privacy/schema/size/sentinel enforcement | **COMPLETED** | `schemas.ts`, `metrics.ts`, `engine.test.ts` (`T09`), `browser_extension.test.mjs` |
| FR-15 | Optional cloud/mobile expansion boundary (P2) | **DEFERRED / DISABLED IN MVP** | `cloud_enabled: false` in `schemas.ts`; zero remote calls |

See [evidence/acceptance_matrix_results.md](evidence/acceptance_matrix_results.md) for the full `T01`–`T14` test mapping.
