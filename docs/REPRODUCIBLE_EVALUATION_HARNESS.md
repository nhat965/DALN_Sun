# Reproducible Evaluation Harness

Status: P1-09 implementation `PASS`; operational evaluation `EVALUATED`; scientific evaluation `NOT_EVALUATED`.

## Evaluation boundary

P1-09 replays the accepted P1-04 through P1-08 prediction artifacts and P1-02 normalized publisher Ground Truth. It validates scope, manifests, hashes, byte sizes, record counts, completion status, the frozen P1-08 configuration and Ground Truth provenance before producing any result. It does not rerun YOLOX, ByteTrack, OSNet or association, and it does not tune a threshold.

The harness separates three levels:

1. implementation correctness: analytical fixtures, contracts, integrity and deterministic replay;
2. operational evaluation: explicit numerator/denominator accounting, lifecycle outcomes and historical runtime inventory; and
3. scientific evaluation: accuracy metrics only when prediction, Ground Truth, correspondence, coordinate and time semantics are compatible.

There is no combined “AI accuracy” score. An operational zero, such as 0 accepted candidates out of 10, is a measured diagnostic and is not an unevaluated scientific metric represented as zero.

## Fixed protocol and scope

Configuration is versioned at `configs/evaluation/p1-09-baseline-1.0.0.json`. The prediction scope is `C0001055_v4/sensor0` plus `C0001056_v2/sensor0`, frames `[0,100)`, stride one. This is two camera/sensor scopes, not the full six-camera dataset.

Publisher Ground Truth contains 910 anonymous publisher-plane points over frames 0–499. The frame intersection contains 200 GT records; 710 GT records lie outside prediction frames and are excluded. A missing annotation is never treated as proof of an empty scene. The join is `PUBLISHER_SOURCE_FRAME_INDEX_EVALUATION_JOIN`; physical synchronization remains `UNVERIFIED`.

The publisher data has no per-camera person boxes or local-track identities. Predictions use a bbox bottom-center proxy and have no independently verified local-to-publisher or predicted-global-to-publisher correspondence. Therefore nearest-neighbor matching is forbidden and no physical/localization/identity accuracy is computed. P2-03 fused global trajectories do not exist.

## Metric readiness

The registry contains 24 Evaluation Result 1.0.0 records:

- detection precision, recall, AP and mAP: `INCOMPATIBLE_GROUND_TRUTH`;
- local tracking MOTA, IDF1, HOTA, ID switches and fragmentation: `INCOMPATIBLE_GROUND_TRUTH`;
- localization MAE, RMSE, median and p95 error: `INSUFFICIENT_EVIDENCE`;
- appearance Rank-1, Rank-5 and Re-ID mAP: `INCOMPATIBLE_GROUND_TRUTH`;
- association precision, recall, F1, false-merge and missed-association rates: `INCOMPATIBLE_GROUND_TRUTH`; and
- global IDF1, global HOTA and trajectory error: `INSUFFICIENT_EVIDENCE`.

All 24 records carry exact reasons, sample count zero and limitations. None carries `value` or `unit`. TrackEval revision `12c8791b303e0a0b50f753af204249e622d0281a` remains a reviewed MIT adapter candidate, but is not installed because no current prediction/label representation satisfies its required semantics.

## Operational result

| Diagnostic | Numerator | Denominator | Ratio |
|---|---:|---:|---:|
| Tracking processed frames | 200 | 200 | 1.000000 |
| Detection-supported track records | 189 | 197 | 0.959391 |
| Valid spatial intersections | 188 | 189 | 0.994709 |
| Valid appearance embeddings | 189 | 189 | 1.000000 |
| Eligible association candidates | 2 | 10 | 0.200000 |
| Ambiguous association candidates | 2 | 10 | 0.200000 |
| Accepted association candidates | 0 | 10 | 0.000000 |
| Ambiguous tracklet outcomes | 3 | 7 | 0.428571 |

These values describe execution and evidence availability, not detector/tracker/Re-ID/association accuracy or customer counts.

## Reproducibility and baseline reference

Two semantic replays are constructed from the same verified inputs. Timestamps, wall-clock runtime, output run name and source repository revision are excluded before canonical key ordering and SHA-256 comparison. Source revision remains mandatory provenance in the Experiment Contract and baseline reference. The accepted normalized hash under `p1-09-semantic-1.0.1` is `8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177`; independent review runs `p1-09-reacceptance-review-a` and `p1-09-reacceptance-review-b` both reproduced it.

`baseline-reference.json` is immutable by convention: an existing run directory cannot be overwritten, and future comparisons require compatible protocol, scope, input hashes and metric definitions. A changed scope is a new baseline, not an automatic improvement.

The user explicitly approved the candidate on 2026-12-02 against verified source revision `c2a6551f9b74a3ec56e3bb423590186b8c9fd4fa`. The field-level migration is limited to:

