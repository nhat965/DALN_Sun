# Testing

## P2-04 anonymous analytics acceptance

`npm run test:analytics` runs 29 deterministic synthetic numerical/geometry/contract fixtures and four verified P2-03 saved-artifact integration, replay and failure-atomicity tests. Four analytics filesystem/contract cases are also included in `npm run test:security`; analytics unit and real suites are included in `test:all` and `phase0:verify`. The new contract dispatch case brings `test:contracts` to 19 tests. P2-04 closure passed analytics 33/33, contracts 19/19, fusion 34/34, association 29/29, evaluation 18/18, security 76/76, full regression 440/440 and `phase0:verify` 440/440, all with zero failures, skips or blocked checks.

## P2-03 fusion acceptance

The P2-03 acceptance run adds `npm run test:fusion`: 26 deterministic analytical/contract tests plus four verified P1-10 saved-artifact integration and failure-atomicity tests. Fusion security cases are also included in `npm run test:security`; fusion unit and real-data suites are included in `npm run test:all` and `npm run phase0:verify`. The 2026-12-03 closure passed fusion 30/30, association 29/29, evaluation 18/18, contracts 18/18, security 72/72, full regression 398/398 and `phase0:verify` 398/398, all with zero failures, skips or blocked checks.

The post-P2-03 strict-wire review adds four fusion tests for spatial-disagreement reporting and Prediction Record 1.0.0/1.1.0 compatibility dispatch. The corrected gate is fusion 34/34, contracts 18/18, security 72/72, full regression 402/402 and `phase0:verify` 402/402, all with zero failures, skips or blocked checks.

Status date: 2026-11-29. P0-05 defines isolated suites and clean-clone behavior. P0-06 adds video inspection. P0-07 adds capability-scoped Python decoding tests, Node/Python boundary security tests, and a real six-video full-decode test without making the clean suite depend on Python CV or FFmpeg.

## Test architecture

The original 94 tests were audited by file and dependency. They map to five non-overlapping classifications:

| Suite | Original tests | Current scope | Raw data | External capability |
|---|---:|---|---|---|
| `unit` | 43 | Manifest rules plus rational timebase, timestamp, packet-ordering, and FFprobe JSON logic; 57 tests after P0-06 | No | Node and locked npm dependencies |
| `synthetic` | 10 | Pipeline, CLI, profile/STL fixtures plus mocked FFprobe process, timeout, stream-selection, Unicode-path, partial-result, discovery, and alignment cases; 32 tests after P0-06 | No | Writable OS temporary directory |
| `environment` | 11 | Discovery, version/status logic, doctor CLI parsing | No | Current Node process; mocked commands except one Node smoke test |
| `security` | 27 | Filesystem controls plus 3 decoder authorization/boundary cases; 33 tests after P0-07 | No | Filesystem link capability and temporary directory |
| `decoding-unit` | 0 | 9 Python frame-contract, rational timing, crop/mapping, color, and boundary tests | No | Project Python with locked CV profile |
| `decoding-synthetic` | 0 | 5 generated tests covering FFV1 full decode, H.264 B-frame presentation order, frame color/order, early cleanup, and truncated input | No | Project Python CV profile and FFmpeg/FFprobe |
| `dataset` | 3 | Site03/profile, MP4/projection, packet inspection, and fresh full decoding; 5 tests after P0-07 | Yes | Approved Site03 assets, Python CV profile, FFmpeg/FFprobe |

P0-05 adds 15 tests: 94 to 109. P0-06 adds 25 more: 134 total. P0-07 adds 3 Node security, 9 Python unit, 5 Python synthetic, and 1 real-dataset test. Final P0-07.1 evidence is 133/133 for `test:clean`, 152/152 for `test:all`, 33/33 for `test:security`, 14/14 for `test:decoding`, and 5/5 for `test:dataset`, all with zero failures, skips, or blocked checks. The earlier `EPERM` run remains historical evidence and is not used for acceptance.

