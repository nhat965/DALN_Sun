import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { authorizeContainedFile, validateEvaluationBundleManifest, validateRunName } from "../packages/evaluation_harness/index.mjs";

test("evaluation run name blocks traversal and nested paths", () => {
  assert.equal(validateRunName("p1-09.baseline_01"), "p1-09.baseline_01");
  for (const value of ["", "../escape", "nested/path", "nested\\path", ".hidden", "x".repeat(129)]) assert.throws(() => validateRunName(value), { code: "EVALUATION_RUN_NAME_INVALID" });
});

test("evaluation authorization rejects outside and oversized files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "evaluation-root-"));
  const outside = path.join(os.tmpdir(), `evaluation-outside-${process.pid}.json`);
  fs.writeFileSync(outside, "{}\n"); fs.writeFileSync(path.join(root, "large.json"), "123456");
  try {
    assert.throws(() => authorizeContainedFile(root, outside), { code: "EVALUATION_INPUT_UNAUTHORIZED" });
    assert.throws(() => authorizeContainedFile(root, path.join(root, "large.json"), 2), { code: "EVALUATION_INPUT_UNAUTHORIZED" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); }
});

test("evaluation authorization rejects a symlink escape", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "evaluation-link-"));
  const outside = path.join(os.tmpdir(), `evaluation-link-outside-${process.pid}.json`);
  const link = path.join(root, "escape.json"); fs.writeFileSync(outside, "{}\n");
  try {
    try { fs.symlinkSync(outside, link, "file"); } catch (error) { context.assert.fail(`required symlink fixture unavailable: ${error.code}`); }
    assert.throws(() => authorizeContainedFile(root, link), { code: "EVALUATION_INPUT_UNAUTHORIZED" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); }
});

test("evaluation bundle rejects unsafe duplicate and malformed entries", () => {
  const base = { schema_version: "1.0.0", manifest_type: "EVALUATION_BUNDLE", artifact_status: "COMPLETE", dataset_scope: { dataset_id: "d", dataset_revision: "1", site_id: "s", scene_id: "c", session_id: "x" } };
  assert.throws(() => validateEvaluationBundleManifest({ ...base, entries: [{ artifact_id: "a", relative_path: "../escape", sha256: "a".repeat(64), size_bytes: 1 }] }), { code: "EVALUATION_BUNDLE_MANIFEST_INVALID" });
  const entry = { artifact_id: "a", relative_path: "reports/a.json", sha256: "a".repeat(64), size_bytes: 1 };
  assert.throws(() => validateEvaluationBundleManifest({ ...base, entries: [entry, { ...entry, artifact_id: "b" }] }), { code: "EVALUATION_BUNDLE_MANIFEST_INVALID" });
  assert.throws(() => validateEvaluationBundleManifest({ ...base, entries: [{ ...entry, sha256: "bad" }] }), { code: "EVALUATION_BUNDLE_MANIFEST_INVALID" });
});
