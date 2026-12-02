import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  STATUS,
  buildDoctorReport,
  commandCheck,
  discoverExecutable,
  ffmpegDiscoveries,
  runProcess,
  serializeReport,
  summarizeChecks
} from "../packages/environment_doctor/index.mjs";
import { parseArguments } from "../scripts/environment_doctor.mjs";

function withTempDirectory(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore doctor-"));
  try {
    return callback(directory);
  } finally {
    const resolved = path.resolve(directory);
    if (resolved.startsWith(`${path.resolve(os.tmpdir())}${path.sep}`)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}

test("discovers an explicit executable in a path with spaces and Unicode", () => {
  withTempDirectory((root) => {
    const directory = path.join(root, "công cụ thử nghiệm");
    fs.mkdirSync(directory, { recursive: true });
    const executable = path.join(directory, process.platform === "win32" ? "demo.exe" : "demo");
    fs.writeFileSync(executable, "synthetic executable fixture", "utf8");
    const result = discoverExecutable({
      name: "demo",
      explicitCandidates: [{ value: executable, source: "unit fixture" }],
      pathValue: "",
      platform: process.platform
    });
    assert.equal(result.path, path.resolve(executable));
    assert.equal(result.source, "unit fixture");
  });
});

test("returns null for a missing executable and invalid explicit path", () => {
  const result = discoverExecutable({
    name: "definitely-missing-smartstore-tool",
    explicitCandidates: [{ value: "Z:\\invalid path\\missing.exe", source: "invalid" }],
    pathValue: "",
    platform: "win32"
  });
  assert.equal(result, null);
});

test("FFmpeg directory configuration takes priority over PATH", () => {
  withTempDirectory((root) => {
    const configured = path.join(root, "configured công cụ");
    const pathDirectory = path.join(root, "path tools");
    fs.mkdirSync(configured, { recursive: true });
    fs.mkdirSync(pathDirectory, { recursive: true });
    const suffix = process.platform === "win32" ? ".exe" : "";
    for (const name of ["ffmpeg", "ffprobe"]) {
      fs.writeFileSync(path.join(configured, `${name}${suffix}`), "configured fixture", "utf8");
      fs.writeFileSync(path.join(pathDirectory, `${name}${suffix}`), "PATH fixture", "utf8");
    }
    const discoveries = ffmpegDiscoveries({
      env: { SMARTSTORE_FFMPEG_DIR: configured, PATH: pathDirectory },
      repoRoot: root,
      platform: process.platform
    });
    assert.equal(discoveries.ffmpeg.source, "SMARTSTORE_FFMPEG_DIR");
    assert.equal(discoveries.ffprobe.source, "SMARTSTORE_FFMPEG_DIR");
  });
});

test("reports a working required command as PASS", () => {
  const check = commandCheck({
    component: "fixture",
    category: "A. Repository core",
    required: true,
    discovery: { path: "fixture.exe", source: "mock" },
    remediation: "none",
    runner: () => ({ ok: true, exitCode: 0, stdout: "fixture 1.2.3", stderr: "", error: null })
  });
  assert.equal(check.status, STATUS.PASS);
  assert.equal(check.version, "fixture 1.2.3");
});

test("reports version-command failure as FAIL for required tools", () => {
  const check = commandCheck({
    component: "broken",
    category: "A. Repository core",
    required: true,
    discovery: { path: "broken.exe", source: "mock" },
    remediation: "repair it",
    runner: () => ({ ok: false, exitCode: 7, stdout: "", stderr: "boom", error: null })
  });
  assert.equal(check.status, STATUS.FAIL);
  assert.match(check.error, /boom/);
});

test("reports an unsupported version as FAIL for a required tool", () => {
  const check = commandCheck({
    component: "node",
    category: "A. Repository core",
    required: true,
    discovery: { path: "node.exe", source: "mock" },
    remediation: "install a supported version",
    runner: () => ({ ok: true, exitCode: 0, stdout: "v18.20.0", stderr: "", error: null }),
    versionValidator: (version) => Number(/^v?(\d+)/.exec(version)?.[1]) >= 20
  });
  assert.equal(check.status, STATUS.FAIL);
  assert.match(check.error, /Unsupported version/);
});

test("missing optional dependency does not fail the report", () => {
  const check = commandCheck({
    component: "optional",
    category: "C. Future CV and AI inference",
    required: false,
    discovery: null,
    remediation: "install later"
  });
  const summary = summarizeChecks([check]);
  assert.equal(check.status, STATUS.NOT_INSTALLED);
  assert.equal(summary.required_failures, 0);
  assert.equal(summary.exit_code, 0);
});

test("missing required dependency produces exit code 1", () => {
  const check = commandCheck({
    component: "required",
    category: "A. Repository core",
    required: true,
    discovery: null,
    remediation: "install now"
  });
  const summary = summarizeChecks([check]);
  assert.equal(check.status, STATUS.FAIL);
  assert.equal(summary.required_failures, 1);
  assert.equal(summary.exit_code, 1);
});

test("JSON output is valid and preserves status fields", () => {
  const report = {
    schema_version: "1.0.0",
    checks: [{ component: "fixture", status: STATUS.OPTIONAL, required: false }],
    summary: { required_failures: 0, exit_code: 0 }
  };
  const parsed = JSON.parse(serializeReport(report));
  assert.equal(parsed.checks[0].status, "OPTIONAL");
  assert.equal(parsed.summary.exit_code, 0);
});

test("CLI arguments select scope, JSON, and output", () => {
  assert.deepEqual(
    parseArguments(["--scope", "video", "--json", "--output", "reports/generated/doctor.json"]),
    { scope: "video", json: true, output: "reports/generated/doctor.json", help: false }
  );
  assert.throws(() => parseArguments(["--scope", "unknown"]), /must be one of/);
});

test("real process runner executes the current Node binary", () => {
  const result = runProcess(process.execPath, ["--version"]);
  assert.equal(result.ok, true, result.stderr);
  assert.match(result.stdout, /^v\d+/);
});

test("explicit SMARTSTORE_PYTHON selects supported portable CPython without requiring venv isolation", () => {
  withTempDirectory((root) => {
    const tools = path.join(root, "tools");
    const scripts = path.join(root, ".venv", "Scripts");
    fs.mkdirSync(tools, { recursive: true }); fs.mkdirSync(scripts, { recursive: true });
    for (const name of ["git.exe", "node.exe", "npm.cmd", "python.exe"]) fs.writeFileSync(path.join(tools, name), "fixture");
    fs.writeFileSync(path.join(scripts, "ruff.exe"), "fixture");
    const python = path.join(tools, "python.exe");
    const runner = (executable, args) => {
      if (args[0] !== "-c") return { ok: true, exitCode: 0, stdout: path.basename(executable).startsWith("node") ? "v20.0.0" : "1.0.0", stderr: "", error: null };
      const code = args[1];
      const details = code.includes("sys.version_info") ? { version: "3.12.8", isolated: false, supported: true, prefix: "portable" } : { version: "1.0.0" };
      return { ok: true, exitCode: 0, stdout: JSON.stringify(details), stderr: "", error: null };
    };
    const report = buildDoctorReport({ scope: "core", repoRoot: root, platform: "win32", env: { PATH: tools, SMARTSTORE_PYTHON: python }, runner });
    const selected = report.checks.find((check) => check.component === "project-python");
    assert.equal(selected.status, STATUS.PASS);
    assert.equal(selected.source, "SMARTSTORE_PYTHON");
    assert.equal(report.summary.exit_code, 0);
  });
});
