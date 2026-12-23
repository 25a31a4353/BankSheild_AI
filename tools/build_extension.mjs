import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const extDir = path.join(rootDir, "extension");
const distDir = path.join(extDir, "dist");
const warningOutDir = path.join(extDir, "warning");

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(warningOutDir, { recursive: true });

// Content scripts are classic scripts in MV3, so bundle as IIFE.
await esbuild.build({
  entryPoints: {
    content: path.join(extDir, "src", "content.ts"),
  },
  outdir: distDir,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120"],
  sourcemap: false,
  minify: false,
  logLevel: "info",
});

// Service worker (type: module) and extension pages use ESM.
await esbuild.build({
  entryPoints: {
    service_worker: path.join(extDir, "src", "service_worker.ts"),
    warning: path.join(extDir, "src", "warning", "warning.ts"),
    popup: path.join(extDir, "src", "warning", "popup.ts"),
  },
  outdir: distDir,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["chrome120"],
  sourcemap: false,
  minify: false,
  logLevel: "info",
});

for (const fileName of ["warning.html", "popup.html"]) {
  fs.copyFileSync(
    path.join(extDir, "src", "warning", fileName),
    path.join(warningOutDir, fileName)
  );
}

console.log("Extension build complete:", distDir);
