import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

const require = process.env.RA02_AJV_ROOT
  ? createRequire(resolve(process.env.RA02_AJV_ROOT, "package.json"))
  : createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;
const ajv = new Ajv2020({ allErrors: true, strict: true });
const schema = async (name) => JSON.parse(
  await readFile(new URL("../schemas/" + name + "-1.0.0.schema.json", import.meta.url), "utf8"),
);
const validateEvent = ajv.compile(await schema("retail-event"));
const validateManifest = ajv.compile(await schema("retail-event-artifact"));
const validateSummary = ajv.compile(await schema("retail-event-summary"));

const dataset = {
  id: "RetailAction",
  revision: "49cb590723db921a4bd5a38adea92f6abd3f7a00",
  split: "validation",
};
const missing = { state: "MISSING", x: null, y: null };
const unavailable = { state: "NOT_PREDICTED", x: null, y: null };
const available = { state: "AVAILABLE", x: 0.3, y: 0.5 };
const model = {
  revision: "hypothetical-wire-shape",
  checkpoint_sha256: "a".repeat(64),
  preprocess_sha256: "b".repeat(64),
  output_capabilities: ["ACTION_CLASS"],
};
const lineage = {
  metadata_sha256: "c".repeat(64),
  archive_sha256: "1287dc0b491f3eab5807d216bb96db2436da845ed0ea6e4ec69daf6182873836",
  member_path: "validation/000001/metadata.json",
};
const simulation = {
  record_type: "RETAIL_EVENT",
  schema_version: "1.0.0",
  source_type: "SIMULATION",
  asset_class: "synthetic",
  dataset,
  sample_id: "000001",
  event_id: "example-1",
  action_class: "take",
  task: "EVENT_LOCALIZATION",
  temporal: {
    state: "AVAILABLE",
    start: 0.3,
    end: 0.6,
    unit: "normalized_raw",
    convention: "RA02_INTERNAL_HALF_OPEN",
    source_semantics: "UNRESOLVED_FRAME_VS_DURATION",
  },
  contacts: { rank0: available, rank1: missing },
  coordinate_convention: "normalized_image_xy_xright_ydown",
  confidence: null,
  model: null,
  annotation: null,
};
// These fabricated examples exercise wire shape only. They provide no evidence of a real run.
const annotation = { ...simulation, source_type: "ANNOTATION", asset_class: "real", annotation: lineage };
const clip = {
  ...simulation,
  source_type: "PREDICTION",
  asset_class: "real",
  model,
  confidence: 0.8,
  task: "CLIP_CLASSIFICATION",
  temporal: { ...simulation.temporal, state: "NOT_PREDICTED", start: null, end: null },
  contacts: { rank0: unavailable, rank1: unavailable },
};
const localized = {
  ...clip,
  task: "EVENT_LOCALIZATION",
  temporal: simulation.temporal,
  model: { ...model, output_capabilities: ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"] },
  contacts: { rank0: available, rank1: unavailable },
};

test("strict new event shapes validate across all three channels", () => {
  for (const record of [simulation, annotation, clip, localized]) {
    assert.ok(validateEvent(record), ajv.errorsText(validateEvent.errors));
  }
});

test("reject malformed and mismatched event payloads", () => {
  const bad = [
    { source_type: "DERIVED_ANALYTICS" },
    { schema_version: "1.0.1" },
    { camera_id: "invented" },
    { asset_class: "real" },
    { task: "CLIP_CLASSIFICATION" },
    { sample_id: "000001/.." },
    { contacts: { rank0: { state: "MISSING", x: 0, y: null }, rank1: missing } },
    { temporal: { ...simulation.temporal, unit: "seconds" } },
    { coordinate_convention: "world_xy" },
  ];
  for (const change of bad) {
    assert.equal(validateEvent({ ...simulation, ...change }), false, JSON.stringify(change));
  }
  for (const confidence of [null, "0.5", NaN, Infinity, -0.1, 1.01]) {
    assert.equal(validateEvent({ ...clip, confidence }), false);
  }
  assert.equal(validateEvent({ ...clip, annotation: lineage }), false);
  assert.equal(validateEvent({ ...annotation, annotation: null }), false);
  assert.equal(validateEvent({ ...annotation, confidence: 0.7 }), false);
});

test("prediction task gates temporal and per-rank point states", () => {
  assert.equal(validateEvent({ ...clip, temporal: simulation.temporal }), false);
  assert.equal(validateEvent({ ...clip, contacts: simulation.contacts }), false);
  assert.equal(validateEvent({ ...localized, model }), false);
  assert.equal(validateEvent({ ...localized, model: {
    ...model, output_capabilities: ["ACTION_CLASS", "TEMPORAL_INTERVAL"],
  } }), false);
  assert.equal(validateEvent({ ...annotation, contacts: { rank0: available, rank1: unavailable } }), false);
});

test("artifact manifest requires channel-specific model or lineage", () => {
  const manifest = {
    record_type: "RETAIL_EVENT_ARTIFACT",
    schema_version: "1.0.0",
    record_schema_version: "1.0.0",
    run_id: "sample-run",
    source_type: "ANNOTATION",
    asset_class: "real",
    dataset,
    sample_ids: ["000001", "000002"],
    coverage: { "000001": "PROCESSED", "000002": "UNAVAILABLE" },
    model: null,
    annotation_lineage: { "000001": lineage },
    events: { file: "events.jsonl", sha256: "0".repeat(64), bytes: 0, count: 0 },
  };
  assert.ok(validateManifest(manifest), ajv.errorsText(validateManifest.errors));
  assert.equal(validateManifest({ ...manifest, source_type: "PREDICTION" }), false);
  assert.equal(validateManifest({ ...manifest, annotation_lineage: null }), false);
  assert.equal(validateManifest({ ...manifest, record_schema_version: "1.2.0" }), false);
  assert.equal(validateManifest({ ...manifest, events: { ...manifest.events, file: "../events.jsonl" } }), false);
});

test("analytics has a separate envelope and explicit evidence-channel scope", () => {
  const summary = {
    record_type: "RETAIL_EVENT_SUMMARY",
    schema_version: "1.0.0",
    source_type: "DERIVED_ANALYTICS",
    status: "NOT_AVAILABLE",
    asset_class: "real",
    manifest_sha256: null,
    metrics: [{
      name: "take_confidence_count",
      value: null,
      numerator: null,
      denominator: 2,
      unit: "class_score",
      dataset,
      sample_ids: ["000001", "000002"],
      channel: "PREDICTION",
      validity: "NO_CHANNEL",
      limitations: ["Model run unavailable."],
    }],
  };
  assert.ok(validateSummary(summary), ajv.errorsText(validateSummary.errors));
  assert.equal(validateEvent(summary), false);
  assert.equal(validateSummary(annotation), false);
  assert.equal(validateSummary({ ...summary, source_type: "ANNOTATION" }), false);
});
