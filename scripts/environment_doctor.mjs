import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDoctorReport,
  renderConsole,
  serializeReport
} from "../packages/environment_doctor/index.mjs";

export function parseArguments(args) {
  const options = { scope: "all", json: false, output: null, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--scope") {
      options.scope = args[index + 1];
      index += 1;
    } else if (argument === "--json") {
      options.json = true;
    } else if (argument === "--output") {
      options.output = args[index + 1];
      index += 1;
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  if (!new Set(["core", "video", "ai", "all"]).has(options.scope)) {
    throw new Error(`--scope must be one of core, video, ai, all; received: ${options.scope}`);
  }
  if (options.output === undefined) throw new Error("--output requires a file path.");
  return options;
}

export function helpText() {
  return `Usage: npm run env:doctor -- [options]

Options:
  --scope <core|video|ai|all>  Required dependency scope (default: all)
  --json                       Print machine-readable JSON only
  --output <path>              Also write the JSON report to a file
  --help                       Show this help
`;
}

export function runCli(args, { repoRoot = process.cwd() } = {}) {
  const options = parseArguments(args);
  if (options.help) return { output: helpText(), exitCode: 0, report: null };

  const report = buildDoctorReport({ scope: options.scope, repoRoot });
  const json = serializeReport(report);
  if (options.output) {
    const outputPath = path.resolve(repoRoot, options.output);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, json, "utf8");
  }
  return {
    output: options.json ? json : renderConsole(report),
    exitCode: report.summary.exit_code,
    report
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const result = runCli(process.argv.slice(2));
    process.stdout.write(result.output);
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`Environment doctor error: ${error.message}\n`);
    process.exitCode = 2;
  }
}
