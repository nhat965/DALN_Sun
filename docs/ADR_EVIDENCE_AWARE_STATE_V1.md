# Evidence-aware state v1

Proposed for PR #15. Contract and dashboard maintainers must review before merge.

## Decision

Keep the existing retail dashboard boundary. Validate the retail camelCase envelope and snapshot as additive JSON Schema 2020-12 contracts in packages/contracts. Their schemaVersion is the retail equivalent of schema_version. Event and ingest times use canonical UTC and an explicit source timezone. Existing prediction, analytics and replay contracts remain unchanged.

Only synthetic fixtures and research diagnostic metadata can enter this reducer. A real-store mode fails before payload access. A source flag cannot establish independent evidence. Unreviewed, unknown, stale, missing and blocked evidence cannot create replenishment work. A conflicting claim goes to review. Source observations and decisions keep their original restrictions.

Use an immutable event history for one bounded session. Sort by event time, ingest time, source ID and observation ID. Reject repeat IDs. Keep late, unresolved and mismatched evidence traceable. No winner is inferred. Snapshot identifiers precede decision references to avoid a cycle. The final digest includes the references, version and predecessor digest. SHA-256 checks consistency, without authenticating a publisher.

The v1 session accepts up to 1,000 distinct observations. Its clock advances to the latest ingestion instant. A newer reading can replace solely expired support when the source, version, gates, location and value match. Keep rejected records and any open dispute across transitions. Other restrictions require review. The retail facade returns a single action, using the earliest unresolved review first and then the first eligible shelf in ordinal path order. A risk requires distinct camera and inventory channels with a complete shared binding. An owner group remains unassigned.

Within one session a source ID identifies a single channel type. Reusing the ID for a different type requires review. When several channels report the same kind of mismatch on a shelf, one conflict revision retains the union of affected observations in canonical time order. Adding evidence keeps the earlier review reference intact.

Within a session, a source must use one maximum age for each state path. Different limits on the same stream block its readings, even when the original has yet to expire. Different channels may have different limits. The session can omit ticks entirely. When ticks are supplied, every event must carry one, distinct instants must advance it and equal instants must agree. A gap or disagreement triggers clock review. Tick order alone gives no physical time guarantee.

The freshness limit is inclusive. At the session watermark, both the elapsed time since the event and the declared age plus time since ingestion must fit within that limit. Subtract timestamps in integer milliseconds. Compare fractional source ages using their canonical JSON decimal values, without rounding the threshold or allowing a tolerance. The same rule governs restoration of historical reviews.

The reducer accepts dense observation arrays with ordinary data properties. Neither batch iteration nor flag validation may run caller-provided getters, iterators or proxy traps. Mode and privacy checks still precede observation payload access. The internal command feed is a trusted fixture dependency. The replay test changes that feed between passes to exercise the mismatch guard independently of the input gate.

Late evidence can change the first shelf in a dispute. A revision follows an earlier dispute of the same kind through shared observation references when the shelf changes. The selected review follows the linked paths, conflicts and observations in their recorded order. A separate dispute stays outside the decision.

When restoring a snapshot, recompute the current projection and evidence gates from the canonical observations. Validate prior review tuples and preserve the recorded duplicate and late deliveries. A single snapshot cannot authenticate an earlier batch or its author. Rollback additionally requires the predecessor and repeats the transition from that predecessor, including duplicate deliveries. It must reproduce the recorded snapshot before returning the immutable prior version.

All freshness labels in a saved review must have been possible at one session ingestion time. That time must include every claim in the review and cannot precede the previous review's earliest possible time. Another shelf may advance the session clock, so the latest claim in a dispute only sets a lower bound. Look up the first expired time for each affected observation once per restoration using the existing evidence gate.

Apply the conflict resolver to the saved claims and their historical freshness labels to check the reason. A disagreement between fresh and expired sources requires both kinds of reading. Revisions must link to the latest review on the same path with that reason. If the anchor moves, a revision containing all the earlier claims for that reason cannot start a new review chain. When the original local dispute reappears with the same evidence, keep its existing review open and preserve all intervening versions. These checks rule out inconsistent histories without reconstructing unrecorded batch boundaries.

The simulation uses the current synthetic store scope, placement and modeled coverage. It compares the existing replenishment policies. The observed fixture and forecast calendar remain distinct. replay2d supplies the synthetic timeline. The modern API projects only display fields. No new service, ingest endpoint, writable review journal or ground truth is introduced.

The fixture and the dashboard context must agree with the registered floor unit, bounds, selected zone footprint and SKU placement window. For the selected zone, match each published camera summary to the modeled projection by camera ID and zone ID. Require one row per projected camera and exact agreement on covered area and fraction. One camera must cover the full zone and match the registered calibration. Summary and placement order have no meaning. Inconsistent spatial metadata withholds the observation before the engine can issue work for the wrong location. These are consistency checks within the synthetic store. They cannot authorize a real zone or prove physical calibration.

Only the replay function can run the shelf forecast. It builds its own canonical decision after source validation and checks the event epoch against the fixture tick. Callers can supply the two boolean failure flags. They cannot provide a decision, snapshot, observations or alternative time window to the forecast.

Both channel signals use the same fixture. The camera channel models agreement or a dispute. No image observation is inferred from coverage. The digest of the public view covers scope and snapshot metadata. The client recomputes this digest and the visible output hashes with Web Crypto before it presents work. Only the server can compare the redacted snapshot to the canonical envelopes. An authentic real-store publisher would require separate authorization and verification.

The overview checks the existing retail context before offering the comparison. It requires a complete fixture window, the agreed elapsed-second clock and item unit, a single closing balance per SKU, and one active placement at the stated revision. Conflicting evidence remains visible for review without assigning an unconfirmed shelf name.

For v1 a modeled stock alert must agree with exactly one product summary in each of the command and store views. Both must report the alert's zone and a closing balance of zero. These views share one source. The agreement checks internal consistency only. An absent alert produces no observations or work.

The public simulation endpoint represents an initial snapshot at one boundary tick. Internal session snapshots may span multiple updates. The browser checks the fixture epoch and 60-second inclusive freshness limit, the registered source manifest, and the visible derivation of the decision, alert, work item, review and replay identifiers. Stale evidence alone has no observed value. A dispute retains its two source references for review even after expiry. A missing alert has no timeline. Only a fresh candidate can offer a strictly earlier arrival. A mismatch suppresses the action and replay confirmation until a valid response arrives.

The browser also matches each dispute to the source, observation, timestamp, revision, freshness and shelf in the response. A rejected reading cannot count as fresh. The comparison starts at zero units on hand and varies only arrival time. Both policies must imply the same incoming quantity when adding closing stock, pending stock and fulfilled demand, then subtracting new orders. SS-06 counts days from zero. Original shipments due at or beyond the forecast horizon stay pending. Other pending units must come from whole orders placed during the forecast. These checks cover the public aggregate fields. They cannot authenticate a publisher or the underlying observation.

The SS-07 comparison button submits a same-page GET using the current workspace URL contract. Its fields replace any earlier query. It opens the simulated shelf, SKU and fixture layout with the same arrival day, daily demand and order size used for the replay. Stockout days are the comparison objective. The request carries no raw observations, credentials or operator identity.

## Compatibility and rollback

Exercise the existing modern server guard, contract suite, dashboard build and release limitations alongside focused negative tests. Other consumers retain their existing routes and fields. A reviewed revert removes the additive route, UI, tooling and schemas together. There is no persisted state migration or external store to restore. Any future handoff requires a separately reviewed adapter, policy and version change.
