import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runVerticalSlice } from "../packages/vertical_slice/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function option(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`${name} requires a value.`);
  return args[index + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const allowed = new Set(["--run-name", "--json"]);
  for (let index = 0; index < args.length; index += 1) {
    if (!args[index].startsWith("--")) continue;
    if (!allowed.has(args[index])) throw new Error(`Unknown argument: ${args[index]}`);
    if (args[index] === "--run-name") index += 1;
  }
  const runName = option(args, "--run-name") ?? `p1-10-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
  const portablePython = path.join(repoRoot, ".tools", "python-embed", "python.exe");
  if (!process.env.SMARTSTORE_PYTHON && fs.existsSync(portablePython)) process.env.SMARTSTORE_PYTHON = portablePython;
  if (!process.env.SMARTSTORE_USE_PROJECT_TOOLS) process.env.SMARTSTORE_USE_PROJECT_TOOLS = "1";
  const result = await runVerticalSlice({ repoRoot, runName, env: process.env });
  if (args.includes("--json")) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`P1-10 vertical slice PASS\nReport: ${result.report_path}\nScientific status: ${result.scientific_evaluation_status}\n`);
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error_type: error.name, code: error.code ?? "VERTICAL_SLICE_CLI_FAILED", message: error.message, details: error.details ?? null }, null, 2)}\n`);
  process.exitCode = 1;
});
