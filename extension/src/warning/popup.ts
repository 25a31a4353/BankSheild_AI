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

function loadActiveTabState(tabId: number): void {
  chrome.runtime.sendMessage(
    { type: "BANKSHIELD_GET_TAB_STATE", tabId },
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

      const warnBtn = document.getElementById("open-warning-btn") as HTMLButtonElement | null;
      if (warnBtn) {
        if (r.verdict === "HIGH_RISK") {
          warnBtn.style.display = "block";
          warnBtn.onclick = () => {
            const url = chrome.runtime.getURL(
              `warning/warning.html?tabId=${encodeURIComponent(String(tabId))}&doc=${encodeURIComponent(s.documentToken)}`
            );
            void chrome.windows.create({ url, type: "popup", width: 540, height: 430, focused: true });
          };
        } else {
          warnBtn.style.display = "none";
        }
      }
    }
  );
}

async function initPopup(): Promise<void> {
  await refreshConsentUi();

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];

  const btn = document.getElementById("toggle-broad-consent");
  if (btn) {
    btn.addEventListener("click", async () => {
      const granted = await chrome.permissions.contains({ origins: BROAD_ORIGINS });
      if (granted) {
        await chrome.permissions.remove({ origins: BROAD_ORIGINS });
      } else {
        const ok = await chrome.permissions.request({ origins: BROAD_ORIGINS });
        if (ok && activeTab?.id !== undefined) {
          chrome.runtime.sendMessage({ type: "BANKSHIELD_SCAN_TAB_NOW", tabId: activeTab.id });
          setTimeout(() => loadActiveTabState(activeTab.id!), 450);
        }
      }
      await refreshConsentUi();
    });
  }

  if (!activeTab?.id) {
    setText("verdict-pill", "NOT_SCANNED");
    setText("explanation", "No active tab available.");
    return;
  }

  loadActiveTabState(activeTab.id);
}

document.addEventListener("DOMContentLoaded", () => {
  void initPopup();
});
