/**
 * BankShield AI — Event-driven MV3 content script (FR-01, FR-02, FR-10, FR-14).
 * Extracts safe bounded DOM/style descriptors on permitted pages, debounces structural
 * DOM mutations, ignores keystrokes/input values, and supports bounded single rechecks.
 */

import { extractDomFeatureDescriptor } from "./engine/dom_extractor";
import { PROTOCOL_SCHEMA_VERSION, type FeatureDescriptor } from "./engine/schemas";

const MUTATION_DEBOUNCE_MS = 500;
const MAX_AUTO_MUTATION_TRIGGERS = 8;
let iframeLoadTriggers = 0;
const MAX_IFRAME_LOAD_TRIGGERS = 4;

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

  const observedDocs = new WeakSet<Document>();

  const scheduleDebouncedScan = (fromIframeLoad = false) => {
    if (location.href !== lastObservedHref) {
      lastObservedHref = location.href;
      mutationTriggerCount = 0;
      iframeLoadTriggers = 0;
    }
    if (fromIframeLoad) {
      if (iframeLoadTriggers >= MAX_IFRAME_LOAD_TRIGGERS) return;
      iframeLoadTriggers += 1;
    } else {
      if (mutationTriggerCount >= MAX_AUTO_MUTATION_TRIGGERS) return;
      mutationTriggerCount += 1;
    }
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      syncVocabularyAndScan("MUTATED_SETTLED");
    }, MUTATION_DEBOUNCE_MS);
  };

  const attachToDocument = (targetDoc: Document, depth = 0) => {
    if (depth > 3 || observedDocs.has(targetDoc) || !targetDoc.body) {
      return;
    }
    observedDocs.add(targetDoc);

    const hookIframes = () => {
      for (const frame of Array.from(targetDoc.querySelectorAll("iframe"))) {
        try {
          if (frame.contentDocument) {
            attachToDocument(frame.contentDocument, depth + 1);
          }
        } catch {
          // Cross-origin frame: intentionally skipped.
        }
        if (!(frame as unknown as { __bsHooked?: boolean }).__bsHooked) {
          (frame as unknown as { __bsHooked?: boolean }).__bsHooked = true;
          frame.addEventListener("load", () => {
            try {
              if (frame.contentDocument) {
                attachToDocument(frame.contentDocument, depth + 1);
              }
            } catch {
              // Cross-origin frame.
            }
            scheduleDebouncedScan(true);
          });
        }
      }
    };

    hookIframes();

    const observer = new MutationObserver((mutations) => {
      let meaningful = false;
      let foundIframe = false;
      for (const m of mutations) {
        if (m.type === "childList" && m.addedNodes.length > 0) {
          for (const node of Array.from(m.addedNodes)) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const el = node as Element;
              const tag = el.tagName.toLowerCase();
              if (tag === "iframe" || Boolean(el.querySelector?.("iframe"))) {
                foundIframe = true;
                meaningful = true;
              } else if (
                tag === "form" ||
                tag === "input" ||
                tag === "button" ||
                tag === "header" ||
                tag === "main" ||
                tag === "section" ||
                Boolean(el.querySelector?.("form, input, button"))
              ) {
                meaningful = true;
              }
            }
          }
        }
      }
      if (foundIframe) {
        hookIframes();
      }
      if (meaningful) {
        scheduleDebouncedScan(false);
      }
    });

    observer.observe(targetDoc.body, {
      childList: true,
      subtree: true,
    });
  };

  attachToDocument(document, 0);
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
