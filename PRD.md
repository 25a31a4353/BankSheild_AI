# BankShield AI — Product Requirements Summary (Version 1.0 Baseline)

- **Project**: ZEITGEIST'26 Cybersecurity Innovation; Team SYNAP TECH; PS ID: CS05
- **Product**: Adaptive Hybrid Visual Impersonation Detection of Bank Login Pages
- **Baseline**: Version 1.0 (23 December 2026)

## Architecture Summary (Source of Truth)

1. **Self-contained Chromium Manifest V3 Extension (`LIVE_DOM` mode)**
   - Content script (`extension/src/content.ts`) extracts bounded, privacy-minimised visual/DOM/style descriptors directly from the accessible DOM (no `captureVisibleTab`, no screen recording, no region-based CNN, no field values, passwords, OTPs, cookies, tokens, `innerHTML`, or full page text).
   - Service worker (`extension/src/service_worker.ts`) validates sender, origin, tab/document identity, schema, payload size, and rate limits; caches versioned reference bundles; runs the adaptive hybrid detection engine; owns warnings and badge/status indicators; and records sanitised developer metrics.
   - Stages:
     - Stage 0: Event trigger & permission/eligibility gate (`NOT_SCANNED` if denied/restricted).
     - Stage 1: Bounded DOM & computed-style feature extraction (max sampled elements, coarse layout grid, colour palette, typography, brand token IDs, logo cues, credential-context structure, quality indicators).
     - Stage 2: Synthetic layout DCT pHash & cached reference shortlist (Hamming distance).
     - Stage 3: Weighted visual feature similarity & bank-level top-1 / top-2 aggregation (with missing-feature weight redistribution).
     - Stage 4: Browser-trusted canonical hostname verification (exact host or explicit dot-boundary subdomain policy; IDNA/punycode & trailing-dot normalisation; never substring/path/query matching).
     - Stage 5: Evidence-quality + confidence + margin gate -> early exit where justified.
     - Stage 6: Bounded dynamic DOM re-analysis (at most one recheck per job; meaningful mutation/render wait; configurable timeout; zero form interaction/navigation/credential input).
     - Stage 7: Conservative verdict state machine (`LOW_RISK`, `HIGH_RISK`, `UNVERIFIED`, `NO_KNOWN_BANK_MATCH`, `NOT_SCANNED`, `ERROR`) + stable reason codes + extension-owned advisory warning.

2. **Offline CS05 Screenshot Evaluation Tool (`OFFLINE_SCREENSHOT` mode)**
   - Separate developer-only Python CLI (`offline/screenshot_cli.py`) using whole-image perceptual hashing (`offline/image_hash.py`), whole-image SSIM & visual feature similarity (`offline/image_similarity.py`), and a separate offline reference index (`offline/build_reference_index.py`).
   - Infers brand from image pixels independently of URL text, then verifies any supplied URL independently, returning the common `DetectionResult` schema.
   - Never mixed with live DOM-derived layout hashes.

3. **Data & Fixture Policy**
   - Real bank screenshots/domains (SBI, HDFC, ICICI) require authorised public references and manual domain verification.
   - Until authorised real-bank imagery is provided, all bundled references and fixtures use clearly fictitious generic bank brands in a separate `synthetic_test` namespace with inert localhost/test hostnames and non-functional login forms (`action="#"`, no credential collection or submission).
   - Optional cloud escalation (`FR-15`) and Android adapter are P2 future interfaces only (disabled by default; zero remote calls in MVP).
