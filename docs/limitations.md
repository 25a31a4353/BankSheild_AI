# BankShield AI — Architecture Notes, Scope Boundaries, and Limitations

## 1. Current Coverage & Authorised Reference Dependency
- **Synthetic Test Namespace Only (`synthetic_test`)**: Because no authorised public screenshots or verified domain lists for real banks (SBI, HDFC, ICICI) were supplied with this repository, all bundled live and offline references use clearly fictitious generic banks (`aurelia_trust`, `creston_savings`, `veridian_commerce`).
- **T11 Real-Bank Status**: The offline CS05 pipeline (`offline/screenshot_cli.py`) and reference indexer (`offline/build_reference_index.py`) are implemented and verified on disjoint synthetic fixtures; **real-bank CS05 verification (T11 for SBI/HDFC/ICICI) remains pending authorised public bank imagery and manual domain verification**.

## 2. Live DOM Mode vs. Offline CS05 Mode
- **Live Browsing (`LIVE_DOM`)** operates strictly on bounded DOM/computed-style descriptors (`extension/src/engine/dom_extractor.ts`) and a synthetic mathematical layout DCT pHash (`extension/src/engine/layout_hash.ts`). It never calls `chrome.tabs.captureVisibleTab`, never records user screens, and never reads input field values, passwords, OTPs, cookies, or tokens.
- **Offline CS05 CLI (`OFFLINE_SCREENSHOT`)** operates strictly on static image pixels (`offline/image_hash.py`, `offline/image_similarity.py`) against a separate offline reference index. Live DOM layout hashes and offline pixel pHashes are never cross-compared.

## 3. Browser & Visibility Constraints
- **Cross-Origin Iframes & Closed Shadow DOM**: `dom_extractor.ts` explicitly skips cross-origin frames and uninspectable shadow roots, recording `skipped_frames` and `shadow_roots_skipped` in `quality` so low-coverage pages degrade conservatively to `UNVERIFIED` rather than `LOW_RISK`.
- **Image-Only or Canvas-Rendered Login Pages**: Because the MVP deliberately excludes live screenshot capture and region-based CNN/OCR (per PRD Section 1 & Section 3), a phishing page rendered purely inside an opaque `<canvas>` or single raster image with no DOM login form structure will report low extraction coverage / `NO_KNOWN_BANK_MATCH` or `UNVERIFIED`.
- **Permission Boundaries**: Default host permissions cover controlled local test origins (`localhost`, `127.0.0.1`, `*.localhost`). External HTTP(S) origins remain `NOT_SCANNED` unless the user explicitly grants optional broad host permissions via the extension popup.

## 4. Security & Privacy Boundaries
- Advisory warnings (`extension/warning/warning.html` and `chrome.notifications`) inform the user before credential entry where possible, but **do not guarantee blocking every form submission or network request**.
- **Optional Cloud & Mobile (`FR-15` / P2)**: Cloud escalation (`cloud_enabled: false`) and Android/mobile adapters are out of scope for the MVP and make zero network calls.
- **Dynamic Analysis (`FR-08`)**: Bounded to at most one non-interactive DOM re-check per navigation job within a configurable timeout (`1500 ms` recheck / `2000 ms` total job deadline). Isolated external Playwright dynamic verification is not required or executed during ordinary browsing.

## 5. Calibration & Dataset Limitations
- Thresholds (`DEFAULT_ENGINE_CONFIG` in `extension/src/engine/schemas.ts` and `DEFAULT_OFFLINE_THRESHOLDS` in `offline/screenshot_cli.py`) are provisional engineering parameters calibrated on the synthetic calibration split (`tests/offline/splits_manifest.json`). They must be re-calibrated before evaluating real-bank datasets or larger multi-language variants.
