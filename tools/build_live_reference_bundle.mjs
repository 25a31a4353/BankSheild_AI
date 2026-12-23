import { spawn } from "node:child_process";
import esbuild from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDemoServer } from "./demo_server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

// Bundle helper functions from engine so we compute exact hashes, checksums, and DOM descriptors.
const builtEngine = await esbuild.build({
  stdin: {
    contents: `
      export { extractDomFeatureDescriptor, DEFAULT_BRAND_VOCABULARY } from "./extension/src/engine/dom_extractor";
      export { computeSyntheticLayoutPHash } from "./extension/src/engine/layout_hash";
      export { computeBundleChecksum } from "./extension/src/engine/reference_cache";
      export { PROTOCOL_SCHEMA_VERSION, FEATURE_SCHEMA_VERSION } from "./extension/src/engine/schemas";
    `,
    resolveDir: rootDir,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  write: false,
  platform: "neutral",
});
const tempModPath = path.join(os.tmpdir(), `bankshield_ref_helper_${Date.now()}.mjs`);
fs.writeFileSync(tempModPath, builtEngine.outputFiles[0].text, "utf-8");
const engineMod = await import(`file://${tempModPath.replace(/\\/g, "/")}`);

// Bundle browser-side DOM extractor snippet for CDP evaluation.
const extractorBundle = await esbuild.build({
  stdin: {
    contents: `
      import { extractDomFeatureDescriptor, DEFAULT_BRAND_VOCABULARY } from "./extension/src/engine/dom_extractor";
      window.__bankshieldExtract = (reqId, docTok) => extractDomFeatureDescriptor({
        doc: document,
        win: window,
        requestId: reqId,
        documentToken: docTok,
        freshness: "INITIAL",
        brandVocabulary: DEFAULT_BRAND_VOCABULARY,
      });
    `,
    resolveDir: rootDir,
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  write: false,
  platform: "browser",
});
const extractorScript = extractorBundle.outputFiles[0].text;

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const { server, port } = await startDemoServer(0);
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bs_ref_chrome_"));

function findFreeDebugPort() {
  return 19222 + Math.floor(Math.random() * 1000);
}

const debugPort = findFreeDebugPort();
const chrome = spawn(
  CHROME_PATH,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ],
  { stdio: "ignore" }
);

async function waitForCdp(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (resp.ok) {
        const targets = await resp.json();
        const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (pageTarget) return pageTarget.webSocketDebuggerUrl;
      }
    } catch {
      // Wait for Chrome startup.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for Chrome CDP endpoint");
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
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
      } else if (data.method) {
        this.events.push(data);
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

const REFERENCE_SPECS = [
  { reference_id: "aurelia_trust_desktop_ref", brand_id: "aurelia_trust", display_name: "Aurelia Trust Bank (Synthetic Test)", alias_token_ids: ["aurelia_trust"], host: "aurelia-login.localhost", route: "/aurelia/desktop", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop" },
  { reference_id: "aurelia_trust_mobile_ref", brand_id: "aurelia_trust", display_name: "Aurelia Trust Bank (Synthetic Test)", alias_token_ids: ["aurelia_trust"], host: "aurelia-login.localhost", route: "/aurelia/mobile", width: 412, height: 820, theme: "light", viewport_bucket: "mobile" },
  { reference_id: "aurelia_trust_dark_ref", brand_id: "aurelia_trust", display_name: "Aurelia Trust Bank (Synthetic Test)", alias_token_ids: ["aurelia_trust"], host: "aurelia-login.localhost", route: "/aurelia/dark", width: 1280, height: 720, theme: "dark", viewport_bucket: "desktop" },

  { reference_id: "creston_savings_desktop_ref", brand_id: "creston_savings", display_name: "Creston Savings Bank (Synthetic Test)", alias_token_ids: ["creston_savings"], host: "creston-online.localhost", route: "/creston/desktop", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop" },
  { reference_id: "creston_savings_mobile_ref", brand_id: "creston_savings", display_name: "Creston Savings Bank (Synthetic Test)", alias_token_ids: ["creston_savings"], host: "creston-online.localhost", route: "/creston/mobile", width: 412, height: 820, theme: "light", viewport_bucket: "mobile" },
  { reference_id: "creston_savings_dark_ref", brand_id: "creston_savings", display_name: "Creston Savings Bank (Synthetic Test)", alias_token_ids: ["creston_savings"], host: "creston-online.localhost", route: "/creston/dark", width: 1280, height: 720, theme: "dark", viewport_bucket: "desktop" },

  { reference_id: "veridian_commerce_desktop_ref", brand_id: "veridian_commerce", display_name: "Veridian Commerce Bank (Synthetic Test)", alias_token_ids: ["veridian_commerce"], host: "veridian-net.localhost", route: "/veridian/desktop", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop" },
  { reference_id: "veridian_commerce_mobile_ref", brand_id: "veridian_commerce", display_name: "Veridian Commerce Bank (Synthetic Test)", alias_token_ids: ["veridian_commerce"], host: "veridian-net.localhost", route: "/veridian/mobile", width: 412, height: 820, theme: "light", viewport_bucket: "mobile" },
  { reference_id: "veridian_commerce_dark_ref", brand_id: "veridian_commerce", display_name: "Veridian Commerce Bank (Synthetic Test)", alias_token_ids: ["veridian_commerce"], host: "veridian-net.localhost", route: "/veridian/dark", width: 1280, height: 720, theme: "dark", viewport_bucket: "desktop" },
];

const PUBLIC_BANK_SPECS = [
  { reference_id: "sbi_corp_desktop_ref", brand_id: "sbi", display_name: "State Bank of India (SBI)", alias_token_ids: ["sbi"], url: "https://corp.sbi.bank.in/corptp/login.htm", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop", waitMs: 3000 },
  { reference_id: "sbi_corp_mobile_ref", brand_id: "sbi", display_name: "State Bank of India (SBI)", alias_token_ids: ["sbi"], url: "https://corp.sbi.bank.in/corptp/login.htm", width: 412, height: 820, theme: "light", viewport_bucket: "mobile", waitMs: 3000 },
  { reference_id: "sbi_yono_desktop_ref", brand_id: "sbi", display_name: "State Bank of India (SBI)", alias_token_ids: ["sbi"], url: "https://yonoretail.sbi.bank.in/registration/welcome", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop", waitMs: 3000 },
  { reference_id: "icici_retail_desktop_ref", brand_id: "icici", display_name: "ICICI Bank", alias_token_ids: ["icici"], url: "https://retailnetbanking.icici.bank.in/login-page", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop", waitMs: 4500 },
  { reference_id: "icici_retail_mobile_ref", brand_id: "icici", display_name: "ICICI Bank", alias_token_ids: ["icici"], url: "https://retailnetbanking.icici.bank.in/login-page", width: 412, height: 820, theme: "light", viewport_bucket: "mobile", waitMs: 4500 },
  { reference_id: "sahyog_bharat_sim_desktop_ref", brand_id: "sahyog_bharat_sim", display_name: "Sahyog Bharat Digital Bank (Simulation Testbed)", alias_token_ids: ["sahyog_bharat_sim"], namespace: "synthetic_test", url: "https://a-fake-banking-url-for-phishing-detection-khzsipd64tdsx7ujutqk.streamlit.app/", width: 1280, height: 720, theme: "light", viewport_bucket: "desktop", waitForSrcdocPw: true },
];

try {
  const wsUrl = await waitForCdp();
  const cdp = new CdpClient(wsUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  const records = [];
  for (const spec of REFERENCE_SPECS) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: spec.width,
      height: spec.height,
      deviceScaleFactor: 1,
      mobile: spec.viewport_bucket === "mobile",
    });

    const url = `http://${spec.host}:${port}${spec.route}`;
    await cdp.send("Page.navigate", { url });
    await new Promise((r) => setTimeout(r, 250));
    await cdp.send("Runtime.evaluate", { expression: extractorScript });
    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `JSON.stringify(window.__bankshieldExtract("${spec.reference_id}", "ref_doc"))`,
      returnByValue: true,
    });
    const descriptor = JSON.parse(evalRes.result.value);
    const layoutHash = engineMod.computeSyntheticLayoutPHash(descriptor);

    records.push({
      reference_id: spec.reference_id,
      brand_id: spec.brand_id,
      display_name: spec.display_name,
      alias_token_ids: spec.alias_token_ids,
      namespace: "synthetic_test",
      viewport_bucket: spec.viewport_bucket,
      theme: spec.theme,
      language: "en",
      source_provenance: `chrome_dom_extract:${spec.route}`,
      verified_at: "2026-12-23",
      layout_hash: layoutHash,
      live_descriptor: descriptor,
    });
  }

  for (const spec of PUBLIC_BANK_SPECS) {
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: spec.width,
        height: spec.height,
        deviceScaleFactor: 1,
        mobile: spec.viewport_bucket === "mobile",
      });
      await cdp.send("Page.navigate", { url: spec.url });
      if (spec.waitForSrcdocPw) {
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const readyRes = await cdp.send("Runtime.evaluate", {
            expression: `(() => { try { const f1 = document.querySelector('iframe[src*="/~/+/"]'); const f2 = f1?.contentDocument?.querySelector('iframe[srcdoc]'); return f2?.contentDocument?.querySelectorAll('input[type="password"]').length || 0; } catch { return 0; } })()`,
            returnByValue: true,
          });
          if ((readyRes?.result?.value || 0) > 0) break;
        }
      } else {
        await new Promise((r) => setTimeout(r, spec.waitMs ?? 3000));
      }
      await cdp.send("Runtime.evaluate", { expression: extractorScript });
      const evalRes = await cdp.send("Runtime.evaluate", {
        expression: `JSON.stringify(window.__bankshieldExtract("${spec.reference_id}", "ref_doc"))`,
        returnByValue: true,
      });
      const descriptor = JSON.parse(evalRes.result.value);
      const layoutHash = engineMod.computeSyntheticLayoutPHash(descriptor);
      records.push({
        reference_id: spec.reference_id,
        brand_id: spec.brand_id,
        display_name: spec.display_name,
        alias_token_ids: spec.alias_token_ids,
        namespace: spec.namespace ?? "official_verified",
        viewport_bucket: spec.viewport_bucket,
        theme: spec.theme,
        language: "en",
        source_provenance: `chrome_public_pre_entry:${spec.url}`,
        verified_at: "2026-12-23",
        layout_hash: layoutHash,
        live_descriptor: descriptor,
      });
    } catch (err) {
      console.warn(`Skipped public bank ref ${spec.reference_id}:`, err?.message ?? err);
    }
  }

  const bundleChecksum = engineMod.computeBundleChecksum(records);
  const manifest = {
    schema_version: engineMod.PROTOCOL_SCHEMA_VERSION,
    feature_schema_version: engineMod.FEATURE_SCHEMA_VERSION,
    index_version: "live-hybrid-1.1.0",
    generated_at: new Date().toISOString(),
    namespace: "synthetic_test",
    bundle_checksum: bundleChecksum,
    brand_vocabulary: engineMod.DEFAULT_BRAND_VOCABULARY,
    domain_policies: {
      aurelia_trust: {
        approved_hosts: ["aurelia-login.localhost", "auth.aurelia-trust.test"],
        allowed_subdomain_roots: ["aurelia-trust.test"],
        official_evidence: "Synthetic test-namespace policy (not a real bank).",
        verified_at: "2026-12-23",
      },
      creston_savings: {
        approved_hosts: ["creston-online.localhost", "portal.creston-savings.test"],
        allowed_subdomain_roots: ["creston-savings.test"],
        official_evidence: "Synthetic test-namespace policy (not a real bank).",
        verified_at: "2026-12-23",
      },
      veridian_commerce: {
        approved_hosts: ["veridian-net.localhost", "login.veridian-commerce.test"],
        allowed_subdomain_roots: ["veridian-commerce.test"],
        official_evidence: "Synthetic test-namespace policy (not a real bank).",
        verified_at: "2026-12-23",
      },
      sbi: {
        approved_hosts: [
          "corp.sbi.bank.in",
          "yonoretail.sbi.bank.in",
          "yonobusiness.sbi.bank.in",
          "retail.onlinesbi.sbi",
          "onlinesbi.sbi",
        ],
        allowed_subdomain_roots: ["sbi.bank.in", "onlinesbi.sbi"],
        official_evidence: "Verified public pre-entry SBI login pages observed 2026-12-23.",
        verified_at: "2026-12-23",
      },
      icici: {
        approved_hosts: [
          "retailnetbanking.icici.bank.in",
          "infinity.icicibank.com",
          "www.icicibank.com",
          "icicibank.com",
        ],
        allowed_subdomain_roots: ["icici.bank.in", "icicibank.com"],
        official_evidence: "Verified public pre-entry ICICI Bank login page observed 2026-12-23.",
        verified_at: "2026-12-23",
      },
      sahyog_bharat_sim: {
        approved_hosts: ["portal.sahyogbank-sim.test"],
        allowed_subdomain_roots: ["sahyogbank-sim.test"],
        official_evidence: "Canonical testbed domain declared inside user-provided research simulation (not streamlit.app).",
        verified_at: "2026-12-23",
      },
    },
    descriptor_count: records.length,
  };

  const refDir = path.join(rootDir, "extension", "reference_data");
  fs.mkdirSync(refDir, { recursive: true });
  fs.writeFileSync(path.join(refDir, "reference_manifest.json"), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(refDir, "live_descriptors.json"), JSON.stringify(records, null, 2));

  console.log(
    JSON.stringify({
      ok: true,
      index_version: manifest.index_version,
      descriptor_count: records.length,
      bundle_checksum: bundleChecksum,
    })
  );
  cdp.close();
} finally {
  chrome.kill();
  server.close();
  fs.rmSync(tempModPath, { force: true });
  setTimeout(() => {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }, 500);
}
