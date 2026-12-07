#!/usr/bin/env node
import path from "node:path";
import { runAnonymousSpatialAnalytics } from "../packages/anonymous_spatial_analytics/index.mjs";

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

const evidence = argument("--evidence-run");
const runName = argument("--run-name");
const zoneConfig = argument("--zone-config");
const json = process.argv.includes("--json");
if (!evidence || !runName) {
  process.stderr.write("Usage: node scripts/extract_spatial_analytics.mjs --evidence-run <path> --run-name <fresh-name> [--zone-config <authorized-json>] [--json]\n");
  process.exitCode = 2;
} else {
  try {
    const report = await runAnonymousSpatialAnalytics({ repoRoot: process.cwd(), evidenceRunPath: path.resolve(evidence), runName, zoneConfigPath: zoneConfig ? path.resolve(zoneConfig) : null });
    process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : `P2-04 analytics ${report.implementation_status}: ${report.run_name}\n${report.artifacts.bundle_manifest}\n`);
  } catch (error) {
    process.stderr.write(`${error.code ?? error.name}: ${error.message}\n`);
    if (json && error.details) process.stderr.write(`${JSON.stringify(error.details, null, 2)}\n`);
    process.exitCode = 1;
  }
}
