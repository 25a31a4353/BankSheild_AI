import esbuild from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outFile = path.join(os.tmpdir(), `bankshield_unit_tests_${Date.now()}.mjs`);

await esbuild.build({
  entryPoints: [path.join(rootDir, "tests", "unit", "engine.test.ts")],
  outfile: outFile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: ["node22"],
});

const res = spawnSync(process.execPath, ["--test", outFile], {
  cwd: rootDir,
  stdio: "inherit",
});

fs.rmSync(outFile, { force: true });
process.exit(res.status ?? 1);