| Field | Historical value | Accepted 1.0.1 value | Classification |
|---|---|---|---|
| `semantic_protocol_revision` | absent | `p1-09-semantic-1.0.1` | `EXPECTED_PROTOCOL_CHANGE` |
| `baselineInputs.repository_revision` | semantic input | provenance only | `PROVENANCE_ONLY_CHANGE` |
| `baselineInputs.evaluation_config_sha256` | `600c1759...ca9eb` | `cc0229f5...42675` | `EXPECTED_INTEGRITY_METADATA_CHANGE` |

There are no unexpected or unverified semantic changes. The configuration digest changed because fixed accepted-input trust anchors were added; evaluation scope, metric definitions, policies, P1-08 configuration and all operational/scientific outcomes remain unchanged.

## Outputs

The ignored directory `reports/generated/evaluation/p1-09-baseline-accepted-1.0.1/` is the current accepted reference and contains:

- input compatibility, metric readiness and operational reports;
- 24 validated Evaluation Result records;
- the deterministically normalized 910-record Ground Truth copy;
- Experiment Contract 1.0.0 and a complete evaluation bundle manifest;
- baseline reference and reproducibility evidence;
- run report; and
- readiness, operational-accounting and association-outcome SVG visualizations.

The accepted compatibility/readiness/operational/result hashes are respectively `3ff6234a73671f66c1db7166c1755bc6be910dde4651f24bdb5933094e2ba970`, `8e45d069a74b08e30f8ec6e30de8b40c6b335e285b90b43ded0ecacd334e7136`, `0f825fa18409cca61690f4e53e5aec1709ef07a6cc152177acc6f42f6905d3d8` and `79f9eafcf87d52313bef57df5e1898494550d033fbddad9423225b545f39e2cd`. The historical `reports/generated/evaluation/p1-09-baseline-accepted/` run and `d61f6899...bb5` hash remain unchanged as the protocol 1.0.0 rollback/reference record.

## Performance and interpretation

The accepted saved-artifact evaluation measured `0.384945 s` for input validation/evaluation and `0.504327 s` end to end on the recorded host. Historical component timings are retained with their original measurement scopes and are never summed into an integrated pipeline latency. This does not establish real-time operation.

## Reproduce

```powershell
npm run evaluate:baseline -- --run-name <fresh-review-run-name> --json
npm run test:evaluation
```

## P1-10 fresh-input mode

P1-10 invokes the same evaluator with `inputMode: FRESH_PIPELINE`, explicit stage report paths and report/manifest/artifact SHA-256 anchors captured after each new stage completes. This is deliberately separate from the default accepted-baseline replay. `ACCEPTED_BASELINE` rejects all caller input overrides; `FRESH_PIPELINE` rejects missing anchors and records `NOT_ACCEPTED_FRESH_RUN` plus `NOT_COMPARABLE_FRESH_INPUTS`.

The final executed fresh evaluation produced normalized hash `6846cb418e4a9af637bea448fddd0365958d2208e7f94a7a66a99eed36367db8`. It is reproducible evidence for that fresh pipeline run, not a candidate automatically compared with or promoted over accepted semantic baseline `8e8e6c62...e177`. Baseline acceptance still requires the separate explicit approval process.

Run names are path-safe and existing output directories fail closed. Input paths must remain within authorized roots; canonical escapes, partial/malformed/tampered/oversized artifacts, mixed scopes, incompatible configuration and non-finite values fail closed. Ground Truth is evaluation-only and cannot enter prediction or threshold selection.

The post-P1-09 stabilization pins the accepted report, manifest, primary-artifact and auxiliary-artifact SHA-256 values in the tracked evaluation configuration. Semantic protocol `p1-09-semantic-1.0.1` excludes the current source repository revision from the semantic payload while retaining it in provenance. This corrects the demonstrated replay failure after the P1-09 commit. Candidate `8e8e6c62...e177` is explicitly accepted and pinned in tracked evaluator code; it is not regenerated from the ignored run. Runtime comparisons use the new 1.0.1 accepted run, reject any reference hash/protocol drift, and must return `MATCH`.

Final re-acceptance passed targeted evaluation 17/17, security 68/68, full regression 356/356 and independent `phase0:verify` 356/356, with zero failure, skip or blocked check. The approved project-local FFmpeg and provisioned portable Python were used; the broken local `.venv` is a workstation limitation and was not changed. Dataset validation retains the same 21 legacy warnings. These release gates are implementation/reproducibility evidence rather than scientific accuracy evidence.

The architecture stabilization task is closed. P1-10 has met the official roadmap prerequisites and is ready to start, but remains unimplemented and `PLANNED`; it may orchestrate the accepted vertical slice only without changing these evaluation semantics.
