import assert from "node:assert/strict";
import test from "node:test";
import { inspectStl, parseAsciiStl } from "../scripts/inspect_stl.mjs";

const fixture = "tests/fixtures/tetrahedron_ascii.stl";

test("ASCII STL inspector reports a watertight tetrahedron", () => {
  const triangles = parseAsciiStl(fixture);
  const report = inspectStl(fixture);
  assert.equal(triangles.length, 4);
  assert.equal(report.uniqueVertices, 4);
  assert.deepEqual(report.bounds.size, [1, 1, 1]);
  assert.equal(report.boundaryEdges, 0);
  assert.equal(report.nonManifoldEdges, 0);
  assert.equal(report.watertightByEdgeCount, true);
  assert.equal(report.unit, "unspecified_by_stl");
});
