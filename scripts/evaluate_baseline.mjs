import path from "node:path";
import { fileURLToPath } from "node:url";

import { runEvaluationHarness } from "../packages/evaluation_harness/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const runNameIndex = args.indexOf("--run-name");
const runName = runNameIndex >= 0 ? args[runNameIndex + 1] : `p1-09-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;

runEvaluationHarness({ repoRoot, runName }).then((report) => {
  if (args.includes("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(`P1-09 completed\nImplementation: ${report.implementation_status}\nOperational: ${report.operational_evaluation_status}\nScientific: ${report.scientific_evaluation_status}\nReport: ${report.report_path}\n`);
}).catch((error) => {
  process.stderr.write(`${JSON.stringify({ error_type: error.name, code: error.code ?? "EVALUATION_CLI_FAILED", message: error.message, details: error.details ?? null }, null, 2)}\n`);
  process.exitCode = 1;
});
