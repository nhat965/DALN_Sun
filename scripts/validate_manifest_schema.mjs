import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateManifestFile } from "../packages/dataset_manifest/index.mjs";

const defaultManifest = "datasets/manifests/perceive-site03-scenario007.json";

export function runSchemaValidation(paths = [defaultManifest]) {
  return paths.map((manifestPath) => {
    try {
      const result = validateManifestFile(manifestPath);
      return {
        manifest: path.normalize(manifestPath),
        ok: result.ok,
        layer: result.layer,
        schema_version: result.schema_version,
        compatibility: result.compatibility,
        errors: result.errors
      };
    } catch (error) {
      return {
        manifest: path.normalize(manifestPath),
        ok: false,
        layer: "structural",
        schema_version: "1.0.0",
        compatibility: "unknown",
        errors: [{ instance_path: "", keyword: "read", message: error.message, params: {} }]
      };
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const paths = process.argv.slice(2);
  const results = runSchemaValidation(paths.length > 0 ? paths : [defaultManifest]);
  const report = {
    ok: results.every((result) => result.ok),
    validation_layer: "structural",
    results
  };
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
