/**
 * BankShield AI — Event-driven MV3 content script (FR-01, FR-02, FR-10, FR-14).
 * Extracts safe bounded DOM/style descriptors on permitted pages, debounces structural
 * DOM mutations, ignores keystrokes/input values, and supports bounded single rechecks.
 */

import { extractDomFeatureDescriptor } from "./engine/dom_extractor";
import { PROTOCOL_SCHEMA_VERSION, type FeatureDescriptor } from "./engine/schemas";

const MUTATION_DEBOUNCE_MS = 350;
const MAX_AUTO_MUTATION_TRIGGERS = 2;

const globalGuard = globalThis as unknown as { __bankshieldContentLoaded?: boolean };
const alreadyLoaded = Boolean(globalGuard.__bankshieldContentLoaded);
globalGuard.__bankshieldContentLoaded = true;

function createOpaqueId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

const documentToken = createOpaqueId("doc");
let currentVocabulary: Record<string, string[]> | undefined;
let mutationTriggerCount = 0;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let lastObservedHref = typeof location !== "undefined" ? location.href : "";

function buildDescriptor(
  requestId: string,
  freshness: "INITIAL" | "MUTATED_SETTLED" | "RECHECK"
): FeatureDescriptor {
  return extractDomFeatureDescriptor({
    doc: document,
    win: window,
    requestId,
    documentToken,
    freshness,
    brandVocabulary: currentVocabulary,
  });
}

function sendDescriptorToWorker(
  freshness: "INITIAL" | "MUTATED_SETTLED"
): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return;
  }
  const requestId = createOpaqueId("req");
  const descriptor = buildDescriptor(requestId, freshness);

  chrome.runtime.sendMessage(
    {
      type: "BANKSHIELD_ANALYZE_DESCRIPTOR",
      schema_version: PROTOCOL_SCHEMA_VERSION,
      descriptor,
    },
    (response?: { brand_vocabulary?: Record<string, string[]> }) => {
      if (chrome.runtime.lastError) {
        return;
      }
      if (response && response.brand_vocabulary && typeof response.brand_vocabulary === "object") {
        currentVocabulary = response.brand_vocabulary;
      }
    }
  );
}

function syncVocabularyAndScan(freshness: "INITIAL" | "MUTATED_SETTLED"): void {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return;
  }
  if (currentVocabulary) {
    sendDescriptorToWorker(freshness);
    return;
  }
  chrome.runtime.sendMessage(
    { type: "BANKSHIELD_GET_VOCABULARY" },
    (resp?: { ok?: boolean; brand_vocabulary?: Record<string, string[]> }) => {
      if (!chrome.runtime.lastError && resp?.ok && resp.brand_vocabulary) {
        currentVocabulary = resp.brand_vocabulary;
      }
      sendDescriptorToWorker(freshness);
    }
  );
}

function scheduleInitialScan(): void {
  // Small settle delay lets initial CSS/fonts layout stabilise without polling.
  setTimeout(() => {
    syncVocabularyAndScan("INITIAL");
  }, 120);
}

function setupMutationObserver(): void {
  if (typeof MutationObserver === "undefined" || !document.body) {
    return;
  }

  const observer = new MutationObserver((mutations) => {
    // Detect SPA client-side URL changes as a fresh navigation.
    if (location.href !== lastObservedHref) {
      lastObservedHref = location.href;
      mutationTriggerCount = 0;
    }

    if (mutationTriggerCount >= MAX_AUTO_MUTATION_TRIGGERS) {
      return;
    }

    // Only react to meaningful structural additions (forms, headings, inputs, sections), never input values.
    let meaningful = false;
    for (const m of mutations) {
      if (m.type === "childList" && m.addedNodes.length > 0) {
        for (const node of Array.from(m.addedNodes)) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as Element;
            const tag = el.tagName.toLowerCase();
            if (
              tag === "form" ||
              tag === "input" ||
              tag === "button" ||
              tag === "header" ||
              tag === "main" ||
              tag === "section" ||
              tag === "div"
            ) {
              meaningful = true;
              break;
            }
          }
        }
      }
      if (meaningful) break;
    }

    if (!meaningful) return;

    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      mutationTriggerCount += 1;
      sendDescriptorToWorker("MUTATED_SETTLED");
    }, MUTATION_DEBOUNCE_MS);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      return false;
    }
    if (message.type === "BANKSHIELD_FORCE_SCAN") {
      syncVocabularyAndScan("INITIAL");
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "BANKSHIELD_RECHECK_REQUEST") {
      if (message.document_token !== documentToken) {
        sendResponse({ ok: false, errorCode: "STALE_DOCUMENT_TOKEN" });
        return false;
      }
      const reqId =
        typeof message.request_id === "string" ? message.request_id : createOpaqueId("recheck");
      const descriptor = buildDescriptor(reqId, "RECHECK");
      sendResponse({ ok: true, descriptor });
      return false;
    }
    return false;
  });
}

if (!alreadyLoaded) {
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        scheduleInitialScan();
        setupMutationObserver();
      },
      { once: true }
    );
  } else {
    scheduleInitialScan();
    setupMutationObserver();
  }
}
