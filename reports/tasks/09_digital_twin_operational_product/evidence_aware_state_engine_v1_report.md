# Evidence-aware state v1 · canonical snapshot exchange revalidation

The [previous receipt](https://github.com/nhat965/DALN_Sun/blob/735174f4a386b8a73f79444130f3af131899638b/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/735174f4a386b8a73f79444130f3af131899638b/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md) are retained at `735174f4a386b8a73f79444130f3af131899638b`. The revised source needs fresh verification before review.

At 735174f a zero with a negative sign and ordinary zero produced identical observation IDs and checksums. With both delivered, their order could change strict in-memory equality. Reordering fields changed serialized bytes. A JSON round trip dropped the sign. No gate, decision or replay digest changed.

Copy plain, bounded and validated observations and snapshots in ordinal key order. Preserve array order and use zero for either sign, as in the original checksum. The reducer appends to fresh arrays and detaches nested data before freezing. Verify the supplied predecessor and the transition before returning a canonical copy on rollback.

The PR remains in draft pending verification. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
