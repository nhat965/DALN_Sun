# Evidence-aware state v1 · validate both spatial windows before comparing deliveries

The [previous receipt](https://github.com/nhat965/DALN_Sun/blob/7e910cf3ae7024bf2ef7e1952642d73b3605798c/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/7e910cf3ae7024bf2ef7e1952642d73b3605798c/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md) remain at 7e910cf3ae7024bf2ef7e1952642d73b3605798c. This draft records the local result before direct CI.

With 7e910cf, Chrome offered the shelf comparison and replay confirmation for all 14 altered retail and SS-06 responses. The client discarded the behavior scope before validating the spatial join. The synthetic provider and the checked-in fixture were unchanged.

Use the registered synthetic floor, time window, placement, source labels and metric revision. Confirm processed and expected sample counts. Check both scopes in each response before joining. Preserve a valid standalone stockout count when forecast or behavior metadata fails. Hold and stale evidence remain visible without an unconfirmed location.

Keep PR #15 in draft until direct CI and the final receipt pass. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
