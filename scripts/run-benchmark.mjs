import esbuild from "esbuild";
import { spawnSync } from "child_process";
import { mkdirSync } from "fs";

mkdirSync(".test-dist", { recursive: true });
await esbuild.build({
  entryPoints: ["scripts/benchmark.ts"],
  outfile: ".test-dist/benchmark.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  logLevel: "info",
});

const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [".test-dist/benchmark.cjs", ...args], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