Tests do not require network during execution. `npm ci` and Python bootstrap installation may require network and are installation steps, not test dependencies. The original Node unit/synthetic and `test:clean` contract still do not require Python CV or FFmpeg. `test:decoding` explicitly requires the locked CV profile and FFmpeg/FFprobe. Its videos are generated in the OS temporary directory and never committed. When using the ignored local toolchain on this machine, set `SMARTSTORE_USE_PROJECT_TOOLS=1` in the same process before decoding/full gates; otherwise configure the portable `SMARTSTORE_FFMPEG_DIR` option. `test:dataset` performs non-mocked packet inspection and a fresh full decode of all six approved videos; it does not trust a previous generated report.

`npm run test:detector` runs pure Python detector tests, model/output security tests, and one non-skipped real Site03 inference integration. It additionally requires the exact ignored YOLOX-Tiny ONNX artifact described in `PERSON_DETECTION_BASELINE.md`. The `detector-unit` and `detector-security` suites do not require the real weight; the `detector-real` gate does. Generated predictions and visualizations stay under ignored `reports/generated/person-detection/`.

## Commands

```powershell
npm run test:unit         # no raw data
npm run test:synthetic    # generated synthetic fixtures and temporary files
npm run test:environment  # environment-doctor logic, not full machine readiness
npm run test:security     # no skips permitted for security acceptance
npm run test:decoding     # Python unit + temporary synthetic video decode
npm run test:dataset      # requires approved Site03 raw assets
npm run test:clean        # unit + synthetic + environment + security + metadata manifests
npm run test:all          # clean scope plus real-dataset tests
npm test                  # compatibility alias for test:all
```

On Windows, check file-symlink capability before a long acceptance run. This creates only a synthetic sentinel under the OS temporary directory and removes the directory in `finally`:

```powershell
node -e "const fs=require('fs'),os=require('os'),path=require('path');const d=fs.mkdtempSync(path.join(os.tmpdir(),'smartstore-symlink-preflight-')),t=path.join(d,'sentinel.txt'),l=path.join(d,'link.txt');try{fs.writeFileSync(t,'synthetic');fs.symlinkSync(t,l,'file');if(!fs.lstatSync(l).isSymbolicLink()||path.normalize(fs.realpathSync.native(l))!==path.normalize(t))throw new Error('symlink verification failed');console.log('file-symlink capability: PASS')}finally{fs.rmSync(d,{recursive:true,force:true})}"
```

An `EPERM` result is a blocked capability, not a passed test. Check Developer Mode and the process token as described in `ENVIRONMENT_SETUP.md`, restart the process after the user-approved policy change, and retry once. Do not loop indefinitely, substitute a junction/mock, or change the runner to ignore the skip.

Add `-- --json` to any command backed by `run_test_suites.mjs` for a machine-readable report. It includes suite, classification, total/pass/fail/skip/blocked counts, duration, exit code, external dependencies, raw-data availability, platform information, and tested Git commit.

The runner exits `0` only when all requested tests/checks pass. It exits `1` for test failures, manifest-check failures, or a skipped required security check, and `2` for invalid runner usage. `test:clean` explicitly excludes real-dataset evidence. `test:all`, `test:dataset`, and `phase0:verify` require raw data and must fail when it is absent.

## Synthetic fixture policy

- Every generated fixture is labeled or named synthetic and contains no personal data.
- Existing tracked metadata examples cover monocular, heterogeneous multi-camera, and stereo shapes.
- Temporary physical assets, malformed manifests, source metadata, MP4 headers, checksums, and paths are created under an OS temporary directory with spaces and Unicode where relevant.
- Cleanup validates that the target is a child of the OS temporary root and removes only the directory created by that test.
- The tracked tetrahedron is a small text STL with explicit synthetic provenance; no binary video fixture is committed.
- Tests do not write to `datasets/raw`, the legacy manifest, calibration files, or generated-report directories.

## Negative coverage

