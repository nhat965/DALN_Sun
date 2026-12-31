# Evidence-aware state v1 · simulation review

[PR #15](https://github.com/nhat965/DALN_Sun/pull/15) targets `integration-product` at `32c78cdfc66a236cf2d0d4d8377935d7ea9ea9d3`. The tested source is `31057e864bec30d05f5813973b60efcdb6fb33a7`. The development receipt is a later documentation change. Review remains with the contract and dashboard maintainers.

## Operational result

At the end of the modeled 0–240 second window the existing command dashboard flags VN-MAT-01 on the specialty shelf in product-low. The two synthetic signals share a fixture assumption. The projection verifies the floor, placement period, zone coverage and modeled calibration reference. Coverage alone provides no evidence of actual stock.

The SS-06 comparison moves arrival from day 1 to day 0. In the seven-day simulation this changes stockout days from 1 to 0 and units ordered from 8 to 16. The trial finishes with 5 units on hand and 8 pending. The dashboard shows both outcomes. The overview link opens the existing inventory workspace with the same fixture, zone, SKU, stockout objective, arrival day, daily demand and order size. It does not place an order. The decision remains CANDIDATE. The alert and work item are OPEN and unassigned.

| GET on /store/evidence-state.json | HTTP | Action |
| --- | --- | --- |
| No flags | 200 | Candidate with the existing replenishment comparison |
| ?conflict=1 | 200 | HOLD_FOR_REVIEW, both source values retained, no forecast |
| ?stale=1 | 200 | BLOCKED, no replenishment work or forecast |
| Duplicate, unsupported or invalid flags | 400 | Sanitized error |
| Foreign Origin or POST | 403 or 405 | Access denied |

## Scope and evidence

The [manifest](evidence_aware_state_engine_v1_manifest.json) lists all 23 changed paths and pins 21 unchanged dependencies at the product base. The [receipt](evidence_aware_state_engine_v1_receipt.json) records stage results, the other 22 Git blob SHA-256 digests, three replay variants, branch-aware exclusions and rollback proof. Its own digest belongs in the PR body. The [ADR](../../../docs/ADR_EVIDENCE_AWARE_STATE_V1.md) records the v1 bounds, contract mapping, compatibility and review requirements.

The engine uses the existing contracts, retail dashboard, replay2d and modern frontend boundaries. It uses the modeled store projection read-only. The integration reference at 6f894909ea4bd6d92208e6c10dd1cbec0eda6e89 supplied four governance documents absent on this product base. The feature imports no runtime patches from that reference or from PRs #8, #12 or #13. The original working tree, backup, sealed evidence, historical data and storage budgets remain outside this diff.

## Verification on 2026-12-31 UTC

[Source CI run 52947608416](https://github.com/nhat965/DALN_Sun/actions/runs/52947608416) checked merge ref `e06f5de158b63d44b6c1c2d86f0e2545e4e40276` and confirmed its PR parent. The source run verified the inverse patch. Its final receipt check was explicitly NOT_RUN during draft revalidation. The subsequent evidence commit must match the recorded totals, syntax paths, HTTP outcomes and replay digests with the current CI logs before review. CI on this PR provides no check for PR #8.

| Check | Local | Source CI |
| --- | --- | --- |
| Root and frontend npm ci | Both exit 0 | Both exit 0 |
| State, API, branch selection and rollback invariants | 47/47 | 47/47 |
| Dashboard evidence and workspace | 10/10 | 10/10 |
| Handoff metadata in memory | 6/6 | 6/6 |
| Contracts | 19/19 | 19/19 |
| Node syntax in the state preflight | 13/13 | 13/13 |
| Loopback smoke | Three HTTP 200 | Three HTTP 200 |
| Manifest validation and frontend build | Both exit 0 | Both exit 0 |
| Modern server, context and SS-06 compatibility | 14/14 | NOT_RUN |
| Selected synthetic timeline and DT-02 semantics | 4/4 and 1/1 | NOT_RUN |
| Whitespace and inverse patch | PASS | PASS |

Manifest validation retained 18 warnings across five manifests. Six concern calibration revisions, ten concern metadata consistency, one concerns coordinate units and one concerns stereo layout. Physical validation was not run. Rollup retained its Zod annotation and chunk-size warnings. No broad data-dependent suite was requested for these changes. The older Vertical Slice, zone, decision and canonical ShopMap tests do not exist on this revision. Their status is NOT_RUN. The handoff metadata validator is present and was checked.

Chrome used a temporary empty data root. Desktop and mobile checks covered layout, keyboard disclosure, SKU navigation, stale and conflicting responses, mismatched placement, altered quantities, an altered replay digest and recovery by retry. The final navigation check started from a saved layout, another zone and a five-day ETA. The link restored day 0, one item of demand per day and eight items per order even after reload. With duplicated balances, a different unit or mismatched placement, the action stayed hidden. At 320, 390 and 1280 pixels the document fit the viewport. UI snapshots and build output remain outside Git.

## Session and recovery checks

At f7ffc9c an in-memory diagnostic varied the two modeled claims across eight binary conditions including conflict, expiry, clock progression, calibration, source revision, privacy, shelf and duplication. All 256 combinations passed checks on the incremental, empty follow-up and combined batches. Each of the 768 checks included reverse ordering, JSON round trip, input immutability and rollback. The focused suite checks the 1,000-observation boundary with 500 pairs one simulated second apart. At the closing watermark 120 readings remain current and 880 are retained as expired. A new distinct observation is refused. A duplicate is rejected without consuming another observation slot.

## Deterministic result

Both passes independently reduce, select work, project and hash the public state. The retained source snapshot, clock and placement remain separate from the SS-06 forecast calendar. The browser checks the public digests before offering a comparison. SHA-256 does not prove authenticity or independence.

| SHA-256 | Value |
| --- | --- |
| Input | `245372c7e204d1ddabbf69a8b7a12ca426b4635f5213a39e01bfb147640ac4fb` |
| Observed before and after | `c86a6872bc19b8a572aa39613b75bd0ccaf733d2478e9f4e5534af6f2ebbda67` |
| Simulated | `85f566d81bb59505cb7aadfdc573bd3503af366575a877d5055a708ed4030a78` |
| Replay | `8f25385f511840fb8807aab2b56613531e00f5f719335099b79960d1f9628978` |

## Synthetic performance

Windows x64, Node v24.16.0, two aggregate observations and ten warm-up calls per operation. Loopback measurements include HTTP and JSON decoding.

| Operation | Samples | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Reducer | 500 | 0.4475 | 0.7543 |
| Snapshot SHA-256 | 1000 | 0.0343 | 0.0392 |
| Complete two-pass replay | 200 | 3.153 | 4.0101 |
| Loopback API | 100 | 4.5107 | 7.3163 |

V8 serialized the observations in 1954 bytes and the internal snapshot in 4021 bytes. JSON response size was 5606 bytes. Successive batches of 100 retained bundles changed process heap by 137752, 453528, 561824 bytes. The receipt includes RSS and heap measurements taken after garbage collection on both sides of each batch. These samples include process overhead and variance. No production throughput or physical accuracy follows from them.

## Reproduce and roll back

Use a clean checkout of the feature with its evidence commit and the pinned base available. Run `npm ci` and `npm --prefix frontend ci`, then the commands in the receipt. Run `node scripts/verify_evidence_state.mjs --receipt` to verify the Git sources, metadata, current outputs and tested source rollback. Run `node scripts/verify_evidence_state.mjs --rollback` for the complete evidence revision. Verification uses a temporary Git index, leaving the checkout untouched. The restored tree must be `7dd02dccebbf3e009346c808fd0c983e3bd90738`.

Close the unmerged PR to withhold the change. If merged later, revert the complete feature through a reviewed revert PR on the product line and rerun the baseline checks. There is no data migration. Keep origin/integration and the backup ref unchanged.

## Review log and release

At de41cb4 the manifest omitted frontend/start.mjs and listed two unused paths. The early workflow did not run state checks. The original development receipt remains in Git history. Negative tests reproduced cross-store mixing, lost holds, stale work, tampered predecessors and a simulated copy identical to observation. Independent review also found cross-shelf aging, incomplete bindings, placeholder identifiers, stale conflict revisions and client integrity gaps. Focused fixes and failure-path reruns are recorded by stage in the receipt.

After the first receipt at 02e8688, additional probes found lost references in simultaneous shelf conflicts, channel drift, tick reuse, policy changes and a public helper accepting substituted decisions. Revised conflict records retain the union of affected claims. A changed channel or clock requires review. A refresh cannot extend the original evidence window. Only replay can run the shelf projection. Independent synthetic QA at f7ffc9c confirmed all four input variants and the corrected failure cases. Whole-overview tests subsequently caught a duplicate balance and a navigation mismatch. The earlier receipt remains available in Git with its digest recorded in the current receipt.

Review of 0cbf375 confirmed the dashboard comparison and raised a draft workflow gap. The workflow now includes the ready_for_review event. A draft marked REVALIDATION can defer receipt verification only while it remains a draft. A ready event must verify the recorded results against the checked revision.

The mode stays SIMULATION_ONLY. realDataReplay is NOT_RUN, groundTruthRelease is BLOCKED and businessImpactRelease is CANDIDATE_OR_BLOCKED. Only modeled aggregates and in-memory diagnostic fixtures were exercised. No real POS, inventory, transaction rows, PII, private handoff root, raw images or videos were read. No external pilot or canonical storage qualification was performed.
