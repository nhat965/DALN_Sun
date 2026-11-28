import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateDatasetDocument } from "../packages/dataset_validation/pipeline.mjs";
import { validatePerceiveSite03Profile } from "../packages/dataset_validation/profiles/perceive_site03.mjs";

const defaultManifest = "datasets/manifests/perceive-site03-scenario007.json";

export function validateDataset(manifestPath = defaultManifest) {
  const workspace = process.cwd();
  const absoluteManifest = path.resolve(workspace, manifestPath);
  const document = JSON.parse(fs.readFileSync(absoluteManifest, "utf8"));
  const report = validateDatasetDocument(document, {
    scope: "full",
    workspaceRoot: workspace,
    manifestPath: absoluteManifest,
    authorizedRoot: path.resolve(workspace, "datasets/raw/perceive"),
    profile: validatePerceiveSite03Profile
  });
  const checks = report.issues.map((item) => ({
    code: item.code,
    ok: !["FAIL", "BLOCKED", "NOT EVALUATED"].includes(item.severity),
    message: item.message,
    severity: item.severity,
    layer: item.layer
  }));
  return {
    ok: report.summary.exit_code === 0,
    dataset_id: report.normalized_manifest?.dataset?.dataset_id,
    site_id: report.normalized_manifest?.site?.site_id,
    session_id: report.normalized_manifest?.site?.recording_session_id,
    checks,
    report
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const result = validateDataset(process.argv[2]);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 2;
  }
}
