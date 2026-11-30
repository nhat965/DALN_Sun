import path from "node:path";

import { loadAndNormalizeGroundTruth } from "../packages/ground_truth/index.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..");
const result = loadAndNormalizeGroundTruth({ repoRoot, manifestPath: path.join(repoRoot, "datasets/manifests/perceive-site03-scenario007.json"), authorizedRoot: path.join(repoRoot, "datasets/raw/perceive") });
process.stdout.write(`${JSON.stringify({ source: result.source, summary: result.summary, integrity: result.integrity, capability_matrix: result.capability_matrix, rejections: result.rejections }, null, 2)}\n`);
