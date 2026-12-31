# Evidence-aware state v1 · CI receipt history revalidation

The [previous receipt](https://github.com/nhat965/DALN_Sun/blob/79b421239453373164f1fb71d3fd49dcb191f522/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/79b421239453373164f1fb71d3fd49dcb191f522/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md) are retained at `79b421239453373164f1fb71d3fd49dcb191f522`. The revised source needs fresh verification before review.

The verified draft at 79b4212 used depth 64 for 61 commits. A local empty-tree Git test reproduced a loss of receipt ancestry at 63 commits. The log still contained 62 source commits but the first one no longer named the pinned base as its parent. The published proof at 61 commits remains valid.

Only the state feature PR needs full first-parent lineage for its receipt. Use the pull request commit count plus two for the merge ref and pinned base. Reject a missing or malformed count. Push and other PR checkouts retain depth two. Keep the merge-parent, ancestor, receipt and inverse patch checks unchanged.

The PR remains in draft pending verification. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
