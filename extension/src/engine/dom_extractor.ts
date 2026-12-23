/**
 * BankShield AI — Safe, bounded DOM & computed-style feature extractor (FR-02, FR-14, NFR-04, NFR-06).
 * Reads only aggregated visual properties, coarse layout geometry, and structural form cues.
 * NEVER reads input values, passwords, OTPs, cookies, tokens, innerHTML, or arbitrary page text.
 */

import {
  FEATURE_SCHEMA_VERSION,
  MAX_SAMPLED_ELEMENTS,
  PROTOCOL_SCHEMA_VERSION,
  type CredentialContextState,
  type FeatureDescriptor,
  type MissingFeatureKey,
  type ViewportBucket,
} from "./schemas";

// Bounded public brand vocabulary (synthetic test brands + verified public bank tokens).
export const DEFAULT_BRAND_VOCABULARY: Record<string, string[]> = {
  aurelia_trust: ["aurelia trust", "aurelia bank", "aurelia online", "aurelia"],
  creston_savings: ["creston savings", "creston bank", "creston netbanking", "creston"],
  veridian_commerce: ["veridian commerce", "veridian bank", "veridian portal", "veridian"],
  sahyog_bharat_sim: ["sahyog bharat digital bank", "sahyog bharat", "sahyogbank"],
  sbi: ["state bank of india", "onlinesbi", "yono sbi", "yono business", "sbi online", "sbi"],
  icici: ["icici bank", "icici", "net banking", "retailnetbanking"],
};

const LOGIN_BUTTON_CUES = [
  "login",
  "log in",
  "sign in",
  "signin",
  "continue",
  "verify",
  "authenticate",
  "proceed",
  "submit",
];

const OTP_LABEL_CUES = ["otp", "one-time", "verification code", "security code", "passcode"];

function getViewportBucket(width: number): ViewportBucket {
  if (width < 600) return "mobile";
  if (width < 1024) return "tablet";
  if (width < 1440) return "desktop";
  return "wide";
}

/**
 * Parses CSS rgb()/rgba() colour strings into a 27-bin (3x3x3) quantised index, or null if transparent.
 */
function quantiseCssColour(cssColor: string | null | undefined): number | null {
  if (!cssColor || cssColor === "transparent") return null;
  const match = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i);
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] !== undefined ? Number(match[4]) : 1;
  if (a < 0.05) return null;

  const rb = Math.min(2, Math.floor((Math.max(0, Math.min(255, r)) * 3) / 256));
  const gb = Math.min(2, Math.floor((Math.max(0, Math.min(255, g)) * 3) / 256));
  const bb = Math.min(2, Math.floor((Math.max(0, Math.min(255, b)) * 3) / 256));
  return rb * 9 + gb * 3 + bb;
}

function normaliseBins(bins: number[]): number[] {
  const sum = bins.reduce((s, v) => s + v, 0);
  if (sum <= 0) return bins.map(() => 0);
  return bins.map((v) => Number((v / sum).toFixed(6)));
}

function matchVocabularyTokens(
  textSnippet: string,
  vocabulary: Record<string, string[]>
): string[] {
  if (!textSnippet) return [];
  const lower = textSnippet.toLowerCase();
  const matched: string[] = [];
  for (const [tokenId, keywords] of Object.entries(vocabulary)) {
    for (const kw of keywords) {
      if (kw && lower.includes(kw)) {
        matched.push(tokenId);
        break;
      }
    }
  }
  return matched;
}

/**
 * Reads only bounded direct text of non-input, non-editable elements (never input values).
 */
function readSafeElementShortText(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || tag === "script" || tag === "style") {
    return "";
  }
  if ((el as HTMLElement).isContentEditable) {
    return "";
  }
  let buf = "";
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE && child.textContent) {
      buf += " " + child.textContent;
      if (buf.length >= 160) break;
    }
  }
  return buf.trim().slice(0, 160);
}

function isElementVisible(el: Element, style: CSSStyleDeclaration, rect: DOMRect): boolean {
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
    return false;
  }
  if (rect.width < 2 || rect.height < 2) {
    return false;
  }
  return true;
}

