# BankShield AI — Setup, Installation, and Usage Guide

## 1. Prerequisites
- **OS**: Windows 10/11 (PowerShell 5.1+ or 7+)
- **Browser**: Desktop Google Chrome or Microsoft Edge (Manifest V3 support)
- **Node.js**: v22+ or v24+ with `npm`
- **Python**: 3.11+ (tested on Python 3.14.3)

## 2. Initial Setup & Dependency Installation
```powershell
npm install
python -m pip install -r offline/requirements.txt
```

## 3. Generate Inert Synthetic Fixtures & Build Reference Bundles
> **Important Data Policy:** No real bank screenshots or official bank allowlists (e.g., SBI, HDFC, ICICI) are fabricated in this repository. Default bundles use clearly fictitious generic brands (`aurelia_trust`, `creston_savings`, `veridian_commerce`) in the `synthetic_test` namespace.

```powershell
# 1. Generate extension icons, inert HTML test pages, and disjoint CS05 PNG splits
python tools/generate_synthetic_data.py

# 2. Build the offline CS05 screenshot reference index
python -m offline.build_reference_index

# 3. Extract Chrome-computed live DOM reference descriptors & build extension bundle
node tools/build_live_reference_bundle.mjs
npm run typecheck
npm run build
```

## 4. Load the MV3 Extension in Chrome (Unpacked)
1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder inside this repository.
4. Confirm **BankShield AI (CS05)** appears with no manifest errors.

## 5. Run the Controlled Localhost Demo
Start the inert localhost-only fixture server (binds strictly to `127.0.0.1`):
```powershell
npm run demo:server
```
Then open these controlled test URLs in Chrome (Chromium resolves `*.localhost` to `127.0.0.1` without editing the OS `hosts` file):
- **Verified genuine page (`LOW_RISK`, silent):**
  `http://aurelia-login.localhost:8787/aurelia/desktop`
- **Controlled mock impersonation without bank name in URL (`HIGH_RISK`, triggers extension-owned warning):**
  `http://portal-x92.localhost:8787/mock/impersonation`
- **Delayed-render SPA fixture (bounded mutation/recheck):**
  `http://delayed-auth.localhost:8787/mock/delayed`
- **Benign news article mentioning bank name without login form:**
  `http://news-portal.localhost:8787/news`
- **Unrelated non-bank page (`NO_KNOWN_BANK_MATCH`):**
  `http://unrelated-notes.localhost:8787/unrelated`
- **Restricted / unpermitted page (`NOT_SCANNED`):**
  Open `chrome://version` or an external `https://` site before granting optional broad host consent; click the BankShield AI toolbar icon to inspect `NOT_SCANNED` status or opt into/revoke optional broad HTTP(S) permissions.

## 6. Offline CS05 Screenshot Challenge CLI
```powershell
# Controlled mock screenshot with URL lacking bank name
python -m offline.screenshot_cli `
  --image tests/offline/heldout/aurelia_trust_heldout_mock.jpg `
  --url https://secure-auth-node42.example/session `
  --credential-context PRESENT

# Screenshot without URL (reports visual resemblance and UNVERIFIED authenticity)
python -m offline.screenshot_cli `
  --image tests/offline/heldout/aurelia_trust_heldout_mock.jpg
```

## 7. Run Automated Tests & Benchmarks
```powershell
npm test
node tests/integration/browser_extension.test.mjs
npm run benchmark
python -m tools.benchmark_offline
```

## 8. Uninstall
1. Open `chrome://extensions/` and click **Remove** on **BankShield AI (CS05)**.
2. Stop any running `demo_server.mjs` process (`Ctrl+C`).
3. Optionally delete `node_modules/`, `extension/dist/`, and generated files in `evidence/`.
