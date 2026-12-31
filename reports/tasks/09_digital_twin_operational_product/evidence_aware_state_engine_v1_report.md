# Evidence-aware state v1 · receipt lineage revalidation

This draft retains the [previous receipt](https://github.com/nhat965/DALN_Sun/blob/54d40d54fa5d563ad9da1ef63bafc82d742e5322/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/54d40d54fa5d563ad9da1ef63bafc82d742e5322/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md). The latest source needs a fresh run before review.

All eight prior publications matched Git. However, the verifier trusted historical references and the published list of pinned inputs. Six inconsistent in-memory variants could pass, including omitted history or a substituted source.

The revised verifier compares immutable Git evidence and rejects substitution of a historical receipt by a stage. The runtime remains unchanged. Local synthetic checks are recorded in the development receipt.

Hold this PR pending repeat verification. There is no release change. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
