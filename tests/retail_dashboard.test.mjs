import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadRetailOverview } from "../packages/retail_dashboard/data.mjs";
import { createRetailDashboardServer } from "../packages/retail_dashboard/server.mjs";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const evidenceOnly = { skip: process.env.SMARTSTORE_RETAIL_EVIDENCE !== "1" && "Set SMARTSTORE_RETAIL_EVIDENCE=1 to verify local saved evidence" };

function request(port, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ host: "127.0.0.1", port, path: pathname, ...options }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
      response.on("error", reject);
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("missing saved evidence prevents loading the overview and starting the server", async (context) => {
  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), "smartstore-retail-"));
  context.after(() => rmdir(emptyRoot));
  await assert.rejects(async () => loadRetailOverview(emptyRoot));
  assert.throws(() => createRetailDashboardServer(emptyRoot));
});

test("Site03 overview retains observed coverage, missing samples, and unavailable measures", evidenceOnly, async () => {
  const overview = await loadRetailOverview(repoRoot);
  assert.equal(overview.site, "site03");
  assert.equal(overview.scenario, "007_site03_sparse_tracks");
  assert.equal(overview.source.mode, "PREDICTED");
  assert.equal(overview.source.classification, "REAL");
  assert.equal(overview.source.reportSha256, "5c9ac3b83f3a1c0cb19679ebfd4d932ce996b44feb99219e8fc1067ed29fc3f7");
  assert.equal(overview.source.timebase.numerator, 1);
  assert.equal(overview.source.timebase.denominator, 15360);
  assert.equal(overview.availability.zones, "UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY");
  assert.equal(overview.availability.unique, "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE");
  assert.equal(overview.availability.simultaneous, "UNAVAILABLE_PHYSICAL_SYNCHRONIZATION_UNVERIFIED");

  const expected = new Map([
    ["C0001055_v4", { groups: 85, valid: 83, missing: 2, terminated: 1 }],
    ["C0001056_v2", { groups: 94, valid: 105, missing: 7, terminated: 2 }],
  ]);
  assert.equal(overview.cameras.length, expected.size);
  for (const { camera, sensor, frames } of overview.cameras) {
    const counts = expected.get(camera);
    assert.ok(counts, `Unexpected or duplicate camera ${camera}`);
    expected.delete(camera);
    assert.equal(sensor, "sensor0");
    assert.deepEqual(frames.map(({ index }) => index), Array.from({ length: 100 }, (_, index) => index));
    const observed = frames.filter(({ valid }) => valid !== null);
    const unobserved = frames.filter(({ valid }) => valid === null);
    assert.equal(observed.length, counts.groups);
    assert.equal(unobserved.length, 100 - counts.groups);
    for (const { ticks, seconds, missing, terminated } of unobserved) {
      assert.deepEqual([ticks, seconds, missing, terminated], [null, null, null, null]);
    }
    for (const { ticks, seconds, missing, terminated } of observed) {
      assert.equal(seconds, ticks / 15360);
      assert.ok(terminated <= missing);
    }
    assert.ok(observed.some(({ valid, missing }) => valid === 0 && missing > 0));
    for (const field of ["valid", "missing", "terminated"]) {
      assert.equal(observed.reduce((sum, frame) => sum + frame[field], 0), counts[field]);
    }
  }

  assert.equal(overview.paths.length, 7);
  assert.ok(Math.abs(overview.paths.reduce((sum, row) => sum + row.meters, 0) - 13.79873916151217) < 1e-9);
  assert.ok(Math.abs(overview.paths.reduce((sum, row) => sum + row.seconds, 0) - 12.066666666666665) < 1e-9);
  for (const { camera, coverage, segments } of overview.paths) {
    assert.ok(overview.cameras.some((entry) => entry.camera === camera));
    assert.ok(coverage >= 0 && coverage <= 1);
    assert.ok(segments.length > 0);
    for (const segment of segments) {
      assert.ok(segment.length > 0);
      for (const point of segment) {
        assert.equal(point.length, 2);
        assert.ok(point.every(Number.isFinite));
      }
    }
  }
});

test("local dashboard serves exact routes and rejects unauthorized requests", evidenceOnly, async (context) => {
  const server = createRetailDashboardServer(repoRoot);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const { port } = server.address();

  const overview = await request(port, "/overview.json");
  assert.equal(overview.status, 200);
  assert.match(overview.headers["content-type"], /^application\/json\b/);
  assert.deepEqual(JSON.parse(overview.body), await loadRetailOverview(repoRoot));
  for (const route of ["/", "/replay/"]) {
    const page = await request(port, route);
    assert.equal(page.status, 200, route);
    assert.match(page.headers["content-type"], /^text\/html\b/);
  }

  const invalidRequests = [
    ["/overview.json", { headers: { host: `example.invalid:${port}` } }, 403],
    ["/overview.json", { headers: { "sec-fetch-site": "cross-site" } }, 403],
    ["/overview.json", { headers: { origin: "https://example.invalid" } }, 403],
    ["/overview.json", { method: "POST" }, 405],
    ["/overview.json", { method: "HEAD" }, 405],
    ["/overview.json?site=site08", {}, 404],
    ["/reports/generated/anonymous-spatial-analytics/", {}, 404],
    ["/replay/bundle-manifest.json", {}, 404],
  ];
  for (const [route, options, status] of invalidRequests) {
    assert.equal((await request(port, route, options)).status, status, route);
  }
});
