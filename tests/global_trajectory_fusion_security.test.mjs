import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { authorizeContainedFile, validateRunName } from "../packages/global_trajectory_fusion/index.mjs";

test("fusion run names reject traversal and nested paths", () => {
  for (const value of ["../escape", "nested/name", "nested\\name", "", ".hidden"]) assert.throws(() => validateRunName(value));
  assert.equal(validateRunName("p2-03-safe_run.1"), "p2-03-safe_run.1");
});

test("fusion input authorization rejects outside files", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-root-"));
  const outside = path.join(os.tmpdir(), `fusion-outside-${process.pid}.json`);
  fs.writeFileSync(outside, "{}\n");
  context.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); });
  assert.throws(() => authorizeContainedFile(root, outside), { code: "FUSION_INPUT_UNAUTHORIZED" });
});

test("fusion input authorization enforces byte limits", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-bounds-"));
  const file = path.join(root, "large.json");
  fs.writeFileSync(file, "12345");
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => authorizeContainedFile(root, file, 4), { code: "FUSION_INPUT_BOUNDS_INVALID" });
});

test("fusion authorization rejects a symlink escape", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-link-root-"));
  const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-link-outside-"));
  const outside = path.join(outsideRoot, "input.json");
  const link = path.join(root, "link.json");
  fs.writeFileSync(outside, "{}\n");
  try { fs.symlinkSync(outside, link, "file"); } catch (error) { context.skip(`Symlink unavailable: ${error.code}`); return; }
  context.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outsideRoot, { recursive: true, force: true }); });
  assert.throws(() => authorizeContainedFile(root, link), { code: "FUSION_INPUT_UNAUTHORIZED" });
});
