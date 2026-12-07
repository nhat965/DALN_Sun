# RetailAction research product API

The existing local SmartStore frontend listens on IPv4 loopback. Requests under `/retailaction/` use the same local host and same-origin restrictions as the existing application. `/app/` and existing APIs remain routed by their original handlers.

| Endpoint | Purpose |
|---|---|
| `GET /retailaction/overview.json` | Dataset-wide archive audit counts and quality, separately labelled validation-scope annotation and default model summaries, and internal model comparison |
| `GET /retailaction/samples.json?split=validation` | Approved validation list, per-clip annotation classes and count, per-view frame count and timestamp/pose availability |
| `GET /retailaction/sample.json?split=validation&sample=000000&model=rank0` | One validation clip with separate annotation and selected prediction channels, per-sample summaries, and paired relative video URLs |
| `GET` or `HEAD /retailaction/media/validation/000000/rank0_video.mp4` | A checksum-bound video file with single-range byte access |

The model query accepts `rank0`, `rank1` and `masked_mean_pair` and defaults to the paired model. A processed sample with no predictions is `AVAILABLE` with an empty array. A missing model is `MODEL_NOT_AVAILABLE` with an empty prediction channel and no prediction count. Unknown samples return 404 and invalid sample queries return 400. A missing, incompatible or corrupted snapshot returns 503 for the RetailAction routes. A media read or verification failure returns 503 for that video without withholding verified JSON. Range errors return 416.

## Publish and pin

Use `scripts/build_retailaction_product.py` with `--run-root`, `--inventory`, `--evidence-index`, and a fresh `--out`. The builder reconciles sample metadata, all-model scope and provenance, archive media references, and strict event bundles before atomic publication. It writes `overview.json`, `samples.json`, `events.json`, and `media.json` beneath a SHA-256 manifest. The 16 MiB cap covers all JSON payloads. The export contains model and annotation lineage and no face coordinates, photos, raw media paths, pose coordinates, or model weights. Media hashes and sizes come from the audited source index.

Set `configs/retailaction/product-source-1.0.0.json` to the selected `product_root` and `manifest_sha256` with `schema_version` set to `1.0.0`. Restart the server when changing the pin. Startup checks the manifest and bytes plus event schema, scope and channel before retaining the verified JSON in memory. If the config includes `media`, supply the absolute verified dataset `data_root` and repository-relative `index`, `archive_manifest`, `evidence_index` and `cache_root`. The cache root belongs below `reports/generated/`.

The Python media worker reads only the requested sample pair by indexed offsets from the original validation archive. It checks the source member hashes and independently matches the product manifest's expected media hashes. An exclusive cache lock bounds storage to 64 pairs and 128 MiB, evicts oldest pairs as needed, and publishes each pair atomically. Node verifies the requested cached file's full byte hash before sending any byte range. The path and expected hashes come from the pinned snapshot and the selected validation ID. The API accepts no uploaded or arbitrary file paths.

The available models use fixed RGB-grid and motion features with a learned five-query MLP head. Localization uses normalized source units and crop coordinates. The evaluation panel shows internal validation clip-presence metrics from the run. It does not establish physical duration, world localization, official paper-comparable metrics, store activity, or production model readiness.
