import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { authorizeContainedFile, validateRunName } from "../packages/multi_camera_association/index.mjs";

test("association run names cannot escape or create nested output paths", () => {
  assert.equal(validateRunName("p1-08.accepted_01"), "p1-08.accepted_01");
  for (const value of ["", "../escape", "nested/path", "nested\\path", ".hidden", "x".repeat(129)]) {
    assert.throws(() => validateRunName(value), { code: "ASSOCIATION_RUN_NAME_INVALID" });
  }
});

test("association authorization rejects outside files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "association-root-"));
  const outside = path.join(os.tmpdir(), `association-outside-${process.pid}.json`);
  fs.writeFileSync(outside, "{}\n");
  try { assert.throws(() => authorizeContainedFile(root, outside, { maximumBytes: 100 }), { code: "ASSOCIATION_INPUT_UNAUTHORIZED" }); }
  finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); }
});

test("association authorization rejects oversized files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "association-size-"));
  const file = path.join(root, "large.json"); fs.writeFileSync(file, "123456");
  try { assert.throws(() => authorizeContainedFile(root, file, { maximumBytes: 2 }), { code: "ASSOCIATION_INPUT_UNAUTHORIZED" }); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("association authorization rejects a symlink escape", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "association-link-"));
  const outside = path.join(os.tmpdir(), `association-link-outside-${process.pid}.json`);
  const link = path.join(root, "escape.json"); fs.writeFileSync(outside, "{}\n");
  try {
    try { fs.symlinkSync(outside, link, "file"); } catch (error) { context.assert.fail(`required symlink fixture unavailable: ${error.code}`); }
    assert.throws(() => authorizeContainedFile(root, link, { maximumBytes: 100 }), { code: "ASSOCIATION_INPUT_UNAUTHORIZED" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); }
});
