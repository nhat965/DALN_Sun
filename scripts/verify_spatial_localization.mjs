import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderSpatialMarkdown, verifyManifestSpatial } from "../packages/spatial_localization/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const report = verifyManifestSpatial({
  manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
  authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"), repoRoot
});
const outputDir = path.join(repoRoot, "reports", "generated");
fs.mkdirSync(outputDir, { recursive: true });
const jsonPath = path.join(outputDir, "site03-scenario007-spatial-localization.json");
const markdownPath = path.join(outputDir, "site03-scenario007-spatial-localization.md");
fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
fs.writeFileSync(markdownPath, renderSpatialMarkdown(report));
process.stdout.write(`${JSON.stringify({ status: report.completion.real_constraint_chain, physical_accuracy: report.completion.physical_accuracy, coverage: report.coverage, json_report: path.relative(repoRoot, jsonPath), markdown_report: path.relative(repoRoot, markdownPath) }, null, 2)}\n`);
