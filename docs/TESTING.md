# Testing

Status date: 2026-11-28. P0-05 defines isolated suites and clean-clone behavior. P0-06 adds video-inspection unit, synthetic integration, and real-dataset FFprobe coverage while preserving the clean/raw-data boundary.

## Test architecture

The original 94 tests were audited by file and dependency. They map to five non-overlapping classifications:

| Suite | Original tests | Current scope | Raw data | External capability |
|---|---:|---|---|---|
| `unit` | 43 | Manifest rules plus rational timebase, timestamp, packet-ordering, and FFprobe JSON logic; 57 tests after P0-06 | No | Node and locked npm dependencies |
| `synthetic` | 10 | Pipeline, CLI, profile/STL fixtures plus mocked FFprobe process, timeout, stream-selection, Unicode-path, partial-result, discovery, and alignment cases; 32 tests after P0-06 | No | Writable OS temporary directory |
| `environment` | 11 | Discovery, version/status logic, doctor CLI parsing | No | Current Node process; mocked commands except one Node smoke test |
| `security` | 27 | Lexical/canonical paths, real symlinks and junctions, physical files | No | Filesystem link capability and temporary directory |
| `dataset` | 3 | Site03 manifest/profile, six MP4 containers, projection sanity check, and real FFprobe packet inspection; 4 tests after P0-06 | Yes | Approved Perceive Site03 assets and working FFprobe |

P0-05 adds focused synthetic and security cases without removing or weakening any original test. Its verified increase is 15 tests: 94 to 109. P0-06 adds 25 more (14 unit, 10 synthetic integration, 1 real-dataset integration). The final executed totals are 130/130 for `test:clean` and 134/134 for `test:all`, with zero failures, skips, or blocked checks.

Tests do not require network during execution. `npm ci` and Python bootstrap installation may require network and are installation steps, not test dependencies. Unit, synthetic, and security tests do not require Python, FFmpeg, GPU, pretrained weights, generated reports, or project-local portable tools. P0-06 synthetic tests inject FFprobe process results and use synthetic marker files under the OS temporary root; they do not pretend to be real media inspection. `test:dataset` performs the non-mocked FFprobe run on all six approved videos.

## Commands

```powershell
npm run test:unit         # no raw data
npm run test:synthetic    # generated synthetic fixtures and temporary files
npm run test:environment  # environment-doctor logic, not full machine readiness
npm run test:security     # no skips permitted for security acceptance
npm run test:dataset      # requires approved Site03 raw assets
npm run test:clean        # unit + synthetic + environment + security + metadata manifests
npm run test:all          # clean scope plus real-dataset tests
npm test                  # compatibility alias for test:all
```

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

Schema `1.0.0` has no quaternion or transform entity, so it cannot accept or reject a manifest quaternion. Quaternion convention and validation belong to P0-09 and must not be fabricated in P0-05. A portable permission-denied regular-file fixture is also unavailable on current Windows because the owner can still read files after basic mode changes; the deterministic streaming-read failure classification is tested through the physical validator's injected reader boundary.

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

For P0-06, the final `phase0:verify` run passed and included the real six-video FFprobe integration. `test:security` separately passed 30/30 with zero skips/blocks. The generated inspection report is evidence output, not an input fixture.
