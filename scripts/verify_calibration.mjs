import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderCalibrationMarkdown, verifyManifestCalibration } from "../packages/calibration/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const report = verifyManifestCalibration({
  manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
  authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
  repoRoot
});
const outputDir = path.join(repoRoot, "reports", "generated");
fs.mkdirSync(outputDir, { recursive: true });
const jsonPath = path.join(outputDir, "site03-scenario007-calibration.json");
const markdownPath = path.join(outputDir, "site03-scenario007-calibration.md");
fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
fs.writeFileSync(markdownPath, renderCalibrationMarkdown(report));
process.stdout.write(`${JSON.stringify({
  status: report.completion.real_calibration_readiness,
  cameras: report.cameras.length,
  sensors: report.sensors.length,
  max_roundtrip_pixel_error: report.numerical_verification.max_projection_unprojection_roundtrip_pixel_error,
  json_report: path.relative(repoRoot, jsonPath),
  markdown_report: path.relative(repoRoot, markdownPath)
}, null, 2)}\n`);
