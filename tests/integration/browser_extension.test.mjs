import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDemoServer } from "../../tools/demo_server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");
const extPath = path.join(rootDir, "extension");
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BROWSER_PATH = fs.existsSync(EDGE_PATH) ? EDGE_PATH : CHROME_PATH;

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const data = JSON.parse(String(ev.data));
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(JSON.stringify(data.error)));
        else resolve(data.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function getTargets(debugPort) {
  const resp = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  return resp.json();
}

async function waitForTarget(debugPort, predicate, timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const targets = await getTargets(debugPort);
      const match = targets.find(predicate);
      if (match) return match;
    } catch {
      // Wait for Chrome CDP.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for Chrome target");
}

async function waitForTabState(swCdp, expectedPredicate, timeoutMs = 8000) {
  const start = Date.now();
  let lastSession = {};
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    const evalRes = await swCdp.send("Runtime.evaluate", {
      expression: `chrome.storage.session.get(null).then((d) => JSON.stringify(d))`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalRes?.exceptionDetails) {
      lastErr = evalRes.exceptionDetails;
    }
    const rawVal = evalRes?.result?.value;
    const allSession =
      typeof rawVal === "string"
        ? JSON.parse(rawVal)
        : rawVal && typeof rawVal === "object"
          ? rawVal
          : {};
    lastSession = allSession;
    const states = Object.values(allSession).filter(
      (v) => v && typeof v === "object" && v.result && v.result.verdict
    );
    const hit = states.find(expectedPredicate);
    if (hit) return { hit, allSession };
    await new Promise((r) => setTimeout(r, 150));
  }
  const tabsDebug = await swCdp.send("Runtime.evaluate", {
    expression: `chrome.tabs.query({}).then((ts) => JSON.stringify(ts.map((t) => ({id:t.id, url:t.url, status:t.status}))))`,
    awaitPromise: true,
    returnByValue: true,
  });
  throw new Error(
    `Timed out waiting for expected TabScanState; last=${JSON.stringify(lastSession)} err=${JSON.stringify(lastErr)} tabs=${tabsDebug?.result?.value}`
  );
}

async function runIntegrationSuite() {
  const { server, port } = await startDemoServer(0);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bs_mv3_int_"));
  const debugPort = 19400 + Math.floor(Math.random() * 500);

  const chrome = spawn(
    BROWSER_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      `--disable-extensions-except=${extPath}`,
      `--load-extension=${extPath}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  const evidence = [];
  let pageCdp;
  let swCdp;

  try {
    const swTarget = await waitForTarget(
      debugPort,
      (t) => t.type === "service_worker" && t.url.endsWith("/dist/service_worker.js")
    );
    const pageTarget = await waitForTarget(
      debugPort,
      (t) => t.type === "page" && t.url === "about:blank"
    );

    swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
    pageCdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await Promise.all([swCdp.connect(), pageCdp.connect()]);
    await pageCdp.send("Page.enable");
    await swCdp.send("Runtime.enable");

    // 1. T08: Restricted/non-HTTP(S) page -> NOT_SCANNED
    await pageCdp.send("Page.navigate", { url: "edge://version" });
    const blankCheck = await waitForTabState(
      swCdp,
      (s) => s.result.verdict === "NOT_SCANNED"
    );
    assert.equal(blankCheck.hit.result.verdict, "NOT_SCANNED");
    evidence.push({ test: "T08_NOT_SCANNED_ABOUT_BLANK", verdict: blankCheck.hit.result.verdict });

    // 2. T01 / T02: Genuine Aurelia Trust page on verified host -> automatic LOW_RISK
    await pageCdp.send("Page.navigate", {
      url: `http://aurelia-login.localhost:${port}/aurelia/desktop`,
    });
    const t02 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "aurelia-login.localhost" && s.result.verdict === "LOW_RISK"
    );
    assert.equal(t02.hit.result.brand_id, "aurelia_trust");
    assert.equal(t02.hit.result.domain_status, "MATCH");
    assert.equal(t02.hit.result.early_exit, true);
    evidence.push({
      test: "T01_T02_GENUINE_AURELIA",
      verdict: t02.hit.result.verdict,
      brand_id: t02.hit.result.brand_id,
      similarity: t02.hit.result.visual_similarity,
      elapsed_ms: t02.hit.result.elapsed_ms,
    });

    // 3. T03: Controlled mock impersonation on unrelated host WITHOUT bank name -> HIGH_RISK + extension warning page
    await pageCdp.send("Page.navigate", {
      url: `http://portal-x92.localhost:${port}/mock/impersonation`,
    });
    const t03 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "portal-x92.localhost" && s.result.verdict === "HIGH_RISK"
    );
    assert.equal(t03.hit.result.brand_id, "aurelia_trust");
    assert.equal(t03.hit.result.domain_status, "MISMATCH");
    assert.equal(t03.hit.result.credential_context, "PRESENT");
    assert.equal(t03.hit.warned, true);

    const warningTarget = await waitForTarget(
      debugPort,
      (t) => t.type === "page" && t.url.includes("warning/warning.html")
    );
    assert.ok(warningTarget.url.includes("warning/warning.html"));
    evidence.push({
      test: "T03_MOCK_IMPERSONATION_NO_BANK_URL",
      verdict: t03.hit.result.verdict,
      brand_id: t03.hit.result.brand_id,
      domain_status: t03.hit.result.domain_status,
      similarity: t03.hit.result.visual_similarity,
      warning_opened: true,
      elapsed_ms: t03.hit.result.elapsed_ms,
    });

    // 3b. Inert SBI mock on unrelated host without bank name -> HIGH_RISK for sbi
    await pageCdp.send("Page.navigate", {
      url: `http://portal-x92.localhost:${port}/mock/sbi-demo`,
    });
    const t03b = await waitForTabState(
      swCdp,
      (s) =>
        s.canonicalHost === "portal-x92.localhost" &&
        s.result.brand_id === "sbi" &&
        s.result.verdict === "HIGH_RISK"
    );
    assert.equal(t03b.hit.result.brand_id, "sbi");
    assert.equal(t03b.hit.result.domain_status, "MISMATCH");
    evidence.push({
      test: "T03B_MOCK_SBI_NO_BANK_URL",
      verdict: t03b.hit.result.verdict,
      brand_id: t03b.hit.result.brand_id,
      similarity: t03b.hit.result.visual_similarity,
      elapsed_ms: t03b.hit.result.elapsed_ms,
    });

    // 4. T05: Benign news mention (no login form) -> NOT HIGH_RISK
    await pageCdp.send("Page.navigate", {
      url: `http://news-portal.localhost:${port}/news`,
    });
    const t05 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "news-portal.localhost" && s.result.verdict !== "HIGH_RISK"
    );
    assert.notEqual(t05.hit.result.verdict, "HIGH_RISK");
    evidence.push({
      test: "T05_BENIGN_NEWS_MENTION",
      verdict: t05.hit.result.verdict,
      brand_id: t05.hit.result.brand_id,
    });

    // 5. T06 / FR-08: Delayed SPA login form -> re-evaluates after mutation/recheck and detects HIGH_RISK
    await pageCdp.send("Page.navigate", {
      url: `http://delayed-auth.localhost:${port}/mock/delayed`,
    });
    const t06 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "delayed-auth.localhost" && s.result.verdict === "HIGH_RISK"
    );
    assert.equal(t06.hit.result.brand_id, "creston_savings");
    evidence.push({
      test: "T06_DELAYED_SPA_MUTATION_RECHECK",
      verdict: t06.hit.result.verdict,
      brand_id: t06.hit.result.brand_id,
      dynamic_status: t06.hit.result.dynamic_status,
      elapsed_ms: t06.hit.result.elapsed_ms,
    });

    // 6. T09 / FR-14: Sentinel values in input fields must NEVER appear in session state or serialized payloads
    await pageCdp.send("Page.navigate", {
      url: `http://privacy-check.localhost:${port}/mock/sentinel`,
    });
    const t09 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "privacy-check.localhost" && s.result.verdict === "HIGH_RISK"
    );
    const serialized = JSON.stringify(t09.allSession);
    for (const sentinel of ["SENTINEL_USER_991", "SENTINEL_PASS_882", "SENTINEL_OTP_773"]) {
      assert.equal(serialized.includes(sentinel), false, `Sentinel leaked: ${sentinel}`);
    }
    evidence.push({
      test: "T09_SENTINEL_PRIVACY_VERIFICATION",
      verdict: t09.hit.result.verdict,
      sentinels_present_in_state: false,
    });

    // 7. T07: Navigation mid-scan / subsequent navigation replaces active tab state cleanly
    await pageCdp.send("Page.navigate", {
      url: `http://unrelated-notes.localhost:${port}/unrelated`,
    });
    const t07 = await waitForTabState(
      swCdp,
      (s) => s.canonicalHost === "unrelated-notes.localhost" && s.result.verdict === "NO_KNOWN_BANK_MATCH"
    );
    assert.equal(t07.hit.result.verdict, "NO_KNOWN_BANK_MATCH");
    evidence.push({
      test: "T07_NAVIGATION_STATE_REPLACEMENT",
      verdict: t07.hit.result.verdict,
    });

    const outPayload = {
      ok: true,
      browser_binary: path.basename(BROWSER_PATH),
      tests_passed: evidence.length,
      evidence,
    };
    fs.mkdirSync(path.join(rootDir, "evidence"), { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, "evidence", "browser_integration_results.json"),
      JSON.stringify(outPayload, null, 2)
    );
    console.log(JSON.stringify(outPayload, null, 2));
  } finally {
    pageCdp?.close();
    swCdp?.close();
    chrome.kill();
    server.close();
    setTimeout(() => {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }, 500);
  }
}

runIntegrationSuite().catch((err) => {
  console.error("Browser integration test failed:", err);
  process.exit(1);
});
