import path from "node:path";
import { fileURLToPath } from "node:url";

import { detectPersons } from "../packages/person_detection/index.mjs";
import { runLocalTracking } from "../packages/local_tracking/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json");
const authorizedRoot = path.join(repoRoot, "datasets", "raw", "perceive");

function value(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`${name} requires a value.`);
  return args[index + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const positional = args.filter((item, index) => !item.startsWith("--") && args[index - 1] !== "--run-name");
  const mode = positional[0] ?? "smoke";
  if (!['smoke', 'baseline'].includes(mode)) {
    throw new Error("Usage: node scripts/track_persons.mjs [smoke|baseline] [--run-name NAME] [--json]");
  }
  const runName = value(args, "--run-name")
    ?? `p1-05-${mode}-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
  const selection = mode === "smoke"
    ? { cameraIds: ["C0001056_v2"], start: 0, endExclusive: 10 }
    : { cameraIds: ["C0001055_v4", "C0001056_v2"], start: 0, endExclusive: 100 };
  const detection = await detectPersons({
    manifestPath,
    authorizedRoot,
    repoRoot,
    sensorIds: ["sensor0"],
    stride: 1,
    detectorConfidenceThreshold: 0.1,
    captureVisualizationFrames: 12,
    workerTimeoutMs: 30 * 60_000,
    runName: `${runName}-continuous-detections`,
    ...selection
  });
  const tracking = await runLocalTracking({
    detectionReportPath: detection.report_path,
    repoRoot,
    runName
  });
  if (args.includes("--json")) {
    process.stdout.write(`${JSON.stringify({ detection, tracking }, null, 2)}\n`);
  } else {
    process.stdout.write([
      `P1-05 ${mode} completed`,
      `Frames processed: ${tracking.summary.processed_frames}`,
      `Detections: ${detection.summary.person_detections}`,
      `Local tracks (camera/sensor scoped): ${tracking.summary.local_tracks}`,
      `Track records: ${tracking.summary.track_records}`,
      `Failures: ${tracking.summary.missing_or_failed_frames}`,
      `Report: ${tracking.report_path}`
    ].join("\n") + "\n");
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({
    error_type: error.name,
    code: error.code ?? "LOCAL_TRACKING_CLI_FAILED",
    message: error.message,
    details: error.details ?? null
  }, null, 2)}\n`);
  process.exitCode = 1;
});
