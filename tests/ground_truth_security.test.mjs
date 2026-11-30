import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { authorizeGroundTruth } from "../packages/ground_truth/index.mjs";

function fixture(annotationFile, annotationText = "{}") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-gt-"));
  fs.mkdirSync(path.join(root, "annotations"));
  fs.writeFileSync(path.join(root, "annotations", "ground-truth.json"), annotationText);
  const manifestPath = path.join(root, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({ root: ".", annotation_file: annotationFile }));
  return { root, manifestPath };
}

test("annotation path traversal fails closed", () => {
  const value = fixture("../outside.json");
  assert.throws(() => authorizeGroundTruth({ repoRoot: value.root, manifestPath: value.manifestPath, authorizedRoot: value.root }), (error) => error.code === "PATH_TRAVERSAL");
});

test("malformed annotation JSON fails closed", () => {
  const value = fixture("annotations/ground-truth.json", "{");
  assert.throws(() => authorizeGroundTruth({ repoRoot: value.root, manifestPath: value.manifestPath, authorizedRoot: value.root }), (error) => error.code === "ANNOTATION_JSON_INVALID");
});

test("annotation size limit is enforced before parsing", () => {
  const value = fixture("annotations/ground-truth.json");
  fs.truncateSync(path.join(value.root, "annotations", "ground-truth.json"), 10 * 1024 * 1024 + 1);
  assert.throws(() => authorizeGroundTruth({ repoRoot: value.root, manifestPath: value.manifestPath, authorizedRoot: value.root }), (error) => error.code === "ANNOTATION_TOO_LARGE");
});
