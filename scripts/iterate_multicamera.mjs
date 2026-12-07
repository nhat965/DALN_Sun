import path from "node:path";
import { fileURLToPath } from "node:url";
import { iterateManifestFrames } from "../packages/multi_camera_iterator/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const report = iterateManifestFrames({
  repoRoot,
  manifestPath: path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"),
  authorizedRoot: path.join(repoRoot, "datasets/raw/perceive"),
  start: 0,
  endExclusive: Number(process.argv[2] ?? 3),
  stride: 1,
});
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