Executed coverage includes structural required/type/enum/range/checksum/frame-rate/sensor failures; duplicate IDs; broken and wrong-type references; ownership; exact revisions and prefix collisions; cross-site assets; ground-truth and coordinate references; grid/FPS/synchronization consistency; unauthorized roots; path traversal and Windows path forms; real link/junction escapes; missing/directory/empty/unreadable-hash/size/hash/no-checksum/not-acquired physical states; pipeline short-circuiting; legacy and profile security boundaries; and CLI exit-code behavior.

Unified Dataset Manifest `1.0.0` has no quaternion or transform entity. P0-08 therefore tests quaternion/transform semantics through the additive Calibration Contract `1.0.0`, without mutating the manifest version. A portable permission-denied regular-file fixture is also unavailable on current Windows because the owner can still read files after basic mode changes; the deterministic streaming-read failure classification is tested through the physical validator's injected reader boundary.

## Calibration suites

```powershell
npm run test:calibration
npm run verify:calibration
```

`calibration-unit` covers quaternion order, invalid matrices/quaternions, transform composition/inversion, point versus direction, pixel affine transforms, and official monomial order. `calibration-synthetic` covers pinhole and polynomial round trips, domain rejection, malformed parameters, and unsupported models. `calibration-real` authorizes and parses all twelve approved sensor assets through the secure Node→Python chain. The Node security suite covers traversal, unauthorized roots, cross-site scenes, malformed/excessive JSON, and the JSON-only Python boundary. The dataset suite runs the same full six-camera readiness chain.

Calibration Python suites are part of `test:all` but not `test:clean`, because the clean-clone contract intentionally requires only Node/npm dependencies. Security fixtures remain in `test:clean` and must have zero skips. Generated reports are not test inputs and stay ignored.

## Missing dataset contract

When `datasets/raw/perceive` is absent:

- Unit, synthetic, environment, security, metadata-manifest, and `test:clean` scopes remain runnable.
- `validate:manifests` remains structural/semantic only and does not claim physical readiness.
- `validate:dataset` reports `AUTHORIZED_ROOT_MISSING` as physical `BLOCKED`, readiness `NOT READY`, and exits non-zero.
- `test:dataset`, `test:all`, and `phase0:verify` exit non-zero.
- No command searches another drive, downloads data, substitutes synthetic assets, or reports real-dataset success.

Acquire Perceive assets only from the documented publisher source under its recorded CC BY-NC 4.0 non-commercial research/education scope. Verify the manifest paths and publisher checksums locally. Raw assets must remain outside Git.

## Clean-clone verification

The acceptance procedure uses `git clone` from the local repository into a fresh OS temporary directory whose path contains spaces and Unicode. It does not copy the working directory.

1. Confirm clone HEAD equals the final candidate commit and `git status` is clean.
2. Confirm raw/processed data, `.tools`, `.venv`, `node_modules`, weights, checkpoints, and generated reports are absent.
3. Run `npm ci` from `package-lock.json`.
4. Create a new clone-local `.venv` with `scripts/setup_environment.ps1 -Profile dev -DoctorScope core`; do not reuse the original environment.
5. Run the core environment doctor, each non-dataset suite, `validate:manifests`, and `test:clean`.
6. Confirm security reports zero skipped/blocked checks and uses real symlink/junction fixtures.
7. Run `validate:dataset`, `test:dataset`, and `phase0:verify`; each must fail because raw assets are absent.
8. Confirm the clone remains clean except ignored installation artifacts, then remove only that verified temporary clone.

This is a clean-clone verification on the current Windows host, not proof for a new machine, Linux, macOS, or a different filesystem/security policy. System Git, Node, npm, CPython, and network access for installation remain prerequisites.

## Full project gate

`npm run phase0:verify` retains its real-data scope: full Site03 validation, MP4 inspection, projection sanity check, and all tests. Clean verification does not replace it. Test coverage is engineering evidence only; it is not AI accuracy, production readiness, or proof that no defects remain.

P0-07 preserves generated reports as evidence outputs rather than test inputs. The dataset suite always launches a new worker, verifies all 3,000 frames and 6,000 regions, and checks PTS/count/dimension consistency. `test:clean` intentionally excludes the Python decoding suites, while `test:all` and `phase0:verify` include them.
