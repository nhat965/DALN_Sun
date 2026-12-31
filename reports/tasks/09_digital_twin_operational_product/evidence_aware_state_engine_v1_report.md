# Evidence-aware state v1 · clock and input revalidation

This draft retains the [previous receipt](https://github.com/nhat965/DALN_Sun/blob/fef3e619a220b768d35ef32c8802a236b1fc06f3/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_receipt.json) and [report](https://github.com/nhat965/DALN_Sun/blob/fef3e619a220b768d35ef32c8802a236b1fc06f3/reports/tasks/09_digital_twin_operational_product/evidence_aware_state_engine_v1_report.md). The latest source needs a fresh run before review.

Adding fractional latency and elapsed time as floating-point seconds expired some fresh evidence exactly at its inclusive deadline. A batch index or custom iterator and a flag getter could also execute before validation. The protected source fixture remains unchanged.

The corrected comparison uses integer timestamps and the canonical decimal form of the declared age. The regression suite also exercises the independent second-pass failure. Local synthetic checks are recorded in the development receipt.

Hold this PR pending repeat verification. There is no release change. SIMULATION_ONLY · realDataReplay = NOT_RUN · groundTruthRelease = BLOCKED · businessImpactRelease = CANDIDATE_OR_BLOCKED.
