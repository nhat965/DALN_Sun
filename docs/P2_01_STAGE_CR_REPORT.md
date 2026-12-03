# P2-01 Stage C-R — acceptance closure, 2026-12-03

**Stage C: PASS_WITH_WARNINGS. Scientific evaluation: NOT_EVALUATED. P2-01 remains incomplete / PARTIALLY IMPLEMENTED.**

The user explicitly authorized only tests/person_detection_dataset.test.mjs (YOLOX) and tests/appearance_reid_dataset.test.mjs (OSNet), including their established official full-regression scope. Canonical master remains at b4cad5e259f3cecad46177d81c47189b7d58f5d2, ahead17/behind0. No commit, push or staging. No NVIDIA prediction, training, metric scoring, download or dependency installation.

## Review and minimal correction

All 35 original Stage C source/doc changes, including the 23 new files outside ordinary Git diff, were reviewed. Fifteen historical schema files remain byte-identical to HEAD. Common 1.1.0 adds only explicit mono coordinates plus version metadata; Prediction/Artifact 1.2.0 dispatch separately and exclude GT mode. Existing schemas and Perceive runtime behavior are preserved. The unknown-version fixture still asserts rejection/error code using 1.3.0; mono fixture edits preserve coordinate-consistency purpose.

Two concrete GT-boundary issues were reproduced in an isolated synthetic source: pathname hashes before/after did not prove the consumed content if replaced/restored; GT video timeline probes did not independently reauthorize their assets. The small fix adds consumed-stream SHA/byte checks and reuses authorize_asset for GT videos and the final raw-path check. Six added regression tests verify replacement/restoration, growth, truncation, video integrity, unchanged output and FRAMES/GT pathway separation. The original global 64 MiB limit, schemas, pilot, parameters and output semantics are unchanged.

Real symlink and junction substitutions inside synthetic temporary fixtures fail closed. Strict worker modes and request/record allowlists exclude GT from the frame/prediction pathway. These are application controls, not an OS sandbox: workers have the same account's filesystem permissions, and external FFmpeg assumes a trusted immutable raw tree while running. No broad security redesign was introduced.

## Fresh execution evidence

Portable Python 3.12.10, OpenCV 5.1.0 DNN CPU FP32 and existing project FFmpeg were used. Models/parameters are unchanged. The inference-restriction variable is removed only in authorized child execution environments.

| Command/check | Observed result |
|---|---|
| node --test --test-reporter=tap tests/person_detection_dataset.test.mjs | 1/1 passed, 0 failed/skipped/blocked, exit0; 4.675s |
| node --test --test-reporter=tap tests/appearance_reid_dataset.test.mjs | 1/1 passed, 0 failed/skipped/blocked, exit0; 10.912s |
| npm run phase0:verify (includes official npm test/full regression) | 515/515 passed, 0 failed/skipped/blocked, exit0; 159.402s |
| npm run test:physicalai | 58/58 (14 Node,28 Python,16 source security), exit0 |
| node scripts/run_test_suites.mjs contracts --json | 19/19, exit0 |
| node scripts/run_test_suites.mjs security --json | 92/92, exit0 |
| Official physicalai-scene041 full manifest profile | 0 failures/blocks,2 known semantic warnings, exit0 |
| Environment Doctor | 13 PASS,0 required failures; CUDA optional unavailable |
| Ruff --no-cache,16 syntax checks,pip check,npm ls --all --json,git diff --check | pass; no installation |

YOLOX uses Perceive Site03 C0001020_v1/sensor0 source frame0; one successful observation, zero detections is the actual unchanged test result, not a scientific score. OSNet consumes the existing P1-05/P1-06 Site03 two-camera [0,100) evidence:197 track records,189 embeddings,8 ineligible,0 processing failures. Maximum embedding difference to the accepted local reference is0.0 in both focused and full-regression runs, within the existing test tolerance1e-6. All outputs use fresh PID/timestamp directories and are inventoried.

Runtime weights: models/yolox/0.1.1rc0/yolox_tiny.onnx SHA427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7; models/appearance-reid/osnet_x0_25_market1501_opset17.onnx SHAafec46de284d0f11f4c3e74082f75499bd59f914cc6f4aebd5dd2cf1a1a8f503. Historical OSNet checkpoint is verified but not loaded/converted. Exact absolute paths, sizes, hashes and scopes are in model-regression-preflight.json.

The deliberate restricted-runner check still reports0 executed/1 blocked and exit1 without launching a model. Pre-fix focused synthetic reproduction reports4 failures/2 passes: two demonstrated missing protections and two checks requiring the new earlier/bounded error behavior. The final suite passes all six. A preflight console encoding error occurred only while printing after completed validations; fresh sealed JSON, later independent checks and all official gates establish the actual results.

## Source and preservation

Two fresh GT normalizations after correction reproduce the original GT/availability hashes and18,611/3,000 records. Only normalize_ground_truth changed; source frame/decoder ASTs are unchanged, so existing full-pilot A/B RGB evidence was retained and revalidated without decoding another3,000 frames. Source calibration and30 FPS runtime binding remain exact; world and scoring capabilities stay disabled.

Before/after verification preserves P1-08/P1-09,86/11/19/204-entry upstream bundles,23/68/56-entry Stage B inventories,all116 original Stage C inventory entries and21 immutable NVIDIA raw assets. Original Stage C inventory SHA remains ccaf2231f61b54f2f44e97d8adea9e41b0d5bb5970446a2a439955ad873e6c7c, matching the prior conversation anchor; this is not external signed authentication. Perceive invariants remain0 links,2 ambiguous,7 singleton IDs,188 valid/9 missing positions(3 terminated),10 segments,0 interpolation.

## Review handoff

Fresh evidence is separate: reports/generated/physicalai-integration/p2-01-stage-cr-20261203/. It contains the detailed A–R report, security review with line references, focused/full logs, model/output inventories, schema/AST review, source revalidation, preservation, resource accounting, complete final changed-file inventory,review snapshot/diff and verified inventory/detached seal. Exact inventory SHA/count are returned in the final handoff. Original Stage C evidence is not overwritten.

Technical implementation is ready for human review and a separately requested commit. Unknown annotation completeness,box evaluation protocol,world semantics and physical synchronization remain explicit scientific limitations. P2-01 is not PASS and later roadmap dependencies are not cleared. Stage D requires separate protocol/eligibility review and explicit bounded NVIDIA inference/scoring authorization; it is not started here.
