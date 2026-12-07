# RetailAction event evidence 1.0.0

Authored documentation. Asset classification is synthetic. The contract covers RetailAction revision
`49cb590723db921a4bd5a38adea92f6abd3f7a00` and a single train, validation, or test split per run.

## Records and coordinates

| Schema file | Discriminant | Purpose |
|---|---|---|
| `retail-event-1.0.0.schema.json` | `RETAIL_EVENT` | Publisher annotations, model localization or class scores, and simulations |
| `retail-event-artifact-1.0.0.schema.json` | `RETAIL_EVENT_ARTIFACT` | Immutable run scope, coverage, model or metadata lineage, and payload integrity |
| `retail-event-summary-1.0.0.schema.json` | `RETAIL_EVENT_SUMMARY` | Derived analytics with an explicit evidence channel on each metric |

One event identity is the tuple (dataset revision, split, sample ID, event ID). The same event can carry coordinates for both sample-local ranks. Each rank uses normalized `x` right and `y` down. On an untransformed image, pixel centers are `x × (width − 1), y × (height − 1)`. Rank identifiers apply within a sample. Unsupported physical camera, store, layout, identity, product, and metric geometry fields are absent from this family.

The wire retains source `start` and `end` in [0, 1]. Internal interval operations use half-open semantics with no length for equal endpoints. Source frame-versus-duration semantics are unresolved. No conversion to seconds, physical clock, frame seek, or time across samples follows from the wire value.

- `ANNOTATION` is real publisher evidence. The exact metadata SHA-256, pinned split archive SHA-256, and sample member path identify its source. The adapter checks the actual consumed metadata bytes against the supplied digest. Contact states are `AVAILABLE` or `MISSING`. Annotation confidence and model fields are null.
- `PREDICTION` is a measured model output on the selected dataset scope. Each row carries a finite [0, 1] confidence, model revision, checkpoint/preprocessing hashes, and declared capabilities. A class-only model emits `CLIP_CLASSIFICATION` records with `ACTION_CLASS` capability only, at most one score per class/sample, null intervals and points, and `NOT_PREDICTED` states. An `EVENT_LOCALIZATION` record requires a temporal interval capability and bounds. Without `CONTACT_POINTS`, both ranks are `NOT_PREDICTED`. A model with that capability can emit a point or preserve `MISSING` or `NOT_PREDICTED` on each rank independently. The producer owns independent verification of checkpoint and preprocessing artifacts.
- `SIMULATION` is explicitly synthetic with normalized event fields and null confidence, model, and annotation. Hypothetical prediction-shaped fixtures in unit tests exercise the wire contract and are separate from evidence.

JSON schemas enforce strict fields, value types, and source/task conditions. Python adds interval order, exact member path and split archive binding, complete scope/coverage agreement, artifact integrity, and uniqueness across records. Versions dispatch explicitly. Historical prediction schemas are independent of this family.

## Python entry points

Import from `packages.retailaction_events` when the repository root is on the Python import path.

| Entry point | Behavior |
|---|---|
| `validate_event(record)` | Returns the valid event or raises `ValueError`. |
| `annotation_events(rawcontent, scope, lineage)` | Reads the original `metadata.json` bytes using scope `{dataset, sample_id}` and lineage `{metadata_sha256, archive_sha256, member_path}`. An explicit empty action array returns an empty list. Missing or malformed action data raises. |
| `publish_bundle(root, new_run, records, *, dataset, sample_ids, source_type, coverage, model=None, annotation_lineage=None)` | Requires exact coverage for declared sample IDs. Annotation lineage must include every processed sample, including zero-event samples. Records must match the run's channel, scope, and full model or annotation lineage. Returns a verified snapshot. |
| `load_bundle(root, new_run, *, source_type, expected_manifest_sha256=None)` | Reopens and validates a run snapshot. Returns `None` when an unpinned requested run is absent. A missing pinned run, channel mismatch, or corrupt artifact raises. |
| `query_bundle(root, new_run, *, source_type, sample_id=None, expected_manifest_sha256=None)` | Returns status, reason, requested source channel, records, manifest hash and coverage. A successful empty sample remains `AVAILABLE`. Missing channel, out-of-scope sample, and unprocessed sample report `NOT_AVAILABLE` with separate reasons. |
| `summarize_bundle(bundle, *, dataset=None, sample_ids=None, source_type=None)` | Summarizes a verified snapshot. For an absent bundle provide `None` plus the requested scope and evidence channel. |

For `load_bundle` and `publish_bundle`, snapshot properties are `manifest`, `records`, and `manifest_sha256`. Each run directory contains only `manifest.json` and `events.jsonl`. The publisher stages verified bytes next to the destination and renames the directory under an exclusive lock for the case-insensitive run name. Use a controlled artifact root, create a new run name for each publication, and pin the manifest hash in a separate receipt for tamper-evident transport. The hash inventory is an integrity check and does not authenticate an unpinned manifest from an untrusted issuer.

## Analytics

Coverage uses `PROCESSED` for a successful sample and `UNAVAILABLE` for a missing result. Coverage counts use declared scope sizes. Event analytics include distinct interaction count, per-class shares, and positive, no-event, and multievent clip fractions. Clip-only analytics include per-class scored-sample fractions and confidence counts and histograms. Confidence distributions apply only to model output and use [0, 0.2), [0.2, 0.4), [0.4, 0.6), [0.6, 0.8), and [0.8, 1]. Every metric carries its numerator, denominator, unit, source channel, revision, split, sample selection, validity, and limitations. Incomplete full-scope metrics and zero denominators return null. Fractions are expressed on [0, 1].

The validated run covers seven selected validation metadata samples from the earlier verified archive audit. It contains seven annotated events including five take, one put and one touch. There are five positive, two empty and two multievent clips. The prediction channel for this annotation replay is unavailable. This is selected-sample evidence. Physical duration, spatial Digital Twin, store-wide activity, POS, SKU, unique customers, conversion, and scientific accuracy are outside these metrics.
