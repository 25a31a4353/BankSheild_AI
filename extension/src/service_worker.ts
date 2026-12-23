/**
 * BankShield AI — Chromium Manifest V3 Service Worker (FR-01..FR-15, NFR-01..NFR-10).
 * Validates sender/origin/tab/document/schema/size/rate limits, caches reference bundle,
 * orchestrates detection pipeline, triggers extension-owned warnings & coverage badges,
 * and cleans up stale state on navigation or worker restart.
 */

import { parseCanonicalHostname } from "./engine/domain_verifier";
import { analyzeLiveDescriptor } from "./engine/pipeline";
import { ReferenceCache } from "./engine/reference_cache";
import {
  buildErrorResult,
  PROTOCOL_SCHEMA_VERSION,
  type DetectionResult,
  type FeatureDescriptor,
  type RecheckCallback,
  type ReferenceManifest,
  type LiveReferenceRecord,
  type Verdict,
} from "./engine/schemas";
import { SanitizedMetricsStore } from "./metrics";

export interface TabScanState {
  tabId: number;
  documentToken: string;
  canonicalHost: string | null;
  result: DetectionResult;
  warned: boolean;
  updatedAt: number;
}

const RATE_LIMIT_WINDOW_MS = 3000;
const RATE_LIMIT_MAX_EVENTS = 6;
const referenceCache = new ReferenceCache();
const metricsStore = new SanitizedMetricsStore();

let loadedManifest: ReferenceManifest | null = null;
let loadedRecords: LiveReferenceRecord[] | null = null;

// Ephemeral in-memory job & rate-limit tracking (no long-lived candidate browsing history).
const tabTimestamps = new Map<number, number[]>();
const activeTabDocument = new Map<number, string>();
const warnedDocuments = new Set<string>();

function isHttpOrHttpsUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function originPatternFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

function checkRateLimit(tabId: number): boolean {
  const now = Date.now();
  const prev = tabTimestamps.get(tabId) ?? [];
  const recent = prev.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_EVENTS) {
    tabTimestamps.set(tabId, recent);
    return false;
  }
  recent.push(now);
  tabTimestamps.set(tabId, recent);
  return true;
}

async function ensureReferenceBundleLoaded(): Promise<{
  manifest: ReferenceManifest;
  records: LiveReferenceRecord[];
} | null> {
  if (loadedManifest && loadedRecords) {
    return { manifest: loadedManifest, records: loadedRecords };
  }
  try {
    const manifestUrl = chrome.runtime.getURL("reference_data/reference_manifest.json");
    const descriptorsUrl = chrome.runtime.getURL("reference_data/live_descriptors.json");
    const [mResp, dResp] = await Promise.all([fetch(manifestUrl), fetch(descriptorsUrl)]);
    if (!mResp.ok || !dResp.ok) {
      return null;
    }
    const manifest = (await mResp.json()) as ReferenceManifest;
    const records = (await dResp.json()) as LiveReferenceRecord[];
    loadedManifest = manifest;
    loadedRecords = records;
    return { manifest, records };
  } catch {
    return null;
  }
}

function badgeForVerdict(verdict: Verdict): { text: string; color: string } {
  switch (verdict) {
    case "HIGH_RISK":
      return { text: "!", color: "#C62828" };
    case "UNVERIFIED":
      return { text: "?", color: "#ED6C02" };
    case "ERROR":
      return { text: "ERR", color: "#B71C1C" };
    case "NOT_SCANNED":
      return { text: "OFF", color: "#616161" };
    case "LOW_RISK":
      return { text: "OK", color: "#2E7D32" };
    case "NO_KNOWN_BANK_MATCH":
    default:
      return { text: "", color: "#455A64" };
  }
}

async function updateTabBadge(tabId: number, verdict: Verdict): Promise<void> {
  if (!chrome.action) return;
  const badge = badgeForVerdict(verdict);
  try {
    await chrome.action.setBadgeText({ tabId, text: badge.text });
    if (badge.text) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color });
    }
  } catch {
    // Tab may already be closed.
  }
}

