/**
 * BankShield AI — Extension-owned trusted warning view (FR-09, NFR-07, NFR-09).
 * Uses strict textContent rendering only; never injects raw HTML strings.
 */

import type { TabScanState } from "../service_worker";

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function initWarningView(): void {
  const params = new URLSearchParams(window.location.search);
  const tabIdRaw = params.get("tabId");
  const expectedDoc = params.get("doc");
  const tabId = tabIdRaw ? Number.parseInt(tabIdRaw, 10) : Number.NaN;

  const closeTabBtn = document.getElementById("close-tab-btn");
  const dismissBtn = document.getElementById("dismiss-btn");

  if (dismissBtn) {
    dismissBtn.addEventListener("click", () => window.close());
  }

  if (!Number.isInteger(tabId) || tabId < 0) {
    setText("warning-explanation", "No valid tab identifier supplied for this advisory warning.");
    return;
  }

  if (closeTabBtn) {
    closeTabBtn.addEventListener("click", () => {
      chrome.tabs.remove(tabId, () => window.close());
    });
  }

  chrome.runtime.sendMessage(
    { type: "BANKSHIELD_GET_TAB_STATE", tabId },
    (resp?: { ok?: boolean; state?: TabScanState | null }) => {
      if (chrome.runtime.lastError || !resp?.ok || !resp.state) {
        setText(
          "warning-explanation",
          "The flagged tab may have navigated or closed. Do not enter credentials unless you verified the bank URL."
        );
        return;
      }

      const state = resp.state;
      if (expectedDoc && state.documentToken !== expectedDoc) {
        setText(
          "warning-explanation",
          "The page navigated after this warning was opened. Re-check the current tab status."
        );
        return;
      }

      const r = state.result;
      setText("verdict-badge", r.verdict);
      setText("warning-explanation", r.explanation);
      setText("meta-host", state.canonicalHost ?? "Unavailable");
      setText("meta-brand", r.brand_name ?? r.brand_id ?? "Unknown");
      setText(
        "meta-sim",
        r.visual_similarity !== null ? `${r.visual_similarity.toFixed(3)} (${r.similarity_method})` : "N/A"
      );
      setText("meta-domain", r.domain_status);
      setText("meta-cred", r.credential_context);
      setText("meta-reasons", r.reasons.join(", ") || "N/A");
    }
  );
}

document.addEventListener("DOMContentLoaded", initWarningView);
