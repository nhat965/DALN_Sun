import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAndValidateDataset,
  VALIDATION_SCOPES
} from "../packages/dataset_validation/pipeline.mjs";
import { validatePerceiveSite03Profile } from "../packages/dataset_validation/profiles/perceive_site03.mjs";
import { validatePhysicalaiScene041Profile } from "../packages/dataset_validation/profiles/physicalai_scene041.mjs";
import { renderValidationConsole } from "../packages/dataset_validation/report.mjs";

const defaultManifest = "datasets/manifests/perceive-site03-scenario007.json";

export function parseValidationArguments(args) {
  const options = {
    scope: "semantic",
    authorizedRoot: null,
    profile: null,
    json: false,
    help: false,
    paths: []
  };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--scope") {
      options.scope = args[++index];
    } else if (argument === "--dataset-root") {
      options.authorizedRoot = args[++index];
    } else if (argument === "--profile") {
      options.profile = args[++index];
    } else if (argument === "--json") {
      options.json = true;
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument?.startsWith("-")) {
      throw new Error(`Unknown option: ${argument}`);
    } else {
      options.paths.push(argument);
    }
  }
  if (!VALIDATION_SCOPES.includes(options.scope)) throw new Error(`--scope must be one of ${VALIDATION_SCOPES.join(", ")}.`);
  if (options.authorizedRoot === undefined) throw new Error("--dataset-root requires a path.");
  if (options.profile === undefined) throw new Error("--profile requires a name.");
  if (options.profile && !["perceive-site03", "physicalai-scene041"].includes(options.profile)) throw new Error(`Unsupported profile: ${options.profile}`);
  if (options.profile && options.scope !== "full") throw new Error("Dataset-specific profiles require --scope full.");
  return options;
}

export function validationHelp() {
  return `Usage: node scripts/validate_manifest_schema.mjs [options] [manifest ...]

Options:
  --scope <structural|semantic|physical|full>  Validation scope (default: semantic)
  --dataset-root <path>                       Explicit authorized root for physical/full
  --profile <perceive-site03|physicalai-scene041>                 Dataset-specific profile for full scope
  --json                                      Emit machine-readable JSON
  --help                                      Show this help
`;
}

export function runManifestValidation(args, { workspaceRoot = process.cwd() } = {}) {
  const options = parseValidationArguments(args);
  if (options.help) return { output: validationHelp(), exitCode: 0, reports: [] };
  const paths = options.paths.length > 0 ? options.paths : [defaultManifest];
  const profile = options.profile === "perceive-site03" ? validatePerceiveSite03Profile : options.profile === "physicalai-scene041" ? validatePhysicalaiScene041Profile : null;
  const reports = paths.map((manifestPath) => loadAndValidateDataset(manifestPath, {
    scope: options.scope,
    workspaceRoot,
    authorizedRoot: options.authorizedRoot ? path.resolve(workspaceRoot, options.authorizedRoot) : null,
    profile
  }));
  const exitCode = reports.some((report) => report.summary.exit_code !== 0) ? 1 : 0;
  const output = options.json
    ? `${JSON.stringify({ ok: exitCode === 0, reports }, null, 2)}\n`
    : reports.map(renderValidationConsole).join("\n");
  return { output, exitCode, reports };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const result = runManifestValidation(process.argv.slice(2));
    process.stdout.write(result.output);
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`Dataset validation error: ${error.message}\n`);
    process.exitCode = 2;
  }
}
