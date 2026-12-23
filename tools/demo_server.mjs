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
  "/mock/delayed": "delayed_spa_creston.html",
  "/mock/sentinel": "sentinel_privacy_veridian.html",
  "/unrelated": "unrelated_docs.html",
  "/news": "benign_news_mention.html",
};

export function startDemoServer(port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      if (reqUrl.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        const links = Object.keys(ROUTES)
          .map((r) => `<li><a href="${r}">${r}</a></li>`)
          .join("");
        res.end(`<!DOCTYPE html><html><body><h1>BankShield AI Inert Localhost Test Fixtures</h1><ul>${links}</ul></body></html>`);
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
