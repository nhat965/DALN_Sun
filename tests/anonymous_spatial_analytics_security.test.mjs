import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import assert from "node:assert/strict";
import { authorizeAnalyticsFile, validateAnalyticsRunName } from "../packages/anonymous_spatial_analytics/index.mjs";
import { validateAnalyticsArtifactManifest, validateAnalyticsJsonlStream, validateAnalyticsRecord, validateZoneConfig } from "../packages/contracts/index.mjs";

test("analytics run names reject traversal and separators", () => {
  for (const value of ["../escape", "..\\escape", "/absolute", "a/b", ""]) assert.throws(() => validateAnalyticsRunName(value), { code: "ANALYTICS_RUN_NAME_INVALID" });
});

test("analytics file authorization rejects outside, oversized, and symlink escapes", (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-analytics-security-root-"));
  const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-analytics-security-outside-"));
  context.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outsideRoot, { recursive: true, force: true }); });
  const inside = path.join(root, "inside.json");
  const outside = path.join(outsideRoot, "outside.json");
  fs.writeFileSync(inside, "{}");
  fs.writeFileSync(outside, "{}");
  assert.throws(() => authorizeAnalyticsFile(root, outside), { code: "ANALYTICS_INPUT_UNAUTHORIZED" });
  assert.throws(() => authorizeAnalyticsFile(root, inside, 1), { code: "ANALYTICS_INPUT_BOUNDS_INVALID" });
  const link = path.join(root, "escape.json");
  fs.symlinkSync(outside, link, "file");
  assert.throws(() => authorizeAnalyticsFile(root, link), { code: "ANALYTICS_INPUT_UNAUTHORIZED" });
});

test("analytics and zone contracts reject unknown versions and malformed geometry", () => {
  assert.equal(validateAnalyticsRecord({ schema_version: "9.0.0" }).ok, false);
  assert.equal(validateZoneConfig({ schema_version: "9.0.0" }).ok, false);
  const zoneConfig = {
    schema_version: "1.0.0", config_id: "synthetic-zones", data_mode: "SYNTHETIC",
    scope: { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" },
    boundary_policy: "INCLUDE", overlap_policy: "MULTI_MEMBERSHIP",
    zones: [{ zone_id: "z", scope: { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" }, coordinate_frame: "dataset_world", unit: "metre", provenance_classification: "SYNTHETIC", geometry_source_ref: "fixture:polygon", vertices: [[0, 0], [1, 0]] }],
  };
  assert.equal(validateZoneConfig(zoneConfig).ok, false);
});

test("analytics JSONL rejects malformed content and manifest-record version mismatch", async () => {
  const scope = { dataset_id: "d", dataset_revision: "r", site_id: "s", scene_id: "c", session_id: "session" };
  const malformed = "{not-json}\n";
  const manifest = {
    schema_version: "1.0.0", artifact_id: "artifact:synthetic:analytics", record_schema_id: "https://smartstore.local/schemas/analytics-record-1.0.0.schema.json",
    record_schema_version: "1.0.0", record_type: "PATH_FEATURE", data_mode: "SYNTHETIC", dataset_scope: scope,
    media_type: "application/x-ndjson", relative_path: "reports/generated/synthetic/path.jsonl", artifact_status: "COMPLETE", availability_status: "AVAILABLE",
    integrity: { status: "VERIFIED", sha256: crypto.createHash("sha256").update(malformed).digest("hex"), size_bytes: Buffer.byteLength(malformed), record_count: 1 },
    producer: { producer_id: "fixture:analytics", kind: "FIXTURE", revision_status: "KNOWN", revision: "1", artifact_status: "NOT_APPLICABLE", license_status: "NOT_APPLICABLE" },
    write_policy: { partial_write_handling: "TEMPORARY_FILE_THEN_ATOMIC_RENAME", ordering: "GLOBAL_ID_THEN_SEGMENT" },
  };
  assert.equal(validateAnalyticsArtifactManifest(manifest).ok, true);
  await assert.rejects(() => validateAnalyticsJsonlStream(Readable.from([malformed]), manifest), { code: "JSONL_MALFORMED" });
  assert.equal(validateAnalyticsArtifactManifest({ ...manifest, record_schema_version: "1.1.0" }).ok, false);
});
