/**
 * BankShield AI — Minimal extension action popup (status + consent control only).
 * Not a dashboard, upload page, or manual scanner.
 */

import type { TabScanState } from "../service_worker";

const BROAD_ORIGINS = ["http://*/*", "https://*/*"];

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

async function refreshConsentUi(): Promise<void> {
  const btn = document.getElementById("toggle-broad-consent") as HTMLButtonElement | null;
  if (!btn || !chrome.permissions?.contains) return;
  const granted = await chrome.permissions.contains({ origins: BROAD_ORIGINS });
  setText(
    "consent-status",
    granted
      ? "Broad HTTP(S) automatic coverage consent is ENABLED."
      : "Scoped to local test origins. Other origins show NOT_SCANNED."
  );
  btn.textContent = granted
    ? "Revoke Broad HTTP(S) Consent"
    : "Grant Optional Broad HTTP(S) Consent";
  btn.className = granted ? "secondary" : "";
}

async function initPopup(): Promise<void> {
  await refreshConsentUi();

  const btn = document.getElementById("toggle-broad-consent");
  if (btn) {
    btn.addEventListener("click", async () => {
      const granted = await chrome.permissions.contains({ origins: BROAD_ORIGINS });
      if (granted) {
        await chrome.permissions.remove({ origins: BROAD_ORIGINS });
      } else {
        await chrome.permissions.request({ origins: BROAD_ORIGINS });
      }
      await refreshConsentUi();
    });
  }

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab?.id) {
    setText("verdict-pill", "NOT_SCANNED");
    setText("explanation", "No active tab available.");
    return;
  }

  chrome.runtime.sendMessage(
    { type: "BANKSHIELD_GET_TAB_STATE", tabId: activeTab.id },
    (resp?: { ok?: boolean; state?: TabScanState | null }) => {
      if (chrome.runtime.lastError || !resp?.ok || !resp.state) {
        setText("verdict-pill", "NOT_SCANNED");
        setText(
          "explanation",
          "Tab has not been scanned (restricted page, unpermitted origin, or waiting for document load)."
        );
        return;
      }
      const s = resp.state;
      const r = s.result;
      const pill = document.getElementById("verdict-pill");
      if (pill) {
        pill.textContent = r.verdict;
        pill.className = `verdict ${r.verdict}`;
      }
      setText("explanation", r.explanation);
      setText("host-val", s.canonicalHost ?? "Unavailable");
      setText("brand-val", r.brand_name ?? r.brand_id ?? "None");
      setText("domain-val", r.domain_status);
      setText("stages-val", r.stages_run.join(" → ") || "None");
      setText("elapsed-val", r.elapsed_ms !== null ? `${r.elapsed_ms} ms` : "N/A");
    }
  );
}

document.addEventListener("DOMContentLoaded", () => {
  void initPopup();
});
