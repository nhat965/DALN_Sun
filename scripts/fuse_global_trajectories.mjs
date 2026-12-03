import path from "node:path";
import { fileURLToPath } from "node:url";
import { runGlobalTrajectoryFusion } from "../packages/global_trajectory_fusion/index.mjs";

function parseArguments(values) {
  const options = { json: false };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") options.json = true;
    else if (value === "--run-name") options.runName = values[++index];
    else if (value === "--evidence-run") options.evidenceRun = values[++index];
    else throw new Error(`Unknown argument '${value}'.`);
  }
  if (!options.runName || !options.evidenceRun) throw new Error("Usage: fuse_global_trajectories.mjs --evidence-run <P1-10 bundle> --run-name <new-run-name> [--json]");
  return options;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const report = await runGlobalTrajectoryFusion({ repoRoot: process.cwd(), evidenceRunPath: path.resolve(options.evidenceRun), runName: options.runName });
    process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : `P2-03 fusion PASS: ${report.run_name}\n${report.artifacts.bundle_manifest}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ code: error.code ?? "FUSION_CLI_FAILED", message: error.message, details: error.details ?? null }, null, 2)}\n`);
    process.exitCode = 1;
  }
}
