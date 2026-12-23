import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const fixturesDir = path.join(rootDir, "tests", "fixtures");

const ROUTES = {
  "/aurelia/desktop": "aurelia_trust_desktop.html",
  "/aurelia/mobile": "aurelia_trust_mobile.html",
  "/aurelia/dark": "aurelia_trust_dark.html",
  "/aurelia/shifted": "aurelia_trust_shifted.html",
  "/creston/desktop": "creston_savings_desktop.html",
  "/creston/mobile": "creston_savings_mobile.html",
  "/creston/dark": "creston_savings_dark.html",
  "/creston/shifted": "creston_savings_shifted.html",
  "/veridian/desktop": "veridian_commerce_desktop.html",
  "/veridian/mobile": "veridian_commerce_mobile.html",
  "/veridian/dark": "veridian_commerce_dark.html",
  "/veridian/shifted": "veridian_commerce_shifted.html",
  "/mock/impersonation": "mock_impersonation_aurelia.html",
  "/mock/sbi-demo": "mock_sbi_inert.html",
  "/mock/delayed": "delayed_spa_creston.html",
  "/mock/sentinel": "sentinel_privacy_veridian.html",
  "/unrelated": "unrelated_docs.html",
  "/news": "benign_news_mention.html",
};

export function startDemoServer(port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      const boundPort = server.address()?.port ?? 8787;
      if (reqUrl.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        const demoLinks = [
          {
            label: "Genuine Aurelia Trust (Verified Host -> LOW_RISK / OK)",
            url: `http://aurelia-login.localhost:${boundPort}/aurelia/desktop`,
          },
          {
            label: "Fake Aurelia Impersonation (No Bank Name in URL -> HIGH_RISK / Warning)",
            url: `http://portal-x92.localhost:${boundPort}/mock/impersonation`,
          },
          {
            label: "Inert Fake SBI Demo (No Bank Name in URL -> HIGH_RISK / Warning)",
            url: `http://portal-x92.localhost:${boundPort}/mock/sbi-demo`,
          },
          {
            label: "Delayed SPA Fake Creston Savings (Mutation Recheck -> HIGH_RISK)",
            url: `http://delayed-auth.localhost:${boundPort}/mock/delayed`,
          },
          {
            label: "Benign News Mention (No Login Form -> UNVERIFIED, No Alert)",
            url: `http://news-portal.localhost:${boundPort}/news`,
          },
          {
            label: "Unrelated Documentation Page (NO_KNOWN_BANK_MATCH)",
            url: `http://unrelated-notes.localhost:${boundPort}/unrelated`,
          },
        ];
        const items = demoLinks
          .map((d) => `<li style="margin:8px 0;"><a href="${d.url}">${d.label}</a><br/><small style="color:#475569;">${d.url}</small></li>`)
          .join("");
        res.end(`<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;padding:24px;max-width:760px;margin:auto;"><h1>BankShield AI Inert Localhost Test Fixtures</h1><p>Click any link below to test automatic MV3 extension detection on distinct <code>*.localhost</code> hostnames:</p><ul>${items}</ul></body></html>`);
        return;
      }

      const fileName = ROUTES[reqUrl.pathname];
      if (!fileName) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }

      const filePath = path.join(fixturesDir, fileName);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Fixture Missing");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(fs.readFileSync(filePath, "utf-8"));
    });

    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === "object" && addr ? addr.port : port });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("demo_server.mjs")) {
  const port = Number(process.env.DEMO_PORT || 8787);
  startDemoServer(port).then(({ port: boundPort }) => {
    console.log(`BankShield AI inert localhost demo server listening on http://127.0.0.1:${boundPort}`);
    console.log(`Example verified host: http://aurelia-login.localhost:${boundPort}/aurelia/desktop`);
    console.log(`Example mock host (no bank name in URL): http://portal-x92.localhost:${boundPort}/mock/impersonation`);
  });
}
