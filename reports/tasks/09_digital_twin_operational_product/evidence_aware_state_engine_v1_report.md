# Evidence-aware state v1 · observation recovery revalidation

The [previous receipt](https://github.com/nhat965/DALN_Sun/blob/22ef8f515cda1e68022055d85f575b621e32b76f/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/22ef8f515cda1e68022055d85f575b621e32b76f/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md) are retained at `22ef8f515cda1e68022055d85f575b621e32b76f`. The revised source needs fresh verification before review.

At 22ef8f5 a saved initial snapshot containing 1,001 deliveries could produce a candidate. The verifier also accepted repeated gate rejections, classification labels presented as blockers and impossible ordering in a rehashed projection.

Regenerate initial gate rejections. Bound the number of deliveries and the minimum number of batches. Keep a mandatory first rejection in the arrival batch and check the primary blocker order against the earliest possible clock, expiry and session policy. Exact transition verification requires the predecessor.

The PR remains in draft pending verification. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
