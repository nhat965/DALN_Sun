# Multi-Camera Tracking

Status: P1-08 association executed after P1-05 local tracking, P1-06 geometry and P1-07 appearance extraction. Ten real-data candidate pairs were fully accounted; two were eligible but ambiguous, so no cross-camera link was forced. Seven anonymous singleton Global IDs were produced. Compatible tracking/association accuracy metrics and P2-03 global trajectory fusion remain unimplemented.

## Primary baseline

The tracking-first pipeline uses one detector and one per-camera tracker, then associates tracklets with separate evidence channels: time, camera topology, calibrated position and uncertainty, motion, observation quality, and optional appearance. Independent per-camera outputs and naive count summation are control baselines, not the target result.

Before a soft cost is evaluated, hard gates reject impossible time overlap/handover, invalid coordinates, impossible motion, camera/track conflicts, and duplicate observations. Overlapping cameras may produce simultaneous observations of one person; non-overlapping cameras may produce sequential handovers. Those cases require different constraints.

A candidate cost is a normalized, configuration-recorded combination of appearance, geometry, time, and motion distances. Cosine distance, metres, and seconds are never added in raw units. Missing evidence remains missing and changes confidence; it is not replaced by a favorable default. Thresholds/weights are tuned on training/validation data, never the test set.

## Identity and lifecycle

Association produces a per-channel score/gate breakdown and one of `matched`, `unmatched`, or `ambiguous`; it must not force a merge. Hungarian assignment is a baseline tool, not a complete lifecycle design. The implementation must handle many cameras observing one person, conflict resolution, termination, re-entry, occlusion, variable frame intervals, and duplicate prevention.

Global IDs are random anonymous identifiers scoped to one dataset session and processing run. They are not real identities and cannot be linked across visits. Track points retain local-camera/frame/timestamp/coordinate/model evidence. Appearance, if approved, is aggregated at tracklet level, session-scoped, ephemeral, and ablated separately.

The P1-08 baseline uses publisher source-frame indices only as offline computational alignment; physical synchronization is `UNVERIFIED`. Hard temporal, geometry and motion gates precede a provisional geometry/appearance cost. Competing eligible edges within the configured margin remain `ambiguous`. See `HYBRID_MULTI_CAMERA_ASSOCIATION.md` for configuration, executed evidence and limitations.

## Evaluation

Controlled ablations compare geometry-only, geometry+time/topology, +motion, and permitted appearance fusion with identical observations/splits. Metrics may include IDF1, HOTA, ID switches, fragmentation, duplicate-count error, global-ID precision/recall, trajectory completeness and spatial error only when the ground-truth/evaluator semantics are compatible.

Scenario 007 supplies global floor tracks but no per-camera 2D boxes, so it cannot alone support detector AP or conventional image-space HOTA/IDF1. See `EXPERIMENT_PLAN.md` and `RESEARCH_AND_OPEN_SOURCE.md`.
