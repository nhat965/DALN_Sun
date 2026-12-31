# Evidence-aware state v1 · verify the checked-out inputs

The [previous receipt](https://github.com/nhat965/DALN_Sun/blob/e526d461eda6c975d10552210cc497723fe28885/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/e526d461eda6c975d10552210cc497723fe28885/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md) remain at e526d461eda6c975d10552210cc497723fe28885. This draft records the local result before direct CI.

At e526d46 the receipt command detected a modified feature file. It still returned success for a local edit to the pinned SS-06 calculator and for an edit to the frontend lockfile. The verification compared their committed blobs and omitted local copies. A separate temporary checkout reproduced both cases. The original product files and the CI checkout were clean.

Check the Git index and working files for every changed path, every pinned input and all active feature files, including schemas. Require visible tracked entries before loading replay code. Keep unrelated edits outside the check. Development preflight can still run on work in progress.

Keep PR #15 in draft until direct CI and the final receipt pass. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
