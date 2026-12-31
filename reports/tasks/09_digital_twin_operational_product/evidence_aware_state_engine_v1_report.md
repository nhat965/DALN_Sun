# Evidence-aware state v1 · simulation review

[PR #15](https://github.com/nhat965/DALN_Sun/pull/15) targets `integration-product` at `32c78cdfc66a236cf2d0d4d8377935d7ea9ea9d3`. The tested source is `a424cbaeaf49566c3ad727655965e5d1dfc889d7`. The development receipt is a later documentation change. Review remains with the contract and dashboard maintainers.

## Operational result

At the end of the modeled 0–240 second window the existing command dashboard flags VN-MAT-01 on the specialty shelf in product-low. The two synthetic signals share a fixture assumption. The projection verifies the floor, placement period, zone coverage and modeled calibration reference. Coverage alone provides no evidence of actual stock.

The SS-06 comparison moves arrival from day 1 to day 0. In the seven-day simulation this changes stockout days from 1 to 0 and units ordered from 8 to 16. The trial finishes with 5 units on hand and 8 pending. The dashboard shows both outcomes. The overview button opens the existing inventory workspace with the same fixture, zone, SKU, stockout objective, arrival day, daily demand and order size. It does not place an order. The decision remains CANDIDATE. The alert and work item are OPEN and unassigned.

| GET on /store/evidence-state.json | HTTP | Action |
| --- | --- | --- |
| No flags | 200 | Candidate with the existing replenishment comparison |
| ?conflict=1 | 200 | HOLD_FOR_REVIEW, both source values retained, no forecast |
| ?stale=1 | 200 | BLOCKED, no replenishment work or forecast |
| Duplicate, unsupported or invalid flags | 400 | Sanitized error |
| Foreign Origin or POST | 403 or 405 | Access denied |

## Scope and evidence

The [manifest](evidence_aware_state_engine_v1_manifest.json) lists all 23 changed paths and pins 25 unchanged dependencies at the product base. The [receipt](evidence_aware_state_engine_v1_receipt.json) records stage results, the other 22 Git blob SHA-256 digests, three replay variants, branch-aware exclusions and rollback proof. Its own digest belongs in the PR body. The [ADR](../../../docs/ADR_EVIDENCE_AWARE_STATE_V1.md) records the v1 bounds, contract mapping, compatibility and review requirements.

The engine uses the existing contracts, retail dashboard, replay2d and modern frontend boundaries. It uses the modeled store projection read-only. The integration reference at 6f894909ea4bd6d92208e6c10dd1cbec0eda6e89 supplied four governance documents absent on this product base. The feature imports no runtime patches from that reference or from PRs #8, #12 or #13. The original working tree, backup, sealed evidence, historical data and storage budgets remain outside this diff.

## Verification on 2026-12-31 UTC

[Source CI run 53007412415](https://github.com/nhat965/DALN_Sun/actions/runs/53007412415) checked merge ref `f760b0f6c7368aecf57e85e5d8aa3d1143d8a7a5` and confirmed its PR parent. The source run verified the inverse patch. Its final receipt check was explicitly NOT_RUN during draft revalidation. The subsequent evidence commit must match the recorded totals, syntax paths, HTTP outcomes and replay digests with the current CI logs before review. CI on this PR provides no check for PR #8.

| Check | Local | Source CI |
| --- | --- | --- |
| Root and frontend npm ci | Both exit 0 | Both exit 0 |
| State, API, branch selection and rollback invariants | 85/85 | 85/85 |
| Dashboard evidence and workspace | 28/28 | 28/28 |
| Handoff metadata in memory | 6/6 | 6/6 |
| Contracts | 19/19 | 19/19 |
| Node syntax in the state preflight | 13/13 | 13/13 |
| Loopback smoke | Three HTTP 200 | Three HTTP 200 |
| Manifest validation and frontend build | Both exit 0 | Both exit 0 |
| Modern server, context and SS-06 compatibility | 14/14 | NOT_RUN |
| Existing SS-06 Chrome and SS-08 isolated startup | 2/2 | NOT_RUN |
| Selected synthetic timeline and DT-02 semantics | 4/4 and 1/1 | NOT_RUN |
| Whitespace and inverse patch | PASS | PASS |

Node 20.20.2 initially failed at Map.groupBy. The reducer now groups with Map and verifies rollback membership on both supported runtimes tested. The temporary OpenJS Windows binary passed the official SHA-256 and Authenticode checks. On this source revision Node 20 ran the backend state suite (85/85), three HTTP cases and the branch preflight (13 syntax checks and 6/6 metadata tests) with the same replay digests as Node 24. The frontend and CI verification used Node 24.

Manifest validation retained 18 warnings across five manifests. Six concern calibration revisions, ten concern metadata consistency, one concerns coordinate units and one concerns stereo layout. Physical validation was not run. Rollup retained its Zod annotation and chunk-size warnings. No broad data-dependent suite was requested for these changes. The older Vertical Slice, zone, decision and canonical ShopMap tests do not exist on this revision. Their status is NOT_RUN. The handoff metadata validator is present and was checked.

Earlier browser checks at 60dd4a9 used a temporary empty data root. Desktop and mobile checks covered layout, keyboard disclosure, SKU navigation, stale and conflicting responses, mismatched placement, altered quantities, an altered replay digest and recovery by retry. The navigation check started from a saved layout, another zone and a five-day ETA. The comparison restored day 0, one item of demand per day and eight items per order even after reload. With duplicated balances, a different unit or mismatched placement, the action stayed hidden. At 320, 390 and 1280 pixels the document fit the viewport. UI snapshots and build output remain outside Git.

## Reconciling shelf advice with the simulated results on a424cba

A shift lead should see the same recommendation as the figures in the shelf comparison. In an intercepted SS-06 response on 95b2d1e, the count fell from one stockout day to zero while the verdict favored the original delivery. Chrome opened the comparison and showed both claims. The normal fixture already gave the correct verdict.

The overview now checks the stockout objective, review requirement, severity, forecast method and dates, control ranges and unit totals. It reconciles the reported differences, including a null relative difference when the original count is zero. The underlying SS-06 model and the public state response did not change. The workspace fetches its own data when opened. This check covers the overview's response only.

Two focused checks failed before the change. All five passed after it. In 20 Chrome cases, 15 inconsistent summaries withheld the comparison and replay confirmation. All 15 recovered after retry, including 13 that previously exposed the action. A valid response still opened the correct comparison. Omitting the separate daily trace or changing an unused narrative did not change the overview. Held and stale states issued no comparison requests.

In a separate in-memory check, each of 178 required summary fields was omitted and then replaced. The loader rejected all 356 cases plus 28 conflicting claims. It also withheld the action on 1,412 damaged state responses and 16 transport or response failures. The retry view displayed no test marker. These tests establish consistency with this synthetic fixture only.

## Evidence behind a multi-shelf hold on 65ad933

A shift lead could see a SKU and zone on a hold even though a cited observation was under review at another shelf. The previous lookup began with the selected shelf name. It could miss a dispute that started elsewhere and included a reading already cited by the decision. Lookup now also starts with those observation IDs. The decision follows the connected revisions in order and includes their manifests. If the readings disagree about a field, the decision, alert and work item show no value for it.

A focused test first failed because the second review was missing. The corrected test covers source and calibration revisions, the creation time of the latest cited event, a later revision, reversed input and rollback. In a separate 384-case comparison on Node 24, 64 directly linked holds gained the missing evidence. Their previously misleading SKU and zone became null. The other 320 outputs were identical, including 64 separate disputes sharing only a secondary shelf and 256 restricted or diagnostic cases with no action. Node 20 produced the same corrected results. Snapshot and action IDs remained stable. All four public flag combinations and the in-memory missing-alert output retained identical JSON and replay digests.

Prior checks at ff4a206 compared partial and complete source renewal under 20 evidence conditions. Node 20 and Node 24 agreed across 640 cases and 1,924 states. Interleaving expiry, late arrivals, revisions and duplicates produced another 1,920 histories and 6,592 state transitions. Both runtimes restored and rolled back those states on the parent. Repeating the interleaved checks on the corrected source with Node 24 preserved both sequences of snapshot digests. These in-memory checks use simulation and diagnostic inputs only.

## Rechecking shelf evidence after navigation on cd178ed

When a shift lead returns from the staffing workspace, the overview now checks the retail scope and shelf evidence again. Previously, all seven quick returns reused cached results and five still offered a trial. A retry after a failed retail request could also reuse a settled or delayed comparison. The two queries now revalidate together. An existing closing count can remain visible during a manual retry. The trial and replay confirmation stay hidden until both checks finish. A fresh review can show its own replay without offering a trial.

The focused cache test failed on the previous revision. In an intermediate build, five disconnects after initial success kept the action visible. Three first loads interrupted during a retail read then reused the pending request. A second focused test reproduced the cancellation failure. The final implementation discards the old comparison on disconnect and cancels a first request with no cached result. The staffing and checkout cache settings remain unchanged.

Chrome 126 exercised 34 cases on the rebuilt dashboard with an empty root. Eleven covered immediate returns, four covered retries after failure, four delayed the original response across retry, ten held a new read across return or reconnect and five interrupted the first load. In the ten delayed cases, a DOM observer saw no trial or replay confirmation while waiting. Five of these cases also repeated forward and back navigation. A failed new retail request could no longer expose the old trial. No external requests or unhandled page errors were observed. The contract still describes one synthetic window. The overview does not poll or prove physical freshness.

## Shelf and equipment contracts on 3c37c7b

A store cannot treat a service request as a shelf balance. The earlier schema accepted 56 invalid combinations in a 144-case comparison. The canonical intake already rejected all 56. No invalid input produced an action. The proposed observation schema now applies the same domain and null rules. The snapshot schema applies them to embedded readings and to observed or retained values. A multi-path conflict can still preserve a shelf status and an equipment status together.

The two new tests failed against the earlier schemas. With the change, 56 observations passed and 88 were rejected. All 24 known values attached to missing or unknown freshness stayed traceable and were excluded from applied state. Node 20 and 24 agreed on the valid digest sequence and on rejection counts for INVALID_PAYLOAD and INVALID_OBSERVATION. Python 3.12.10 with jsonschema 4.23.0 and an offline registry agreed with AJV on the 144 observations and 117 snapshots. Of the snapshots, 69 passed and 48 contained wrong-domain values. Another 1,458 historical transitions reproduced their earlier checksum sequence.

The two schemas are new in this unmerged proposal. Consumers should validate by schema ID and resolve references. A tool that directly inspected the draft root properties or flat value enum needs to follow the definitions in the ADR. An invalid embedded reading fails earlier with INVALID_SNAPSHOT. Valid payloads, state generation and HTTP responses are unchanged. Runtime checks still establish identifier consistency and review history.

### Host clock and language check on 2ac2d8b

On the parent revision, 18 isolated Node 20 and Node 24 processes covered nine time zones. Each compared 216 equivalent timestamps, 108 restorations, 16 invalid timestamps and five modeled outcomes. The output digests agreed across processes. Repeating the same 18-process check on the aligned schema produced identical results for all five outcomes. Changing LANG and LC_ALL kept one Windows ICU locale. Chrome 126 separately verified nine distinct browser locales and time zones. All 45 renders preserved the date, action parameters and reference text for their respective outcomes. The 36 held or blocked renders requested no forecast comparison. The missing-alert response came from the same fixture in memory. This checks portability only.

## Recover all related shelf reviews on 2ef1bde

A reviewer needs to know why a disagreement stayed open after the readings expired. On 99d6ca5 a restored snapshot could lose the freshness review, or reorder it ahead of the value disagreement, while keeping the hold. The tests change a saved copy, update the summary and recompute the identifiers. The schema accepted the copy. Rollback with its true predecessor already detected the change. Verification of the standalone copy now catches it before a new decision or transition.

For each path the verifier checks which local reasons opened together, their order and their source references. This includes late arrivals and a hold requested by a source. An updated dispute must retain the prior observations. Calibration, version and other reasons that span multiple paths still use the existing scope checks. The reducer produces the same snapshots and actions for valid histories.

Sometimes two fresh readings disagree and just one expires later. A review elsewhere in that interval proves the clock reached it. An updated set of claims starts its own comparison. All 16 tested omissions of a required later review failed verification. In 16 controls with no intervening clock witness, the same timestamps could have arrived together. The genuine predecessor was needed to reject those altered histories. A standalone digest cannot establish the original batching.

The three regression tests failed before the corresponding fixes. Node 20.20.2 and Node 24.16.0 agreed on 324 histories and 1,026 states across expiry boundaries and membership changes. Another 486 histories reproduced the previously recorded checksum sequence across 1,458 transitions. Tests of absent or unknown freshness on the parent revision compared 480 histories, half using research-mode metadata. None of the unavailable claims supported replenishment work. These checks use modeled observations only.

## Shelf evidence for the shift lead on 5b10167

A shelf review can stay open after both readings have expired. Previously its two stock labels appeared without a freshness warning in the collapsed panel. The expanded observation field contained only a checksum. The panel now shows freshness alongside each disputed value and asks for both readings to be updated when both have expired. It keeps the review open and unassigned. No comparison is offered on a hold.

For the candidate, the first disclosure distinguishes the empty shelf at simulation second 240 from stock available at the end of the seven-day trial. The nested disclosure links work, alert, decision, any review, snapshot, the two modeled sources, observation and manifest references, and replay. Each public identifier and digest can be selected separately. Source payloads and filesystem paths stay out of the panel. This change uses the existing response and adds no endpoint.

The new rendering check failed on the earlier panel. Chrome 126 verified the candidate, dispute, expiry, expired dispute and missing alert at 45 layout and font combinations, down to 320 CSS pixels and up to 200 percent root font size. All held and blocked states withheld the trial. The check found no overflow, hidden focus, external requests or page errors. It verified 20 individual selections and six accessibility tree cases using the keyboard. Physical devices and screen reader software were outside the check.

## Review time and source freshness on 25dbe55

A shift lead needs to know when a shelf conflict opened and which signals were still fresh then. In the previous draft a different shelf could advance the session by 20 seconds while the review kept the earlier time of the two local claims. At that recorded time both readings were fresh. At the session time one had expired. Six of ten records in the initial diagnostic contradicted their saved freshness labels.

The reducer now uses the session ingestion time for every review opened in the same batch. Source event time is separate. Later batches preserve earlier reviews. The verifier checks for an eligible observation at that time and recomputes the historical labels. A late observation needs a strictly newer event in an earlier batch. A shelf review that includes every local claim cannot borrow its opening time from a later revision. Same-time claims on another shelf can supply the clock. Independent review reproduced both the missing local claim and a clock supplied exclusively by a late arrival. Regression tests failed before each fix.

The final diagnostic reproduced all ten opening times and freshness labels. A second check tried six timing patterns for four signals distributed over three transitions. All 486 histories and 1,458 transitions passed reversed delivery, JSON, work linkage and rollback checks. Of 1,755 new reviews, 949 used a session time beyond the last local claim. The check included duplicate deliveries, 72 histories of research-mode diagnostic metadata and no external inputs.

A separate comparison against the reducer at d1e1a40 used the same partitions without duplicates or diagnostic overrides. All observed values, current state digests and action states agreed. The four existing public flag combinations were identical. Of the 1,458 internal snapshots, 861 retained the exact digest and 597 changed because of review time. Standalone verification rejected 595 prior snapshots. Two earlier timestamps still admitted another possible ordering. Exact rollback with the predecessor identified all 597 differences.

There is no persistent store migration. Keep the original draft and its evidence at their pinned revision. Use that revision for the original replay. Recreate a corrected session only from the original ordered batches. A single snapshot cannot prove the missing batch boundaries.

## Floor and observation window on caa7d3c

The shelf comparison requires both the ledger and spatial behavior windows from the overview and the SS-06 response. All four must describe the simulation's registered store, floor, coordinate frame, placement and clock. The client checks the retail source labels, metric revision and count of modeled samples. It rejects a repeated but incorrect coordinate frame even when both scope objects agree and the publisher claims compatibility.

On 7e910cf, Chrome offered the action and replay confirmation in all 14 cases with inconsistent or absent spatial metadata. After the change, 19 responses with mismatched metadata withheld both. Each retry recovered after restoring the original response. A separate keyboard check opened the same SS-06 shelf and controls for the nominal response and after two retries. The checks used an empty data directory, the existing loopback simulation and metadata overrides in the browser.

Independent review identified a regression in the first local implementation. Without forecast metadata the stockout count disappeared. The final build still shows one SKU at tick 240 when only the forecast is missing. An unrecognized or absent balance source withholds that count. Review and expiry remain visible without a comparison. The spatial model, replay, release gates and providers are unchanged. This check cannot establish physical synchronization.

## Checked-out inputs on 3d8ef7b

A developer verifying a shelf decision needs the files used by the replay to match the recorded revision. On e526d46 the verifier caught edits to feature files but passed with local changes to a pinned replenishment module or the frontend lockfile. Both false passes occurred in a separate temporary checkout. The original branch and its remote CI checkout had no such edits.

Publication now checks all 23 feature paths, 25 unchanged inputs and three active handoff metadata paths before loading replay code. The index and working tree must both be clean for those files. Git must report them as tracked and visible. A local change concealed by an index flag or a staged edit followed by restoring working contents blocks verification. A change outside that scope has no effect. The development preflight still runs on work in progress. Git applies its ordinary checkout filters. The report hashes the committed blobs.

The focused Git test runs in a temporary repository. In a second local check, the verifier rejected edits to the SS-06 calculator, frontend lockfile, a dashboard component and the handoff schema. It also rejected both hidden flags and the staged lockfile case. Neither test changed any pinned product file.

Before this tooling change, 512 deterministic synthetic sequences on e526d46 exercised 2,525 transitions. They included late and duplicate deliveries, expiry and research-only aggregates. All transitions agreed after permutation and JSON exchange. Every rollback returned the prior snapshot. The change affects receipt verification only. The fixture replay and all operational identifiers remain unchanged.

## Reading the shelf comparison on 5d16de2

At 768 CSS pixels the navigation left 468 pixels for the shelf panel. With text at twice its normal size, the original two-column grid placed five text fragments over the delivery schedule. The revised grid fits the explanation and the schedule side by side only when both have room for 18 rem. With less space the schedule follows the explanation and the comparison button. Mobile order and keyboard controls are unchanged.

Chrome 126 on the production build showed no intersections across 22 viewport widths and four text settings, including enlarged type and adjusted spacing. A separate scan across all 33 widths from 928 through 960 pixels switched to two columns at 950 pixels on this configuration. Applying the previous rule in the browser reproduced all five intersections at 768 pixels. At 1280 pixels the two default-size screenshots were byte-identical. This result covers the tested Chrome configuration.

The comparison, held, stale and error views also fit the 60 layouts checked. Only the candidate offered the action. The keyboard disclosure remained usable in all three successful responses. The source commit changed CSS and development evidence only. The decision, alert, work and replay digests agree with c335c0c.

## Canonical exchange on c335c0c

At 735174f a zero with a negative sign and ordinary zero produced identical observation IDs and checksums. With both delivered, their order could change strict in-memory equality. Reordering fields changed serialized bytes. A JSON round trip dropped the sign. No gate, decision or replay digest changed.

Copy plain, bounded and validated observations and snapshots in ordinal key order. Preserve array order and use zero for either sign, as in the original checksum. The reducer appends to fresh arrays and detaches nested data before freezing. Verify the supplied predecessor and the transition before returning a canonical copy on rollback.

On Node 20.20.2 and 24.16.0, each of three time zones ran the same 220 cases. Eleven timestamp offsets and the four existing public flag combinations covered tick, confidence, declared age, maximum age and an unchanged control. Before this change, only 44 cases per environment preserved strict snapshot equality and rollback. All 220 now preserve equality, serialized bytes and rollback, with identical IDs and digests to the parent. No original field or release rule changed.

Each runtime also read snapshots in both directions across 735174f and c335c0c. Eighty histories exercised 320 transitions, 640 cross-version reads, 640 rollbacks and 480 gate comparisons. Sixteen invalid input attempts were rejected without invoking any injected accessor. All four public replay variants passed both verifiers. Chrome restored the comparison after seven simulated failure or review cases, then opened SS-06 at the bound shelf and day-zero delivery.

For a synthetic history of 1,000 observations, a trial JSON serialization and parse took 451.5651 ms for rollback against a parent median of 392.3915 ms. The selected direct copy took 378.5142 ms against 391.9391 ms in a separate paired run. Reduction in that final run took 139.0537 ms against 157.359 ms. Each local Node 24 comparison alternated the two implementations, excluded two warmup pairs and used five measured pairs. The receipt includes smaller fixtures. Timing depends on the machine and runtime.

## SS-06 comparison on a8c2721

At 0fae220 eight inconsistent aggregate summaries could pass the browser checks with fresh public digests. One moved eight pending units onto the shelf before arrival. The canonical server replay rejected all eight. No incorrect server output was observed.

After verifying the public replay for a candidate, compare its two results with the existing SS-06 decision context. Use the comparison button inputs and match the public schedule to the catalog before rendering. This adds one sequential request. All three views share one synthetic fixture.

The diagnostic kept all inputs to the existing forecast fixed. Among 528 variations of the two reported results, 205 passed the public shape and digest checks and ten also agreed with the catalog bounds. The new comparison accepted just the two unchanged controls, one per schedule. The original seven-day forecast, public API and eight replay checksums remain unchanged.

Chrome blocked all eight inconsistent summaries at widths of 320, 390 or 1,280 pixels. Retrying restored both schedules. Eight further cases delayed the SS-06 response, then returned a network error, HTTP 503, malformed JSON, paired date changes, a different lead time, a different reorder point, an altered total or a different source window. The overview withheld the action and replay confirmation until keyboard retry succeeded. A held, stale, missing or corrupt state made zero SS-06 requests. Six transport failures and six changes of response order also recovered. Abort during JSON parsing preserves cancellation.

After both clean installs, Chrome also checked the comparison at all three widths. It recovered from seven changes to the state, catalog or evidence gate. Clicking the button at 390 pixels opened the existing SS-06 workspace at the same cutoff, SKU, zone and day-zero delivery.

On a temporary empty root, 100 sequential loopback samples after 10 warmups measured p95 5.6368 ms for the extra SS-06 read and 11.4906 ms for both requests together. This includes Node fetch, JSON parsing and public checks. It excludes rendering and the parallel catalog request. These synthetic timings do not predict network or store latency.

## CI ancestry on 0ce6777

The verified draft at 79b4212 used depth 64 for 61 commits. A local empty-tree Git test reproduced a loss of receipt ancestry at 63 commits. The log still contained 62 source commits but the first one no longer named the pinned base as its parent. The published proof at 61 commits remains valid.

Only the state feature PR needs full first-parent lineage for its receipt. Use the pull request commit count plus two for the merge ref and pinned base. Reject a missing or malformed count. Push and other PR checkouts retain depth two. Keep the merge-parent, ancestor, receipt and inverse patch checks unchanged.

The isolated test fetched empty Git trees at 2, 61, 62, 63, 64, 80 and 127 commits. With two extra levels, every checkout retained the base ancestor and the correct parents in the source log. The fixed depth lost ancestry in all four cases at or above 63 commits. This check uses the current linear feature history. A different branch point requires a fresh scope and lineage review.

The YAML comparison confirmed that the remaining steps, triggers and permissions are unchanged. All 16 Bash blocks parsed. The new step ran with ten valid counts and nine invalid inputs. Invalid counts failed before writing an output. The source run reported 62 PR commits, requested depth 64 and fetched the expected merge ref. Receipt verification on the later publication checks the longer history. The preceding receipt on 79b4212 passed on its draft publication while this check was being prepared.

## Review versions on 7a4dab0

At 26977b1 a saved snapshot could contain more dispute revisions than its state version allowed. Seven impossible histories survived verification, review creation and another transition. Rollback with the predecessor rejected them. Work remained on hold and no forecast was released.

Group consecutive reviews that can share an ingestion time. A review follows its predecessor. A late observation or a retained value requires an earlier batch. Reserve another transition if the final clock lies beyond the last feasible review time. This is a lower bound. Only rollback with the actual predecessor proves the transition.

Two regression tests failed before the change and now pass. On Node 20.20.2 and 24.16.0, all four consumers accepted 17 valid histories and rejected nine inconsistent ones. The consumers verify a saved snapshot, select review work, advance a session and roll back with its predecessor. The tests include a shelf that receives a late observation after a valid first review and simultaneous disputes with overlapping clocks.

For each runtime, an independent calculation examined possible partitions of the review log at the available ingestion times. It agreed with all 2,560 checks of the minimum version count. The 256 histories produced 1,024 snapshots identical to the parent even with reversed input order, and all 1,024 transitions rolled back. The inputs included synthetic and diagnostic variants of the same aggregate fixture. Diagnostic cases issued no work.

A separate 1,456 transitions passed recovery, order and rollback checks. Another 80 transitions exercised repeated and late deliveries with 63,520 inputs. The public route and replay checksums are unchanged.

## Review history on 2a8f59b

Restoring a disputed history of 1,000 synthetic readings at 50a6200 built 7,990 canonical copies. The 6,990 historical time probes each repeated validation, copying and hashing of an unchanged reading. Prepare one immutable observation only when a review needs to search earlier session times. Validate each time and run the full evidence gate. Release the copy after the search. No global cache, decision policy change or snapshot migration.

The same two fixture readings were repeated in memory at one-second intervals for 500 ticks. Each batch contained the same number of consecutive readings. For each history, both revisions verified the same restored JSON snapshot twice before seven alternating pairs of measurements. The table gives median verification times in milliseconds on Node 24.16.0. The two revisions ran identical evidence checks. The disputed histories each required 7,990 evaluations and 1,880 canonical copies after the change.

| Readings | Batches | Reviews | Parent ms | Revised ms |
| --- | --- | --- | --- | --- |
| Agreeing | 1 | 0 | 137.4537 | 136.4514 |
| Disputed | 1 | 2 | 505.6601 | 243.9483 |
| Disputed | 10 | 19 | 641.036 | 382.4002 |
| Disputed | 50 | 94 | 1259.4134 | 1012.5427 |

Larger histories still cost more to validate. The two-reading disputed fixture measured 0.5343 and 0.5352 ms. These figures only describe local verification of synthetic snapshots. They do not measure store traffic or improve the evidence rating.

For each of Node 20 and 24, all 9,504 evidence decisions matched the parent. Both runtimes rejected 1,848 invalid times and eight malformed inputs without invoking getters. Changing the 264 original inputs after preparation did not affect the results. For 208 histories, 1,456 transitions passed reversed-order replay, JSON restoration and rollback. Of these, 841 preserved earlier shelf values. The nominal, disputed and stale replay checksums are unchanged.

## Source attribution on 4edce87

At 27063bf the overview accepted noncanonical times, including 60.0001 seconds of latency truncated to 60 seconds. A source alias or substituted camera with a matching calibration label also passed the public digest checks. Chrome showed four invalid comparisons and two invalid review results. Canonical server replay rejected the changed inputs.

The view now requires canonical UTC milliseconds before parsing and binds the public simulation to its fixture, layout revisions, 0–240 second window, clock and shelf. For VN-MAT-01, the modeled camera B covers the full zone. Camera A covers only 60 percent. Renaming the source and its calibration together cannot establish coverage. The stock channel remains modeled-stock. Confidence stays 0.5 for a candidate and zero for a dispute.

Three focused negative tests failed before the change. Independent review found that another internally valid shelf or SKU could replace the label in a disputed result. A fourth test reproduced that error. All four now pass. The reducer remains generic. Updating the fixture for this endpoint would require a coordinated review of the client contract.

For the four existing flag combinations, the client withheld 46 of 48 altered public responses. The two accepted cases preserved a valid stale label at 60.001 seconds. The server rejected all 48 changes compared with its pinned source. The separate clock diagnostic matched all 616 expectations, including 26 eligible clock and freshness combinations and 590 rejections. A further 12 alternate representations of the event instant failed the UTC millisecond contract.

Chrome verified 12 failures followed by 12 successful retries on the clean build. Source names, camera, confidence, time, clock, fixture, item, shelf and zone changes all suppressed the comparison and replay confirmation. Six tests delayed either the evidence response or the retail catalog during recovery. The action remained unavailable until both were consistent. All tests used the existing synthetic route with an empty data root.

## Shelf value before a dispute on 9c70dde

At f5378a4 recomputing all identifiers and checksums allowed a late, held or strictly later contradictory claim to supply the shelf value retained from before a dispute. The status stayed HOLD_FOR_REVIEW. Only rollback with the authentic predecessor caught the substitution.

A recovered review now requires a matching observation that could have supplied the prior value. The reducer checks the earliest possible session time, the source age limit and conflicts affecting the same shelf. An earlier observation on another shelf can advance the clock. A later change to the policy cannot erase a value that was eligible before the hold.

The first two focused negative tests failed on the earlier revision. Both passed with the fix. Five altered cases failed restoration, work selection, the next transition and rollback. This includes the control with a source already stale at arrival. A sixth case with identical event and ingestion times remained ambiguous. An alternative value can be plausible at that time, but rollback rejected the substitution with the actual predecessor. The test also checks legitimate values that expired after review opened, unknown readings and diagnostic mode.

On 768 in-memory histories the revised and parent reducers produced identical snapshots for 2,304 valid transitions. All 2,304 restored from JSON and rolled back. A separate 208 histories exercised reverse ordering, isolation and rollback across 1,456 transitions. Of these, 841 snapshots retained at least one prior value. An independent reviewer confirmed five invalid and eight valid cases. These checks establish possible evidence for a saved value, without authenticating an absent predecessor.

## Shelf comparison on 52b3155

At f43cb3c the 14 daily balances in the two existing schedules matched SS-06. However, six inconsistent forecast summaries with matching public checksums could still reach the comparison. One showed zero shortage before the first possible delivery to an empty shelf.

The overview now checks a single catalog forecast against the selected SKU, closing tick, calendar, shipment, demand and ordering policy. It shows the business date above the comparison. A schedule with unachievable aggregate balances cannot justify a stock recommendation. The checks use the retail context that is already loaded. SS-06 still calculates the forecast. The forecast and alert share one synthetic source.

All six initial inconsistencies were withheld. Independent review also found two impossible combinations of unmet demand and ordered units. Both were rejected after bounding the effect of received orders and the closing inventory position. An in-memory arithmetic check against the existing SS-06 function found no false rejections in 13,608 pairs of schedules across the boundaries recorded in the receipt. This checks selected bounds on totals. It does not independently reconstruct each daily trace.

On the clean build Chrome checked the comparison at 320, 390 and 1,280 pixels with an isolated empty root. The page withheld the action and replay confirmation for six malformed inputs. The existing stale and disputed views retained the verified replay without offering a forecast. All eight cases recovered after retry or reload. The action opened the SS-06 workspace at the same business date with VN-MAT-01, product-low and day-zero delivery. The HTTP outputs and eight replay checksums remain unchanged.

## Restored deliveries on 039bc3b

At 22ef8f5 a saved initial snapshot containing 1,001 deliveries could produce a candidate. The verifier also accepted repeated gate rejections, classification labels presented as blockers and impossible ordering in a rehashed projection.

The verifier regenerates the initial gate decisions. A second delivery consumes capacity. Aging the first delivery does not. For later versions the verifier checks the minimum number of batches and possible order of primary blockers. An already expired late claim must have its first rejection in the same batch. Independent review confirmed that an added version cannot shift the 1,001st delivery past that limit. A genuine later duplicate after expiry remains valid.

All six inconsistent saved projections in the initial diagnostic were rejected. The focused suite includes the late and empty-batch cases found during review. A separate local diagnostic checked 160 synthetic histories of seven batches each. All 1,120 transitions retained their checksums under permutation, restored from JSON and rolled back to their immediate predecessor. In 16 additional short histories, 80 transitions with 63,520 deliveries satisfied the same invariants. The decision, alert, work item and replay hashes of the existing fixture stayed unchanged.

The rejection log omits ordinary deliveries. Standalone checks establish necessary bounds. Verifying an exact transition still requires its predecessor. Neither result proves that a physical store supplied the claims.

## Receipt integrity on 28c43e7

At 54d40d5 an independent check of all eight published receipts and 28 stage entries matched the Git history. A negative check then showed that the verifier could accept six edited in-memory copies, including a missing dependency pin or a changed historical digest.

The verifier now compares the published manifest, previous verification entries and stage results to the tested draft. It obtains the commit IDs, parents and file lists from the first-parent history through the tested source. It reads the saved receipt at each revision that changed it. A publication cannot be counted as a new source stage. Archived SHA-256 values cover the exact Git blob bytes.

Independent review reproduced the disguised publication and confirmed its rejection after the correction. The valid chain passed. All 14 edited copies were rejected, including seven matching changes in both documents and one attempt to relabel a publication. This checks the recorded lineage and consistency of this branch. It does not authenticate the publisher or independently reproduce historical experiments.

## Spatial evidence on a6d0dd4

Two regression tests reproduced a binding error at 2688651. The in-memory adapter could still publish an alert with a mismatched floor unit, floor extent, source placement or dashboard camera summary. The read-only HTTP route accepts no arbitrary map input.

The adapter now checks both layout references against the registered floor and selected product zone. It matches the SKU placement interval and both camera summaries by camera and zone, with exact area and coverage fraction. The original projection and calibration are unchanged. A mismatch prevents issuing work under contradictory spatial evidence.

In each of four existing source flag combinations, 12 inconsistent spatial inputs were rejected. A JSON round trip of the projection and reordering the public summaries and placements preserved the replay digests. The valid decision, alert and work item refer to the same floor-main, product-low and VN-MAT-01. The modeled camera uses r12-nadir-v1-synthetic-camera-b on layout r11-graph-v1. This check provides no measured ShopMap coverage or real zone authorization.

## Inclusive deadlines and input validation on 0c175e8

An observation reported at 100 ms and still required at 300 ms was expiring at an inclusive 300 ms deadline. A local reference check reproduced 1,525 false expirations out of 12,000 boundary cases. An extreme permitted integer age could also hide a millisecond of lateness. The reducer now measures elapsed time using integer timestamps. It compares fractional source ages as exact decimals in the canonical input. A source cannot gain a grace period.

The corrected gate matched 12,000 exact deadlines, 12,000 following milliseconds and 14,400 checks around fractional source ages. Six independently selected tests and 126 additional synthetic comparisons passed. Session restore and replay continued to agree across 200 modeled sequences of eight batches each. Reversing each batch, serializing each result and rolling back each transition preserved all 1,600 expected states. The digest sequence matched the previous build on those whole-second cases.

All three new regression tests failed before the fix. After the input gate began rejecting executable flags, the prior fault injection was stopped before replay and one full run returned 59/60. The test now switches the trusted in-memory command feed between the two passes. It requires two reads and REPLAY_MISMATCH. A separate negative test requires zero getter or proxy calls on incoming batches, envelopes and flag objects. That revision passed all 60 tests.

## Aggregate checks on 3453b5c

The modeled stock alert now needs exactly one matching closing balance in each of the command and context views. A wrong zone, contrary quantity, duplicate or missing balance withholds the forecast. The two views share a generator and provide no independent confirmation.

The dashboard rejects incompatible source versions, inconsistent time or freshness, detached review and action identifiers, and a forecast that violates shipment accounting. The seven-day SS-06 window covers days 0 through 6. Shipments due on day 7 or later must remain pending at the end. Each additional pending order must be a whole lot.

Independent review rejected recalculated public digests for impossible arrivals on days 7, 8 and 30 and for two v2 producers under v1 clock assumptions. All five valid outputs retained their expected behavior, including an absent alert and a stale dispute.

Chrome opened the correct simulated shelf with ETA 0, demand 1 and order size 8. At 390 pixels, a locally intercepted response with an impossible day 7 shipment and matching public digests withheld the action and replay confirmation. Retry showed a stale disagreement with both channels, both stale flags and the two open records. Reloading the valid response restored the action. The SS-06 and SS-08 isolated regression tests also passed.

## Historic shelf disputes

[Previous evidence at b417933](https://github.com/nhat965/DALN_Sun/actions/runs/52952614376) passed its configured checks. A later diagnostic found a 60-second reading labeled fresh in a review containing a second reading ingested 120 seconds later. A faulty writer could recalculate all identifiers and the checksum. The previous restoration path accepted this contradiction. The prior rollback check detected it only when supplied with the predecessor.

At 60dd4a9 each saved review needs a possible common session time. A later review cannot make an expired claim fresh again. The same conflict rules check the reason against the saved labels and claims. If the anchor changes, the earlier review stays linked. A local dispute that reappears after the cross-shelf dispute moves keeps its original ID. An unrelated shelf can advance the session clock. An earlier valid review remains valid even after those claims have expired.

An exhaustive local check tried all 512 assignments of nine freshness labels under each of two sets of ingestion times. Comparing the verifier with enumeration of the possible nondecreasing session clocks produced 32 feasible assignments and 992 rejections, with no differences. This checks time consistency, without proving unrecorded batch boundaries.

A separate local check with 256 six-batch sequences verified 1,536 transitions, including reversed inputs, JSON restoration, action linkage and predecessor rollback. 1,135 restored snapshots included a late claim and 891 included a review that changed anchor. The prior reducer produced a duplicate review during the fourth batch of sequence 143. It failed to verify its own snapshot. The revised reducer preserved all 47 distinct records, and the following two transitions completed on the revised reducer. All 1,533 other paired transitions matched the previous output. A focused four-observation test reproduces the split. Independent review verified two seven-version histories and all 12 predecessor rollbacks.

Eight isolated processes ran Node 20.20.2 and 24.16.0 in UTC, Asia/Bangkok, America/New_York and Pacific/Apia. The four replay variants, reversed batch, incremental state and review bundle were identical across processes. No machine clock enters the reducer.

### Long synthetic reviews

The prior CPU sample attributed 57% of inclusive samples to review history validation. The revised reducer finds each affected observation's first expired instant by binary search over the current snapshot's distinct ingestion times. The result is local to one restoration. It keeps the complete history and uses the canonical evidence gate.

The comparison used 96 successive pairs from the existing disputed fixture at one-second intervals, with no profiler. Both implementations consumed the same 192-observation snapshot with 132 review records. We alternated the run order after warm-up and took the median of seven iterations on Windows with Node 24.16.0. Times are in milliseconds.

| Operation | b417933 | 60dd4a9 |
| --- | ---: | ---: |
| Restore and verify | 425.2108 | 212.4901 |
| Apply the next pair | 557.0334 | 340.6423 |
| Verify and build the next action | 452.7579 | 229.0699 |
| Verify 192 agreeing observations | 24.2747 | 24.836 |

Shorter histories showed mixed timings. For 32 fresh disputed readings, median verification went from 7.667 to 7.8515 ms. For 32 readings with aging, it went from 19.5774 to 14.3818 ms. The receipt also records the two-reading and agreement comparisons.

Both reducers returned the same long-history checksum `aaa165a9cf806251b5480bd45e0d8b9f36d61b70c8fcf9e41f082a2105b20c26` and next checksum `46fcb42a6a602ef569d12ba7ca0c71cbc3a05adc9c6b589dad18eac4dc5d1565`. The conflict tuples still grow with the length of an unresolved dispute. The 1,000-observation limit does not establish a throughput or memory budget for sustained disagreements. These diagnostics are local and are separate from the two-observation CI fixture.

## Manager workflow compatibility

[Prior verification at 3abf278](https://github.com/nhat965/DALN_Sun/actions/runs/52951333491) passed the configured checks. An isolated Chrome walkthrough then found that the existing SS-07 workflow expected the “Thử lịch nhập” button and the overview exposed a link. At 6dbcf04 the native button submits a same-page GET with the existing workspace serializer. The component test checks the actual form fields and both policy results. The existing SS-07 tests are unchanged.

Chrome 126 navigated from checkout through staffing and back to the overview, opened the comparison, visited business analytics and restored the same SKU and day-zero ETA through browser history. Reapplying the zero-day option also succeeded. Space and Enter worked at the tested widths. A previously saved layout, a different zone and a five-day ETA did not override the fixture. Nine checks across disputed, stale, missing and malformed evidence withheld the action. Five malformed cases also hid replay success and recovered after retry.

The separate browser diagnostic used an empty temporary root. The complete SS-07 suite is NOT_RUN because its gate requires qualified CITIC data. The existing SS-06 and SS-08 tests used their own temporary simulation roots. These tests did not modify product geometry or read an external handoff.

## Session and recovery checks

At f7ffc9c an in-memory diagnostic varied the two modeled claims across eight binary conditions including conflict, expiry, clock progression, calibration, source revision, privacy, shelf and duplication. All 256 combinations passed checks on the incremental, empty follow-up and combined batches. Each of the 768 checks included reverse ordering, JSON round trip, input immutability and rollback. The focused suite checks the 1,000-observation boundary with 500 pairs one simulated second apart. At the closing watermark 120 readings remain current and 880 are retained as expired. A new distinct observation is refused. A duplicate is rejected without consuming another observation slot.

## Deterministic result

Both passes independently reduce, select work, project and hash the public state. The retained source snapshot, clock and placement remain separate from the SS-06 forecast calendar. The browser checks the public digests before offering a comparison. SHA-256 does not prove authenticity or independence.

| SHA-256 | Value |
| --- | --- |
| Input | `245372c7e204d1ddabbf69a8b7a12ca426b4635f5213a39e01bfb147640ac4fb` |
| Observed before and after | `c86a6872bc19b8a572aa39613b75bd0ccaf733d2478e9f4e5534af6f2ebbda67` |
| Simulated | `85f566d81bb59505cb7aadfdc573bd3503af366575a877d5055a708ed4030a78` |
| Decision | `528c8388e277e8d694e222246e6ee4006528878483699d1622db720b23c2398c` |
| Alert | `4332c5283713f199bd670bb196f826a3f1db44ff5ea0ba11b9964c665cabb2f5` |
| Work item | `fbb37432c91044225c4be674babd3e0869e2886f25d39cf608146e38f83b589d` |
| Replay | `8f25385f511840fb8807aab2b56613531e00f5f719335099b79960d1f9628978` |

## Synthetic performance

Windows x64, Node v24.16.0, two aggregate observations and ten warm-up calls per operation. Loopback measurements include HTTP and JSON decoding.

| Operation | Samples | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Reducer | 500 | 0.415 | 0.6706 |
| Snapshot SHA-256 | 1000 | 0.0331 | 0.0361 |
| Complete two-pass replay | 200 | 3.163 | 4.3928 |
| Loopback API | 100 | 4.31 | 5.9632 |

V8 serialized the observations in 1954 bytes and the internal snapshot in 4021 bytes. JSON response size was 5606 bytes. Successive batches of 100 retained bundles changed process heap by -120464, 396408, 507024 bytes. The receipt includes RSS and heap measurements taken after garbage collection on both sides of each batch. These samples include process overhead and variance. No production throughput or physical accuracy follows from them.

## Reproduce and roll back

Use a clean checkout of the feature with its evidence commit and the pinned base available. Run `npm ci` and `npm --prefix frontend ci`, then the commands in the receipt. Run `node scripts/verify_evidence_state.mjs --receipt` to verify the Git sources, metadata, current outputs and tested source rollback. Run `node scripts/verify_evidence_state.mjs --rollback` for the complete evidence revision. Verification uses a temporary Git index, leaving the checkout untouched. The restored tree must be `7dd02dccebbf3e009346c808fd0c983e3bd90738`.

Close the unmerged PR to withhold the change. If merged later, revert the complete feature through a reviewed revert PR on the product line and rerun the baseline checks. There is no data migration. Keep origin/integration and the backup ref unchanged.

## Review log and release

At de41cb4 the manifest omitted frontend/start.mjs and listed two unused paths. The early workflow did not run state checks. The original development receipt remains in Git history. Negative tests reproduced cross-store mixing, lost holds, stale work, tampered predecessors and a simulated copy identical to observation. Independent review also found cross-shelf aging, incomplete bindings, placeholder identifiers, stale conflict revisions and client integrity gaps. Focused fixes and failure-path reruns are recorded by stage in the receipt.

After the first receipt at 02e8688, additional probes found lost references in simultaneous shelf conflicts, channel drift, tick reuse, policy changes and a public helper accepting substituted decisions. Revised conflict records retain the union of affected claims. A changed channel or clock requires review. A refresh cannot extend the original evidence window. Only replay can run the shelf projection. Independent synthetic QA at f7ffc9c confirmed all four input variants and the corrected failure cases. Whole-overview tests subsequently caught a duplicate balance and a navigation mismatch. Superseded receipts and their digests remain traceable through Git.

At 31057e8 the workflow began checking ready_for_review events. A draft marked REVALIDATION can defer receipt verification only while it remains a draft. A ready event must verify the recorded results against the checked revision.

At eb98ba5 the ready event ran [the complete receipt check](https://github.com/nhat965/DALN_Sun/actions/runs/52947982270). Later multi-source probes exposed two cases outside those tests. An earlier arrival could move a dispute to a new shelf without linking the old review. An increased age limit could admit expired evidence during an overlapping window. These findings put the PR back in draft. The earlier evidence remains at that Git revision.

At 0fd182e, linked reviews follow shared observations and prior revisions across shelf changes. Unrelated disputes stay separate. A source that changes its maximum age on one state path blocks that stream for the session. Other channels may retain their own limits.

At e045b29, restoration recomputes the current projection and gates from the envelopes. A newly calculated checksum cannot make a projection eligible when it contradicts the recorded observations. Rollback replays the transition with the supplied predecessor, including duplicate deliveries. A standalone snapshot does not prove its entire prior history. Independent checks covered two late shelf changes, overlap, a third-version projection error and recovery through five versions. A clean local diagnostic at this commit exercised 256 six-step sequences. All 1,536 transitions preserved input, order invariance, JSON restoration and rollback. 896 snapshots contained at least one late claim.

At 2c68548, the overview checks source attribution, the treatment of rejected readings and the implied incoming supply in both schedules. Chrome withheld the comparison and the replay confirmation for conflicting source IDs, missing rejection records, an inverted timestamp and an unbalanced forecast, each with matching public digests. Every retry restored the comparison. Conflict, expiry and their combination showed a replay result with no comparison. No horizontal overflow occurred at the tested widths of 320, 390 and 1280 pixels.

At 37a3fba a further negative test checks that the values of a disagreement cannot be swapped between the two named channels. The modeled alert originates at an empty shelf, and the modeled camera supplies the contrary claim. The check holds for fresh and stale disagreements. The ten malformed public views in the local diagnostic were all rejected. The four supported flag combinations and an empty alert list still passed verification.

The mode stays SIMULATION_ONLY. realDataReplay is NOT_RUN, groundTruthRelease is BLOCKED and businessImpactRelease is CANDIDATE_OR_BLOCKED. State and replay used modeled aggregates and in-memory diagnostic fixtures. Manifest validation read only the listed metadata. No real POS, inventory, transaction rows, PII, private handoff root, raw images or videos were read. No external pilot or canonical storage qualification was performed.
