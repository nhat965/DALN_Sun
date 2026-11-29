# System Architecture

## Scope and status

SmartStore AI is a planned modular system, but the repository currently implements only a Phase 0 data-validation slice. The architecture below separates running code from target components so that design documents are not mistaken for deployed functionality.

Status legend: **implemented** means code exists and was executed in the current repository; **design only** means a contract or document exists without runtime code; **not started** means neither an executable module nor verified output exists.

## Current executable architecture

```text
Versioned site03 manifest
  + ignored local raw videos/calibration/ground truth
        |
        +--> Node dataset validator --> structured check list
        +--> dependency-free MP4 parser --> dimensions/frame count/FPS
        +--> streaming FFmpeg decode --> frame timeline + stereo regions
        +--> secure calibration contract --> NumPy model/transform verification
        +--> scene poses + spatial_mapping --> central-ray floor sanity check

Ignored site08 CAD/calibration assets
        |
        +--> ASCII STL inspector --> geometry summary + generated top-down preview

All executable paths --> Node/pytest Phase 0 gate
```

Implemented modules include dataset validation, MP4 inspection, full streaming decode, calibration verification, the legacy central-ray check, and the separate Site08 STL inspector. P0-08 implements publisher `polynomial<8>` projection/unprojection and encoded-pixel→world-ray geometry for Site03. The repository still does not infer ground positions from arbitrary pixels, detect or track people, associate cameras, or provide an application service.

## Target AI/data pipeline

```text
Source registry and immutable assets
  -> generalized manifest/schema validation
  -> dataset-specific adapters
  -> synchronized decode and stereo-view separation
  -> calibration model + encoded-view transform
  -> normalized annotations and ground truth
  -> person detection
  -> per-camera local tracking
  -> pixel/ray/ground projection with uncertainty
  -> session-scoped cross-camera association
  -> normalized trajectories and quality metadata
  -> reproducible experiment/evaluation artifacts
  -> analytics-ready feature contracts
```

The first vertical slice ends at reproducible trajectories and evaluation artifacts. It does not require an HTTP API, database, browser UI, POS connection, forecasting service, route optimizer, or workforce scheduler.

## Core boundaries and contracts

### Asset and manifest boundary

Raw assets are immutable and referenced by manifest. Adapters may normalize publisher schemas but may not repair site or revision conflicts silently. Resolved paths must remain inside the declared dataset root. Every output records manifest hash, dataset revision, adapter version, and provenance.

### Calibration boundary

Native polynomial coefficients, sensor dimensions, stereo transforms, scene poses, and resize/crop transforms are retained in Calibration Contract 1.0.0. Pixel-to-ray and world-ray operations live behind verified readiness gates and numerical tests against publisher source. Pixel-to-unique-world-point mapping and the existing central-ray/floor check remain outside any accuracy claim.

### Observation and trajectory boundary

Detections, local tracks, associations, and trajectory points are separate records. Each retains source camera, frame/time, confidence, model/config version, and coordinate version. Association may be `matched`, `unmatched`, or `ambiguous`; global IDs are random and valid only within one session.

### Evaluation boundary

Experiments consume immutable manifests and versioned predictions. Dataset splits are by session/site. Reports store command, environment, seed, configuration, timings, inputs, and output hashes. Metrics unavailable from the selected annotation format are reported as unavailable, not estimated.

### Privacy boundary

The pipeline excludes face recognition, demographic inference, persistent identity, and cross-visit linking. Any approved appearance embedding is ephemeral and session-scoped. Aggregate business features must not make raw identity reconstruction possible.

## Future integration architecture

After the AI/data foundation is accepted, normalized trajectories and quality summaries may feed versioned event/feature stores. Later adapters may add POS, catalog, inventory, staffing, and store-layout signals. Business optimization services must consume these stable contracts rather than raw tracker objects or model tensors.

The previously documented FastAPI, PostgreSQL/PostGIS, Redis workers, React client, Parquet trajectory store, and WebSocket timeline remain possible target technologies, all **design only**. Their implementation is deferred and must not block the current offline vertical slice.

## Deployment and storage rules

- Git contains source, schemas, small fixtures, and documentation only.
- Raw videos, datasets, model weights, caches, secrets, and generated reports stay in ignored or external storage.
- CPU correctness paths are mandatory; GPU execution is an optional optimized path.
- Heavy processing will eventually run outside request/response handlers, but no backend or job system is implemented in the current phase.
- Site08 CAD and site03 video/ground truth remain distinct records and may never be joined without new verified evidence.
