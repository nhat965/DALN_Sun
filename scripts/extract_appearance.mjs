import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAppearanceReid } from "../packages/appearance_reid/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const positional = args.filter((item, index) => !item.startsWith("--") && args[index - 1] !== "--run-name");
const mode = positional[0] ?? "smoke";
if (!["smoke", "baseline"].includes(mode)) throw new Error("Usage: extract_appearance.mjs [smoke|baseline] [--run-name NAME] [--json]");
const runNameIndex = args.indexOf("--run-name");
const runName = runNameIndex >= 0 ? args[runNameIndex + 1] : `p1-07-${mode}-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;

runAppearanceReid({
  repoRoot,
  trackingReportPath: path.join(repoRoot, "reports", "generated", "local-tracking", "p1-05-baseline-replay-accepted", "run-report.json"),
  spatialReportPath: path.join(repoRoot, "reports", "generated", "perception-geometry", "p1-06-baseline-accepted-atomic", "run-report.json"),
  runName,
  maxEligibleRecords: mode === "smoke" ? 8 : null,
}).then((report) => {
  if (args.includes("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(`P1-07 ${mode} completed\nValid embeddings: ${report.summary.valid_embeddings}\nIneligible: ${report.summary.ineligible}\nFailures: ${report.summary.processing_failures}\nReport: ${report.report_path}\n`);
}).catch((error) => {
  process.stderr.write(`${JSON.stringify({ error_type: error.name, code: error.code ?? "APPEARANCE_REID_CLI_FAILED", message: error.message, details: error.details ?? null }, null, 2)}\n`);
  process.exitCode = 1;
});