function fontSizeToBin(px: number): number {
  if (px < 12) return 0;
  if (px < 14) return 1;
  if (px < 18) return 2;
  if (px < 24) return 3;
  if (px < 32) return 4;
  return 5;
}

function fontWeightToBin(weightStr: string): number {
  const numeric = Number.parseInt(weightStr, 10);
  const w = Number.isFinite(numeric)
    ? numeric
    : weightStr.toLowerCase() === "bold"
      ? 700
      : 400;
  if (w < 500) return 0;
  if (w < 650) return 1;
  return 2;
}

function fontFamilyToCategory(family: string): number {
  const lower = family.toLowerCase();
  if (lower.includes("mono") || lower.includes("consolas") || lower.includes("courier")) {
    return 2;
  }
  if (lower.includes("serif") && !lower.includes("sans-serif")) {
    return 1;
  }
  if (lower.includes("sans") || lower.includes("inter") || lower.includes("roboto") || lower.includes("arial") || lower.includes("segoe")) {
    return 0;
  }
  return 3;
}

export function extractDomFeatureDescriptor(params: {
  doc: Document;
  win: Window;
  requestId: string;
  documentToken: string;
  freshness: "INITIAL" | "MUTATED_SETTLED" | "RECHECK";
  brandVocabulary?: Record<string, string[]>;
}): FeatureDescriptor {
  const { doc, win, requestId, documentToken, freshness } = params;
  const vocabulary = params.brandVocabulary ?? DEFAULT_BRAND_VOCABULARY;

  const vw = Math.max(1, win.innerWidth || doc.documentElement.clientWidth || 1280);
  const vh = Math.max(1, win.innerHeight || doc.documentElement.clientHeight || 720);
  const viewportArea = vw * vh;

  const fgBins = new Array<number>(27).fill(0);
  const bgBins = new Array<number>(27).fill(0);
  const accentBins = new Array<number>(27).fill(0);

  const occupancyGrid = new Array<number>(64).fill(0);
  const categoryGrid = new Array<number>(64).fill(0);

  const fontSizeBins = new Array<number>(6).fill(0);
  const weightBins = new Array<number>(3).fill(0);
  const familyCategories = new Array<number>(4).fill(0);

  const matchedTokenCounts: Record<string, number> = {};
  const titleTokenSet = new Set<string>(
    matchVocabularyTokens((doc.title || "").slice(0, 160), vocabulary)
  );
  const headingTokenSet = new Set<string>();
  const logoTokenSet = new Set<string>();

  for (const tid of titleTokenSet) {
    matchedTokenCounts[tid] = (matchedTokenCounts[tid] ?? 0) + 1;
  }

  let headerArea = 0;
  let logoArea = 0;
  let formArea = 0;
  let buttonArea = 0;
  let contentArea = 0;

  let passwordInputs = 0;
  let otpLikeInputs = 0;
  let usernameLikeInputs = 0;
  let formCount = 0;
  let submitButtonCount = 0;
  let hasLoginButtonCue = false;

  let visibleLogoCount = 0;
  let hasHeaderLogo = false;
  let sampledElements = 0;
  let visibleElements = 0;
  let skippedFrames = 0;
  let shadowRootsSkipped = 0;

  const root = doc.body ?? doc.documentElement;

  interface SampledItem {
    el: Element;
    win: Window;
    offsetX: number;
    offsetY: number;
  }

  const sampledQueue: SampledItem[] = [];
  const PRIORITY_TAGS = new Set([
    "header", "nav", "main", "form", "input", "button", "select", "textarea",
    "h1", "h2", "h3", "img", "svg", "a", "label", "footer",
  ]);

  function collectFromDocument(
    targetDoc: Document,
    targetWin: Window,
    offsetX: number,
    offsetY: number,
    depth: number,
    budget: number
  ): void {
    if (sampledQueue.length >= MAX_SAMPLED_ELEMENTS || budget <= 0 || depth > 3) return;
    const targetRoot = targetDoc.body ?? targetDoc.documentElement;
    if (!targetRoot) return;

    if (depth > 0 && targetDoc.title) {
      for (const tid of matchVocabularyTokens(targetDoc.title.slice(0, 160), vocabulary)) {
        if (!titleTokenSet.has(tid)) {
          titleTokenSet.add(tid);
          matchedTokenCounts[tid] = (matchedTokenCounts[tid] ?? 0) + 1;
        }
      }
    }

    const nodes = Array.from(targetRoot.querySelectorAll("*"));
    const childFrames: Array<{ doc: Document; win: Window; ox: number; oy: number; area: number }> = [];
    const priorityNodes: Element[] = [];
    const containerNodes: Element[] = [];

    for (const el of nodes) {
      const tag = el.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "meta" || tag === "link") {
        continue;
      }
      if (tag === "iframe" || tag === "frame") {
        let childDoc: Document | null = null;
        let childWin: Window | null = null;
        try {
          childDoc = (el as HTMLIFrameElement).contentDocument;
          childWin = (el as HTMLIFrameElement).contentWindow;
        } catch {
          childDoc = null;
        }
        if (childDoc && childWin && (childDoc.body || childDoc.documentElement)) {
          const frameRect = el.getBoundingClientRect();
          childFrames.push({
            doc: childDoc,
            win: childWin,
            ox: offsetX + frameRect.left,
            oy: offsetY + frameRect.top,
            area: Math.max(0, frameRect.width) * Math.max(0, frameRect.height),
          });
        } else {
          skippedFrames += 1;
        }
        continue;
      }
      if (PRIORITY_TAGS.has(tag)) priorityNodes.push(el);
      else containerNodes.push(el);
    }

    // If a large visible same-origin iframe holds the embedded page (e.g. Streamlit/portal),
    // traverse the largest child frame first so outer shell divs do not starve it.
    childFrames.sort((a, b) => b.area - a.area);
    const hasDominantChildFrame = childFrames.some((cf) => cf.area >= viewportArea * 0.2);
    const localCap = hasDominantChildFrame ? Math.min(80, Math.floor(budget * 0.2)) : budget;

    let addedHere = 0;
    for (const el of priorityNodes) {
      if (sampledQueue.length >= MAX_SAMPLED_ELEMENTS || addedHere >= localCap) break;
      sampledQueue.push({ el, win: targetWin, offsetX, offsetY });
      addedHere += 1;
    }
    for (const el of containerNodes) {
      if (sampledQueue.length >= MAX_SAMPLED_ELEMENTS || addedHere >= localCap) break;
      sampledQueue.push({ el, win: targetWin, offsetX, offsetY });
      addedHere += 1;
    }

    for (const cf of childFrames) {
      const remaining = Math.min(budget - addedHere, MAX_SAMPLED_ELEMENTS - sampledQueue.length);
      if (remaining <= 0) break;
      const before = sampledQueue.length;
      collectFromDocument(cf.doc, cf.win, cf.ox, cf.oy, depth + 1, remaining);
      addedHere += sampledQueue.length - before;
    }
  }

  if (root) {
    collectFromDocument(doc, win, 0, 0, 0, MAX_SAMPLED_ELEMENTS);
  }
  const totalCandidateCount = sampledQueue.length;

  for (const item of sampledQueue) {
    if (sampledElements >= MAX_SAMPLED_ELEMENTS) {
      break;
    }
    const el = item.el;
    const elWin = item.win;
    const tag = el.tagName.toLowerCase();
    if ((el as HTMLElement).shadowRoot) {
      shadowRootsSkipped += 1;
    }

    sampledElements += 1;

    const style = elWin.getComputedStyle(el);
    const rawRect = el.getBoundingClientRect();
    const rect = {
      left: rawRect.left + item.offsetX,
      top: rawRect.top + item.offsetY,
      width: rawRect.width,
      height: rawRect.height,
    } as DOMRect;
    if (!isElementVisible(el, style, rect)) {
      continue;
    }
    visibleElements += 1;

    // Colour histograms
    const fgIdx = quantiseCssColour(style.color);
    if (fgIdx !== null) fgBins[fgIdx] = (fgBins[fgIdx] ?? 0) + 1;

    const bgIdx = quantiseCssColour(style.backgroundColor);
    if (bgIdx !== null) bgBins[bgIdx] = (bgBins[bgIdx] ?? 0) + 1;

    const isAccentEl =
      tag === "button" ||
      tag === "a" ||
      tag === "header" ||
      tag === "nav" ||
      (tag === "input" && ((el as HTMLInputElement).type === "submit" || (el as HTMLInputElement).type === "button")) ||
      el.getAttribute("role") === "button";
    if (isAccentEl) {
      const accBg = quantiseCssColour(style.backgroundColor);
      const accFg = quantiseCssColour(style.color);
      if (accBg !== null) accentBins[accBg] = (accentBins[accBg] ?? 0) + 1;
      else if (accFg !== null) accentBins[accFg] = (accentBins[accFg] ?? 0) + 1;
    }

    // Typography
    const fontSize = Number.parseFloat(style.fontSize) || 14;
    const fBin = fontSizeToBin(fontSize);
    fontSizeBins[fBin] = (fontSizeBins[fBin] ?? 0) + 1;
    const wBin = fontWeightToBin(style.fontWeight || "400");
    weightBins[wBin] = (weightBins[wBin] ?? 0) + 1;
    const famBin = fontFamilyToCategory(style.fontFamily || "sans-serif");
    familyCategories[famBin] = (familyCategories[famBin] ?? 0) + 1;

    // Category classification for layout proportions & synthetic grid
    const area = Math.min(viewportArea, Math.max(0, rect.width) * Math.max(0, rect.height));
    const role = (el.getAttribute("role") || "").toLowerCase();
    const classNameStr = typeof el.className === "string" ? el.className.toLowerCase() : "";
    const idStr = (el.id || "").toLowerCase();
    const isLogoHint =
      ((tag === "img" || tag === "svg") &&
        (classNameStr.includes("logo") ||
          idStr.includes("logo") ||
          (el.getAttribute("alt") || "").toLowerCase().includes("logo") ||
          rect.top < vh * 0.25)) ||
      classNameStr.includes("brand-logo");

    const isHeader = tag === "header" || tag === "nav" || role === "banner" || (rect.top < vh * 0.16 && rect.width > vw * 0.5 && rect.height < vh * 0.22);
    const isForm = tag === "form" || role === "form";
    const isButton =
      tag === "button" ||
      role === "button" ||
      (tag === "input" && ["submit", "button"].includes(((el as HTMLInputElement).type || "").toLowerCase()));

    let categoryWeight = 0.25;
    if (isLogoHint) {
      logoArea += area;
      visibleLogoCount += 1;
      if (rect.top < vh * 0.25) hasHeaderLogo = true;
      categoryWeight = 0.95;
    } else if (isHeader) {
      headerArea += area;
      categoryWeight = 0.75;
    } else if (isForm) {
      formArea += area;
      formCount += 1;
      categoryWeight = 0.85;
    } else if (isButton) {
      buttonArea += area;
      categoryWeight = 0.7;
    } else if (tag === "input") {
      categoryWeight = 0.65;
    } else {
      contentArea += area * 0.25;
    }

    // Map element centre/bounds into the 8x8 normalised grid (within visible 2x viewport height)
    const cx = Math.max(0, Math.min(0.999, (rect.left + rect.width / 2) / vw));
    const cy = Math.max(0, Math.min(0.999, (rect.top + rect.height / 2) / (vh * 1.25)));
    const gx = Math.floor(cx * 8);
    const gy = Math.floor(cy * 8);
    const cellIdx = gy * 8 + gx;
    occupancyGrid[cellIdx] = Math.min(1, (occupancyGrid[cellIdx] ?? 0) + 0.15);
    categoryGrid[cellIdx] = Math.min(1, Math.max(categoryGrid[cellIdx] ?? 0, categoryWeight));

    // Safe structural form & login-context inspection (NEVER read input.value)
    if (tag === "input") {
      const inputEl = el as HTMLInputElement;
      const inputType = (inputEl.getAttribute("type") || "text").toLowerCase();
      const autoComplete = (inputEl.getAttribute("autocomplete") || "").toLowerCase();
      const inputMode = (inputEl.getAttribute("inputmode") || "").toLowerCase();
      const maxLenAttr = inputEl.getAttribute("maxlength");
      const maxLen = maxLenAttr ? Number.parseInt(maxLenAttr, 10) : 0;
      const structuralHint = `${el.getAttribute("name") || ""} ${el.getAttribute("id") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("placeholder") || ""}`.toLowerCase();

      if (inputType === "password") {
        passwordInputs += 1;
      } else if (
        autoComplete === "one-time-code" ||
        (inputMode === "numeric" && maxLen >= 4 && maxLen <= 8) ||
        OTP_LABEL_CUES.some((cue) => structuralHint.includes(cue))
      ) {
        otpLikeInputs += 1;
      } else if (["text", "email", "tel"].includes(inputType)) {
        usernameLikeInputs += 1;
      } else if (inputType === "submit") {
        submitButtonCount += 1;
        const btnCue = (inputEl.getAttribute("aria-label") || el.getAttribute("data-action") || "").toLowerCase();
        if (LOGIN_BUTTON_CUES.some((c) => btnCue.includes(c))) {
          hasLoginButtonCue = true;
        }
      }
    }

    if (tag === "button" || role === "button") {
      const bType = (el.getAttribute("type") || "submit").toLowerCase();
      if (bType === "submit" || tag === "button") {
        submitButtonCount += 1;
      }
      const safeBtnText = `${readSafeElementShortText(el)} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
      if (LOGIN_BUTTON_CUES.some((c) => safeBtnText.includes(c))) {
        hasLoginButtonCue = true;
      }
    }

    // Safe public brand-token matching (headings, logo alt/aria-label, short non-input labels)
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const hTokens = matchVocabularyTokens(readSafeElementShortText(el), vocabulary);
      for (const tid of hTokens) {
        headingTokenSet.add(tid);
        matchedTokenCounts[tid] = (matchedTokenCounts[tid] ?? 0) + 1;
      }
    } else if (tag === "img" || tag === "svg") {
      const meta = `${el.getAttribute("alt") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`.slice(0, 160);
      const lTokens = matchVocabularyTokens(meta, vocabulary);
      for (const tid of lTokens) {
        logoTokenSet.add(tid);
        matchedTokenCounts[tid] = (matchedTokenCounts[tid] ?? 0) + 1;
      }
    } else if (tag === "span" || tag === "p" || tag === "a" || tag === "label" || tag === "div") {
      const txt = readSafeElementShortText(el);
      if (txt) {
        const tTokens = matchVocabularyTokens(txt, vocabulary);
        for (const tid of tTokens) {
          matchedTokenCounts[tid] = (matchedTokenCounts[tid] ?? 0) + 1;
        }
      }
    }
  }

  // Fallback for background colour from body/html if few explicit element backgrounds existed.
  const hasExplicitBg = bgBins.some((v) => v > 0);
  if (!hasExplicitBg && doc.body) {
    const bodyBg = quantiseCssColour(win.getComputedStyle(doc.body).backgroundColor);
    const htmlBg = quantiseCssColour(win.getComputedStyle(doc.documentElement).backgroundColor);
    if (bodyBg !== null) bgBins[bodyBg] = 1;
    else if (htmlBg !== null) bgBins[htmlBg] = 1;
    else bgBins[26] = 1; // white fallback
  }

  const contextState: CredentialContextState =
    passwordInputs > 0 || otpLikeInputs > 0 || (usernameLikeInputs > 0 && (hasLoginButtonCue || formCount > 0))
      ? "PRESENT"
      : visibleElements >= 3
        ? "ABSENT"
        : "UNKNOWN";

  const missingFeatures: MissingFeatureKey[] = [];
  if (visibleElements < 3) {
    missingFeatures.push("brand_indicators", "logo_cues");
  }
  if (!fgBins.some((v) => v > 0) && !bgBins.some((v) => v > 0)) missingFeatures.push("colour_palette");
  if (!occupancyGrid.some((v) => v > 0)) missingFeatures.push("layout");
  if (!fontSizeBins.some((v) => v > 0)) missingFeatures.push("typography");
  if (contextState === "UNKNOWN") missingFeatures.push("login_context");

  // Measure visible DOM readability without penalising SPAs for hidden drawers/SVG icon paths.
  let rawCoverage: number;
  const simpleRatio =
    totalCandidateCount > 0
      ? Math.min(1, visibleElements / Math.min(totalCandidateCount, MAX_SAMPLED_ELEMENTS))
      : 0;
  if (visibleElements < 3) {
    rawCoverage = 0;
  } else if (visibleElements < 12) {
    rawCoverage = Math.max(0.25 + (visibleElements / 12) * 0.35, visibleElements >= 5 ? simpleRatio : 0);
  } else {
    const visibleDensity = Math.min(1, visibleElements / 40);
    const ratioFloor = Math.min(1, simpleRatio * 1.4);
    rawCoverage = Math.max(0.6 * visibleDensity + 0.4 * ratioFloor, visibleElements >= 20 ? 0.65 : 0.55);
  }
  const framePenalty = skippedFrames > 0 ? Math.max(0.45, 1 - skippedFrames * 0.15) : 1;
  const shadowPenalty = shadowRootsSkipped > 3 ? Math.max(0.5, 1 - shadowRootsSkipped * 0.05) : 1;
  const coverageRatio = Number(
    Math.max(0, Math.min(1, rawCoverage * framePenalty * shadowPenalty)).toFixed(4)
  );

  return {
    schema_version: PROTOCOL_SCHEMA_VERSION,
    feature_schema_version: FEATURE_SCHEMA_VERSION,
    request_id: requestId,
    document_token: documentToken,
    mode: "LIVE_DOM",
    viewport: {
      width: vw,
      height: vh,
      bucket: getViewportBucket(vw),
    },
    brand_indicators: {
      matched_token_ids: matchedTokenCounts,
      title_token_ids: Array.from(titleTokenSet).slice(0, 16),
      heading_token_ids: Array.from(headingTokenSet).slice(0, 16),
      logo_cue_token_ids: Array.from(logoTokenSet).slice(0, 16),
    },
    colour_palette: {
      fg_hist: normaliseBins(fgBins),
      bg_hist: normaliseBins(bgBins),
      accent_hist: normaliseBins(accentBins),
    },
    layout: {
      grid_size: 8,
      occupancy_grid: occupancyGrid.map((v) => Number(v.toFixed(4))),
      category_grid: categoryGrid.map((v) => Number(v.toFixed(4))),
      proportions: {
        header: Number(Math.min(1, headerArea / viewportArea).toFixed(4)),
        logo: Number(Math.min(1, logoArea / viewportArea).toFixed(4)),
        form: Number(Math.min(1, formArea / viewportArea).toFixed(4)),
        button: Number(Math.min(1, buttonArea / viewportArea).toFixed(4)),
        content: Number(Math.min(1, contentArea / viewportArea).toFixed(4)),
      },
    },
    typography: {
      font_size_bins: normaliseBins(fontSizeBins),
      weight_bins: normaliseBins(weightBins),
      family_categories: normaliseBins(familyCategories),
    },
    login_context: {
      password_inputs: Math.min(20, passwordInputs),
      otp_like_inputs: Math.min(20, otpLikeInputs),
      username_like_inputs: Math.min(20, usernameLikeInputs),
      form_count: Math.min(20, formCount),
      submit_button_count: Math.min(20, submitButtonCount),
      has_login_button_cue: hasLoginButtonCue,
      context_state: contextState,
    },
    logo_cues: {
      visible_logo_count: Math.min(20, visibleLogoCount),
      has_header_logo: hasHeaderLogo,
      absent: visibleLogoCount === 0 && logoTokenSet.size === 0,
    },
    quality: {
      coverage_ratio: coverageRatio,
      sampled_elements: sampledElements,
      skipped_frames: skippedFrames,
      shadow_roots_skipped: shadowRootsSkipped,
      freshness,
      missing_features: missingFeatures,
    },
  };
}
