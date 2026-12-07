# P1-10 Evidence-Complete Vertical Slice

Status: implementation `PASS`; operational evaluation `EVALUATED`; scientific evaluation `NOT_EVALUATED`.

## One-command boundary

```powershell
npm run vertical-slice:run -- --run-name <new-run-name> --json
```

The command configures the provisioned project-local portable Python when `SMARTSTORE_PYTHON` is unset and enables the supported project-local FFmpeg discovery. It validates the environment, complete Site03 manifest/assets and video metadata before any model stage. It then executes the fixed two-camera sensor0 subset, frames `[0,100)`, through detection, ByteTrack, geometry, OSNet appearance, hybrid association and operational evaluation.

Existing run names are never overwritten. A failure stops downstream execution and the outer bundle is not published as complete. Individual upstream packages retain their own atomic/integrity behavior.

## Executed evidence

The verified clean post-commit run `p1-10-postcommit-fe56124` uses source revision `fe5612475f9e34bd3e6958766a83bc0d14213b40` with working tree `CLEAN`. Its 86-entry ignored evidence manifest verifies 86/86 referenced stage reports, manifests, artifacts, visualizations, the outer Experiment Contract and run report. Earlier runs, including `p1-10-evidence-complete-20261203`, remain preserved rather than overwritten.

| Result | Actual |
|---|---:|
| Requested/processed frames | 200/200 |
| Detections | 360 |
| Local-track records | 197 |
| Valid spatial intersections | 188/189 |
| Appearance embeddings | 189/189 |
| Tracklets | 7 |
| Accepted cross-camera links | 0 |
| Ambiguous candidates | 2 |
| Anonymous singleton Global IDs | 7 |
| End-to-end before publication | 45.613212 s |

The runtime is a single CPU host measurement, not a throughput or real-time claim. Physical synchronization remains `UNVERIFIED`. The two ambiguous candidates and zero-link result are retained; no threshold tuning occurred.

## Baseline separation

The post-commit P1-10 evaluator output is `FRESH_PIPELINE`, `NOT_ACCEPTED_FRESH_RUN` and `NOT_COMPARABLE_FRESH_INPUTS`. Its normalized hash is `eadcb9d3bdda760bfa8b51c64dccd8455e49fdfd76ca9c263a0d71d969d2663a`. The accepted P1-09 semantic hash remains `8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177`; the historical hash `d61f68990983428d555f8ee326f4f124f23b0566a2d857057cd3c540488dbbb5` remains preserved.

## Verification

- vertical-slice integration/failure paths: 6/6;
- evaluation: 18/18;
- security: 68/68;
- full regression: 364/364;
- `phase0:verify`: 364/364;
- zero failure, skip or blocked check.

The existing 21 dataset warnings, broken local `.venv`, unverified physical synchronization, unavailable scientific correspondence and unimplemented P2-03 fusion remain explicit non-blocking limitations.
