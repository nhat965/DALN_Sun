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

Two semantic replays are constructed from the same verified inputs. Timestamps, wall-clock runtime and output run name are excluded before canonical key ordering and SHA-256 comparison. The accepted normalized hash is `d61f68990983428d555f8ee326f4f124f23b0566a2d857057cd3c540488dbbb5`; both replays match.

`baseline-reference.json` is immutable by convention: an existing run directory cannot be overwritten, and future comparisons require compatible protocol, scope, input hashes and metric definitions. A changed scope is a new baseline, not an automatic improvement.

## Outputs

The ignored directory `reports/generated/evaluation/p1-09-baseline-accepted/` contains:

- input compatibility, metric readiness and operational reports;
- 24 validated Evaluation Result records;
- the deterministically normalized 910-record Ground Truth copy;
- Experiment Contract 1.0.0 and a complete evaluation bundle manifest;
- baseline reference and reproducibility evidence;
- run report; and
- readiness, operational-accounting and association-outcome SVG visualizations.

The accepted compatibility/readiness/operational/result hashes are respectively `3ff6234a73671f66c1db7166c1755bc6be910dde4651f24bdb5933094e2ba970`, `8e45d069a74b08e30f8ec6e30de8b40c6b335e285b90b43ded0ecacd334e7136`, `0f825fa18409cca61690f4e53e5aec1709ef07a6cc152177acc6f42f6905d3d8` and `79f9eafcf87d52313bef57df5e1898494550d033fbddad9423225b545f39e2cd`.

## Performance and interpretation

The accepted saved-artifact evaluation measured `0.384945 s` for input validation/evaluation and `0.504327 s` end to end on the recorded host. Historical component timings are retained with their original measurement scopes and are never summed into an integrated pipeline latency. This does not establish real-time operation.

## Reproduce

```powershell
npm run evaluate:baseline -- --run-name p1-09-baseline-accepted --json
npm run test:evaluation
```

Run names are path-safe and existing output directories fail closed. Input paths must remain within authorized roots; canonical escapes, partial/malformed/tampered/oversized artifacts, mixed scopes, incompatible configuration and non-finite values fail closed. Ground Truth is evaluation-only and cannot enter prediction or threshold selection.

The post-P1-09 stabilization pins the accepted report, manifest, primary-artifact and auxiliary-artifact SHA-256 values in the tracked evaluation configuration. Semantic protocol `p1-09-semantic-1.0.1` excludes the current source repository revision from the semantic payload while retaining it in provenance. This corrects a demonstrated replay failure after the P1-09 commit. The immutable accepted `1.0.0` artifact remains unchanged at `d61f6899...bb5`; the stabilized candidate is `8e8e6c62...e177` and requires explicit baseline re-acceptance rather than silent replacement.

Final acceptance passed targeted evaluation 15/15, security 68/68, full regression 354/354 and independent `phase0:verify` 354/354, with zero failure, skip or blocked check. Manifest and dataset validation, environment doctor, Ruff, `pip check`, `npm audit --omit=dev` and `git diff --check` are ancillary release gates rather than scientific accuracy evidence.

P1-10 is the next roadmap milestone: one evidence-complete command may orchestrate the already accepted vertical slice without changing these evaluation semantics.
