import esbuild from "esbuild";
import { spawnSync } from "child_process";
import { mkdirSync } from "fs";

mkdirSync(".test-dist", { recursive: true });
await esbuild.build({
  entryPoints: ["scripts/evaluate.ts"],
  outfile: ".test-dist/evaluate.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  logLevel: "info",
});

const result = spawnSync(process.execPath, [".test-dist/evaluate.cjs"], { stdio: "inherit" });
process.exit(result.status ?? 1);
