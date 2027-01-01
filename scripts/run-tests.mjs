import esbuild from "esbuild";
import { readdirSync, rmSync } from "fs";
import { spawnSync } from "child_process";

const entries = readdirSync("tests")
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => `tests/${f}`);

if (entries.length === 0) {
  console.error("No test files found in tests/");
  process.exit(1);
}

rmSync(".test-dist", { recursive: true, force: true });
await esbuild.build({
  entryPoints: entries,
  outdir: ".test-dist",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  logLevel: "info",
  // Plugin smoke test runs against a stubbed Obsidian API (see tests/).
  alias: { obsidian: "./tests/obsidian-stub.ts" },
});

const testFiles = readdirSync(".test-dist")
  .filter((f) => f.endsWith(".test.js"))
  .map((f) => `.test-dist/${f}`);
const result = spawnSync(process.execPath, ["--test", ...testFiles], { stdio: "inherit" });
process.exit(result.status ?? 1);
