# CS05 Offline Screenshot Evidence Table (Synthetic Controlled Fixtures)

> Note: Generated from real execution of `offline.screenshot_cli` on disjoint synthetic fixtures (`tests/offline/splits_manifest.json`). Real bank imagery (SBI/HDFC/ICICI) remains pending authorised references.

| Test ID | Expected Brand / Verdict | Detected Brand / Score | Domain / Cred | Actual Verdict | Elapsed (ms) | Pass |
|---|---|---|---|---|---:|---|
| H_aurelia_trust_GENUINE | aurelia_trust / LOW_RISK | aurelia_trust / 0.9476 (offline_phash_ssim_visual) | MATCH / PRESENT | LOW_RISK | 209.874 | PASS |
| H_aurelia_trust_MOCK_NO_BANK_URL | aurelia_trust / HIGH_RISK | aurelia_trust / 0.9378 (offline_phash_ssim_visual) | MISMATCH / PRESENT | HIGH_RISK | 168.669 | PASS |
| H_aurelia_trust_NO_URL | aurelia_trust / UNVERIFIED | aurelia_trust / 0.9378 (offline_phash_ssim_visual) | UNKNOWN / UNKNOWN | UNVERIFIED | 164.322 | PASS |
| H_creston_savings_GENUINE | creston_savings / LOW_RISK | creston_savings / 0.9485 (offline_phash_ssim_visual) | MATCH / PRESENT | LOW_RISK | 238.792 | PASS |
| H_creston_savings_MOCK_NO_BANK_URL | creston_savings / HIGH_RISK | creston_savings / 0.9292 (offline_phash_ssim_visual) | MISMATCH / PRESENT | HIGH_RISK | 211.512 | PASS |
| H_creston_savings_NO_URL | creston_savings / UNVERIFIED | creston_savings / 0.9292 (offline_phash_ssim_visual) | UNKNOWN / UNKNOWN | UNVERIFIED | 268.978 | PASS |
| H_veridian_commerce_GENUINE | veridian_commerce / LOW_RISK | veridian_commerce / 0.9556 (offline_phash_ssim_visual) | MATCH / PRESENT | LOW_RISK | 244.395 | PASS |
| H_veridian_commerce_MOCK_NO_BANK_URL | veridian_commerce / HIGH_RISK | veridian_commerce / 0.9295 (offline_phash_ssim_visual) | MISMATCH / PRESENT | HIGH_RISK | 231.695 | PASS |
| H_veridian_commerce_NO_URL | veridian_commerce / UNVERIFIED | veridian_commerce / 0.9295 (offline_phash_ssim_visual) | UNKNOWN / UNKNOWN | UNVERIFIED | 185.991 | PASS |
| H_UNRELATED_1 | None / NO_KNOWN_BANK_MATCH | None / 0.6046 (offline_phash_ssim_visual) | UNKNOWN / ABSENT | NO_KNOWN_BANK_MATCH | 236.897 | PASS |
| H_UNRELATED_2 | None / NO_KNOWN_BANK_MATCH | None / 0.6046 (offline_phash_ssim_visual) | UNKNOWN / ABSENT | NO_KNOWN_BANK_MATCH | 222.186 | PASS |
