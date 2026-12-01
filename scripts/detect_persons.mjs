import path from "node:path";
import { fileURLToPath } from "node:url";

import { detectPersons } from "../packages/person_detection/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json");
const authorizedRoot = path.join(repoRoot, "datasets/raw/perceive");
const cameras = [
  "C0001020_v1", "C0001025_v1", "C0001029_v2",
  "C0001053_v5", "C0001055_v4", "C0001056_v2"
];

function usage() {
  return "Usage: node scripts/detect_persons.mjs [smoke|baseline] [--run-name NAME] [--json]";
}

function argumentValue(args, name) {
  const index = args.indexOf(name);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`${name} requires a value.`);
  return args[index + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const positional = args.filter((value, index) =>
    !value.startsWith("--") && args[index - 1] !== "--run-name"
  );
  const unknown = args.filter((value) => value.startsWith("--") && !["--run-name", "--json"].includes(value));
  if (positional.length > 1 || unknown.length) throw new Error(usage());
  const mode = positional[0] ?? "smoke";
  if (!['smoke', 'baseline'].includes(mode)) throw new Error(usage());
  const runName = argumentValue(args, "--run-name")
    ?? `p1-04-${mode}-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`;
  const options = mode === "smoke"
    ? { cameraIds: [cameras[0]], start: 0, endExclusive: 1, stride: 1 }
    : { cameraIds: cameras, start: 0, endExclusive: 401, stride: 100 };
  const report = await detectPersons({
    manifestPath,
    authorizedRoot,
    repoRoot,
    sensorIds: ["sensor0"],
    runName,
    ...options
  });
  if (args.includes("--json")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write([
      `P1-04 ${mode} completed`,
      `Experiment: ${report.experiment_id}`,
      `Processed: ${report.summary.processed_observations}`,
      `Detections: ${report.summary.person_detections}`,
      `Failures: ${report.summary.failed_observations}`,
      `Report: ${report.report_path}`
    ].join("\n") + "\n");
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({
    error_type: error.name,
    code: error.code ?? "PERSON_DETECTION_CLI_FAILED",
    message: error.message,
    details: error.details ?? null
  }, null, 2)}\n`);
  process.exitCode = 1;
});