async function saveTabState(state: TabScanState): Promise<void> {
  if (!chrome.storage?.session) return;
  try {
    await chrome.storage.session.set({ [`tab_${state.tabId}`]: state });
  } catch {
    // Ignore ephemeral storage errors on closed tabs.
  }
}

async function clearTabState(tabId: number): Promise<void> {
  activeTabDocument.delete(tabId);
  tabTimestamps.delete(tabId);
  if (!chrome.storage?.session) return;
  try {
    await chrome.storage.session.remove(`tab_${tabId}`);
  } catch {
    // Ignore.
  }
}

async function triggerHighRiskWarning(
  tabId: number,
  state: TabScanState
): Promise<void> {
  const warnKey = `${tabId}:${state.documentToken}`;
  if (warnedDocuments.has(warnKey)) {
    return;
  }
  warnedDocuments.add(warnKey);

  // Extension-owned browser notification (trusted surface).
  if (chrome.notifications?.create) {
    try {
      chrome.notifications.create(`bankshield_${warnKey}`, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icons/icon128.png"),
        title: "BankShield AI — Potential Banking Impersonation",
        message: state.result.explanation,
        priority: 2,
      });
    } catch {
      // Notifications may be unavailable in some headless runs.
    }
  }

  // Extension-owned warning view (trusted tab surface, non-spoofable by webpage).
  if (chrome.windows?.create) {
    try {
      const warningUrl = chrome.runtime.getURL(
        `warning/warning.html?tabId=${encodeURIComponent(String(tabId))}&doc=${encodeURIComponent(state.documentToken)}`
      );
      await chrome.windows.create({
        url: warningUrl,
        type: "popup",
        width: 540,
        height: 430,
        focused: true,
      });
    } catch {
      // Ignore if window creation is restricted.
    }
  }
}

async function checkHostPermission(rawUrl: string): Promise<boolean> {
  const originPat = originPatternFromUrl(rawUrl);
  if (!originPat || !chrome.permissions?.contains) {
    return false;
  }
  try {
    return await chrome.permissions.contains({ origins: [originPat] });
  } catch {
    return false;
  }
}

function isOwnExtensionUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || !chrome.runtime?.id) return false;
  return rawUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`);
}

async function markTabNotScanned(tabId: number, rawUrl: string | undefined, reasonCode: string, explanation: string): Promise<void> {
  if (isOwnExtensionUrl(rawUrl)) {
    return;
  }
  const result = buildErrorResult({
    requestId: `not_scanned_${Date.now().toString(36)}`,
    documentToken: "restricted_or_unpermitted",
    errorCode: reasonCode,
    reasonCode,
    explanation,
    verdict: "NOT_SCANNED",
    referenceVersion: referenceCache.getLoadedVersion(),
    elapsedMs: 0,
  });
  await updateTabBadge(tabId, "NOT_SCANNED");
  await saveTabState({
    tabId,
    documentToken: result.document_token,
    canonicalHost: parseCanonicalHostname(rawUrl),
    result,
    warned: false,
    updatedAt: Date.now(),
  });
}

async function handleAnalyzeMessage(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender
): Promise<{ ok: boolean; brand_vocabulary?: Record<string, string[]>; error?: string }> {
  const tabId = sender.tab?.id;
  const senderUrl = sender.tab?.url;
  if (tabId === undefined || sender.frameId !== 0 || !isHttpOrHttpsUrl(senderUrl)) {
    return { ok: false, error: "UNSUPPORTED_SENDER_OR_SCHEME" };
  }

  // Validate sender origin matches tab URL origin.
  if (sender.origin && senderUrl) {
    try {
      if (new URL(senderUrl).origin !== sender.origin) {
        return { ok: false, error: "ORIGIN_MISMATCH" };
      }
    } catch {
      return { ok: false, error: "INVALID_ORIGIN" };
    }
  }

  if (message["schema_version"] !== PROTOCOL_SCHEMA_VERSION) {
    return { ok: false, error: "SCHEMA_VERSION_MISMATCH" };
  }

  if (!checkRateLimit(tabId)) {
    return { ok: false, error: "RATE_LIMITED" };
  }

  const rawDescriptor = message["descriptor"];
  const docToken =
    rawDescriptor && typeof rawDescriptor === "object" && typeof (rawDescriptor as Record<string, unknown>)["document_token"] === "string"
      ? ((rawDescriptor as Record<string, unknown>)["document_token"] as string)
      : "unknown_doc";

  activeTabDocument.set(tabId, docToken);

  const bundle = await ensureReferenceBundleLoaded();
  const recheckCallback: RecheckCallback = async (requestId, targetDocToken, timeoutMs) => {
    if (activeTabDocument.get(tabId) !== targetDocToken) {
      return null;
    }
    return new Promise<FeatureDescriptor | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), Math.max(50, timeoutMs - 40));
      chrome.tabs.sendMessage(
        tabId,
        {
          type: "BANKSHIELD_RECHECK_REQUEST",
          request_id: requestId,
          document_token: targetDocToken,
        },
        (resp?: { ok?: boolean; descriptor?: FeatureDescriptor }) => {
          clearTimeout(timer);
          if (chrome.runtime.lastError || !resp?.ok || !resp.descriptor) {
            resolve(null);
            return;
          }
          resolve(resp.descriptor);
        }
      );
    });
  };

  const result = await analyzeLiveDescriptor({
    descriptor: rawDescriptor,
    url: senderUrl,
    manifest: bundle?.manifest ?? null,
    records: bundle?.records ?? null,
    cache: referenceCache,
    recheckCallback,
  });

  // Ignore stale results if user navigated away mid-scan (FR-10, T07).
  if (activeTabDocument.get(tabId) !== docToken) {
    return { ok: false, error: "STALE_NAVIGATION_DISCARDED" };
  }

  metricsStore.record(result);
  await updateTabBadge(tabId, result.verdict);

  const tabState: TabScanState = {
    tabId,
    documentToken: result.document_token,
    canonicalHost: parseCanonicalHostname(senderUrl),
    result,
    warned: result.verdict === "HIGH_RISK",
    updatedAt: Date.now(),
  };
  await saveTabState(tabState);

  if (result.verdict === "HIGH_RISK") {
    await triggerHighRiskWarning(tabId, tabState);
  }

  return {
    ok: true,
    brand_vocabulary: bundle?.manifest.brand_vocabulary,
  };
}

function isLocalDemoUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:") return false;
    const h = u.hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h.endsWith(".localhost");
  } catch {
    return false;
  }
}

async function injectAndScanTab(tabId: number, rawUrl: string | undefined): Promise<void> {
  if (!rawUrl || !isHttpOrHttpsUrl(rawUrl)) return;
  const permitted = await checkHostPermission(rawUrl);
  if (!permitted) return;

  // Try pinging an already-loaded content script first; if absent, inject content.js.
  chrome.tabs.sendMessage(tabId, { type: "BANKSHIELD_FORCE_SCAN" }, () => {
    if (chrome.runtime.lastError && chrome.scripting?.executeScript) {
      void chrome.scripting
        .executeScript({ target: { tabId }, files: ["dist/content.js"] })
        .catch(() => {});
    }
  });
}

// Register MV3 listeners at top level so worker wakes cleanly from suspension.
if (typeof chrome !== "undefined" && chrome.runtime) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") {
      sendResponse({ ok: false, error: "INVALID_MESSAGE" });
      return false;
    }

    const msg = message as Record<string, unknown>;
    if (msg["type"] === "BANKSHIELD_GET_VOCABULARY") {
      ensureReferenceBundleLoaded()
        .then((bundle) =>
          sendResponse({
            ok: Boolean(bundle),
            brand_vocabulary: bundle?.manifest.brand_vocabulary,
          })
        )
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (msg["type"] === "BANKSHIELD_SCAN_TAB_NOW") {
      if (sender.id !== chrome.runtime.id || sender.tab) {
        sendResponse({ ok: false, error: "UNAUTHORIZED_CALLER" });
        return false;
      }
      const targetTabId = typeof msg["tabId"] === "number" ? msg["tabId"] : -1;
      if (targetTabId < 0) {
        sendResponse({ ok: false });
        return false;
      }
      chrome.tabs
        .get(targetTabId)
        .then((tab) => injectAndScanTab(targetTabId, tab.url))
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (msg["type"] === "BANKSHIELD_ANALYZE_DESCRIPTOR") {
      handleAnalyzeMessage(msg, sender)
        .then((res) => sendResponse(res))
        .catch(() => sendResponse({ ok: false, error: "INTERNAL_ERROR" }));
      return true;
    }

    if (msg["type"] === "BANKSHIELD_GET_TAB_STATE") {
      // Only extension-owned pages (popup/warning) may query tab state.
      if (sender.id !== chrome.runtime.id || sender.tab) {
        sendResponse({ ok: false, error: "UNAUTHORIZED_CALLER" });
        return false;
      }
      const targetTabId = typeof msg["tabId"] === "number" ? msg["tabId"] : -1;
      if (targetTabId < 0 || !chrome.storage?.session) {
        sendResponse({ ok: false, error: "NO_STATE" });
        return false;
      }
      chrome.storage.session.get([`tab_${targetTabId}`], (items) => {
        sendResponse({
          ok: true,
          state: items[`tab_${targetTabId}`] ?? null,
          recent_metrics: metricsStore.getRecent().slice(-10),
        });
      });
      return true;
    }

    sendResponse({ ok: false, error: "UNKNOWN_MESSAGE_TYPE" });
    return false;
  });

  chrome.tabs?.onUpdated.addListener((tabId, changeInfo, tab) => {
    void (async () => {
      if (changeInfo.status === "loading") {
        // Clear stale state immediately on navigation start before marking restricted state.
        await clearTabState(tabId);
        const url = changeInfo.url ?? tab.url;
        if (!isHttpOrHttpsUrl(url)) {
          await markTabNotScanned(
            tabId,
            url,
            "UNSUPPORTED_BROWSER_PAGE",
            "Restricted or non-HTTP(S) browser pages are not scanned."
          );
        } else if (url) {
          const permitted = await checkHostPermission(url);
          if (!permitted) {
            await markTabNotScanned(
              tabId,
              url,
              "HOST_PERMISSION_NOT_GRANTED",
              "Host permission has not been granted for this origin. BankShield AI did not scan this page."
            );
          }
        }
      } else if (changeInfo.status === "complete" && isHttpOrHttpsUrl(tab.url)) {
        // If user opted into optional non-localhost origins, inject content script once on load complete.
        const url = tab.url!;
        if (!isLocalDemoUrl(url) && chrome.scripting?.executeScript) {
          const permitted = await checkHostPermission(url);
          if (permitted) {
            await chrome.scripting
              .executeScript({ target: { tabId }, files: ["dist/content.js"] })
              .catch(() => {});
          }
        }
      }
    })();
  });

  chrome.permissions?.onAdded.addListener(() => {
    // Immediately scan open HTTP(S) tabs that now have host permission after consent grant.
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined && tab.url && isHttpOrHttpsUrl(tab.url)) {
          void injectAndScanTab(tab.id, tab.url);
        }
      }
    });
  });

  chrome.tabs?.onActivated.addListener((activeInfo) => {
    void chrome.tabs.get(activeInfo.tabId).then(async (tab) => {
      if (!isHttpOrHttpsUrl(tab.url)) {
        await markTabNotScanned(
          activeInfo.tabId,
          tab.url,
          "UNSUPPORTED_BROWSER_PAGE",
          "Restricted or non-HTTP(S) browser pages are not scanned."
        );
        return;
      }
      if (tab.url && !(await checkHostPermission(tab.url))) {
        await markTabNotScanned(
          activeInfo.tabId,
          tab.url,
          "HOST_PERMISSION_NOT_GRANTED",
          "Host permission has not been granted for this origin. BankShield AI did not scan this page."
        );
      }
    }).catch(() => {});
  });

  chrome.tabs?.onRemoved.addListener((tabId) => {
    void clearTabState(tabId);
  });
}
