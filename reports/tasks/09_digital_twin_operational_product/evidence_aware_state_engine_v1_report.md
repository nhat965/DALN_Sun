# Evidence-Aware State Engine v1

## Stage 1–2 receipt

- Branch: `feature/evidence-aware-state-engine-v1`
- Base: `32c78cdfc66a236cf2d0d4d8377935d7ea9ea9d3`
- Scope: canonical observation envelope, evidence evaluator, deterministic reducer, immutable snapshot, conflict records and rollback.
- Tests: focused `10/10 PASS`, syntax `PASS`, `git diff --check PASS`.
- Release boundary: `SIMULATION_ONLY`; real replay `NOT_RUN`; ground truth `BLOCKED`; business impact `CANDIDATE_OR_BLOCKED`.

The implementation does not read POS, inventory rows, PII, private handoff data or real-store data. Synthetic observations are explicitly marked `SYNTHETIC` and cannot become verified evidence.

## Known baseline limitation

The approved integration-product baseline does not contain `docs/INDEX.md`, `docs/ARCHITECTURE_LOCK.md`, the architecture JSON named in the task prompt or the collaboration handoff report. This is recorded as a missing-document baseline finding. No replacement governance document was invented.

## Stage 3–7 API and dashboard

- Added `/store/evidence-state.json` through the existing modern data boundary.
- Default response is `SIMULATION_ONLY` with candidate inventory-risk decision and deterministic replay.
- `?conflict=1` preserves both source values, returns `HOLD_FOR_REVIEW`, and leaves alert/work item open.
- Focused tests: 12/12 PASS. Frontend dependency install and production build PASS. Route smoke returned HTTP 200.
- No PR #8 code was copied. No real data was read.

## Stage 8 synthetic performance

- Reducer average: `0.2425 ms` over 1,000 reductions of two synthetic observations.
- Full replay bundle average: `0.7642 ms` over 1,000 runs.
- API smoke average: `1.7653 ms` over 100 local HTTP requests.
- Process memory at measurement: RSS `117,489,664` bytes, heap used `31,960,408` bytes.
- These are synthetic engineering measurements only. They are not a production capacity or real-store latency claim.
- Contracts 19/19, manifest validation exit 0 with existing warnings, frontend build and diff check passed on commit `976586d`.

## Pull request and remote CI

- PR: https://github.com/nhat965/DALN_Sun/pull/15
- Target: `integration-product`
- Remote run `52935164507`: PASS.
- The workflow checked out the PR head, installed root/frontend dependencies, ran syntax checks, contracts, manifest validation, frontend build, route smoke and release-boundary checks.

## Traceability hardening

- Decisions now retain source manifest references in addition to observation references.
- Work items carry a deterministic replay reference derived from the snapshot checksum.
- Focused tests remain 12/12 PASS. Remote CI run `52935528458` passed on head `6efbeec4701f54d5f6cfa217ea19f9af5635f902`.

## Invariant hardening

- Added repeated permutation invariance, duplicate accounting and API redaction assertions.
- Focused state/API suite is now `13/13 PASS`.
- Remote CI run `52935975319` passed on head `38eeaf3a03c8c7f5c8b5448e9335248206524580`.
