import path from "node:path";
import { fileURLToPath } from "node:url";
import { runMultiCameraAssociation } from "../packages/multi_camera_association/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const runNameIndex = args.indexOf("--run-name");
const runName = runNameIndex >= 0 ? args[runNameIndex + 1] : `p1-08-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;

runMultiCameraAssociation({
  repoRoot,
  trackingReportPath: path.join(repoRoot, "reports/generated/local-tracking/p1-05-baseline-replay-accepted/run-report.json"),
  spatialReportPath: path.join(repoRoot, "reports/generated/perception-geometry/p1-06-baseline-accepted-atomic/run-report.json"),
  appearanceReportPath: path.join(repoRoot, "reports/generated/appearance-reid/p1-07-baseline-accepted-verified/run-report.json"),
  runName,
}).then((report) => {
  if (args.includes("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(`P1-08 completed\nTracklets: ${report.summary.local_tracklets}\nCandidates: ${report.summary.generated_candidates}\nMatched: ${report.summary.matched_candidates}\nAmbiguous: ${report.summary.ambiguous_candidates}\nReport: ${report.report_path}\n`);
}).catch((error) => {
  process.stderr.write(`${JSON.stringify({ error_type: error.name, code: error.code ?? "ASSOCIATION_CLI_FAILED", message: error.message, details: error.details ?? null }, null, 2)}\n`);
  process.exitCode = 1;
});
