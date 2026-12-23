# Acceptance Test Matrix Results (`T01` – `T14`)

All results below reflect actual tests executed on `2026-12-23` against the built extension, TypeScript unit suite, Python offline CS05 suite, and benchmarks.

| Test ID | PRD Req | Verification Method | Observed Result | Status |
|---|---|---|---|---|
| T01 | FR-01, FR-02 | `tests/integration/browser_extension.test.mjs` (`T01_T02_GENUINE_AURELIA` in `msedge.exe`) | Navigation to `aurelia-login.localhost` triggered automatic scan with zero upload or screenshot API calls | **COMPLETED (PASS)** |
| T02 | FR-03..06 | `engine.test.ts` + `browser_extension.test.mjs` | `aurelia_trust` matched (`sim = 0.8568`), `domain_status = MATCH`, `verdict = LOW_RISK`, `early_exit = true` | **COMPLETED (PASS)** |
| T03 | FR-04..06, FR-09 | `engine.test.ts` + `browser_extension.test.mjs` (`T03_MOCK_IMPERSONATION_NO_BANK_URL`) | `portal-x92.localhost/mock/impersonation` (no bank name in URL) matched `aurelia_trust` (`sim = 0.8303`), `MISMATCH`, `HIGH_RISK`, opened extension `warning.html` | **COMPLETED (PASS)** |
| T04 | FR-05 | `tests/unit/engine.test.ts` (`T04 / FR-05`) & `test_offline_cs05.py` | Exact hosts, dot-boundary subdomains, trailing dots, and uppercase/IDNA passed; path keywords, suffix tricks, absent, and non-HTTP(S) schemes rejected | **COMPLETED (PASS)** |
| T05 | FR-06 | `engine.test.ts` (`T05`, `T05b`) + `browser_extension.test.mjs` (`T05_BENIGN_NEWS_MENTION`) | Unrelated page -> `NO_KNOWN_BANK_MATCH`; benign news mention without login form -> `UNVERIFIED` (not `HIGH_RISK`) | **COMPLETED (PASS)** |
| T06 | FR-07, FR-08 | `engine.test.ts` (`T06`) + `browser_extension.test.mjs` (`T06_DELAYED_SPA_MUTATION_RECHECK`) | Strong cases exited early; ambiguous case triggered 1 bounded recheck (`RAN`); slow recheck timed out safely to `UNVERIFIED` | **COMPLETED (PASS)** |
| T07 | FR-10 | `browser_extension.test.mjs` (`T07_NAVIGATION_STATE_REPLACEMENT`) | Navigating from `HIGH_RISK` mock to unrelated page cleanly replaced tab state with `NO_KNOWN_BANK_MATCH` | **COMPLETED (PASS)** |
| T08 | FR-01, FR-06, FR-09 | `browser_extension.test.mjs` (`T08_NOT_SCANNED_ABOUT_BLANK`) + `engine.test.ts` (`contradict_1`) | Restricted `edge://version` marked `NOT_SCANNED`; contradictory layout on verified host marked `UNVERIFIED` | **COMPLETED (PASS)** |
| T09 | FR-14 | `engine.test.ts` (`T09`) + `browser_extension.test.mjs` (`T09_SENTINEL_PRIVACY_VERIFICATION`) | Unknown keys/oversized payloads rejected; `SENTINEL_USER_991`, `SENTINEL_PASS_882`, `SENTINEL_OTP_773` absent from session state | **COMPLETED (PASS)** |
| T10 | FR-12 | `engine.test.ts` (`T10`) & `test_offline_cs05.py` | Cache HIT/MISS verified; tampered `bundle_checksum` rejected with `ERROR` | **COMPLETED (PASS)** |
| T11 | FR-11, CS05 | `test_offline_cs05.py` + `tools/benchmark_offline.py` | **3/3** synthetic held-out mock screenshots with URL lacking bank name detected (`HIGH_RISK`); **Real-bank SBI/HDFC/ICICI imagery remains PENDING authorised references** | **PARTIAL (Synthetic PASS / Real-Bank PENDING)** |
| T12 | FR-11 | `test_offline_cs05.py` + `cs05_evidence_table.md` | Screenshot without URL -> `domain_status = UNKNOWN`, `verdict = UNVERIFIED`; unrelated -> `NO_KNOWN_BANK_MATCH`; corrupt/tiny -> `ERROR` | **COMPLETED (PASS)** |
| T13 | FR-13 | `tools/benchmark.mjs` + `tools/benchmark_offline.py` | Actual confusion matrices, latency (median/p95), CPU/RSS, and ablation savings saved in `evidence/` | **COMPLETED (PASS)** |
| T14 | FR-15 | `schemas.ts` (`cloud_enabled: false`) | Local detection runs offline with bundled references; cloud disabled with zero remote calls | **COMPLETED (PASS)** |
