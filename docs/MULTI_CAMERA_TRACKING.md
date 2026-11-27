# Multi-Camera Tracking

The primary baseline is independent per-camera tracking followed by naive count summation. The research method associates tracklets using time compatibility, camera topology, ground-plane distance, velocity continuity, entry/exit regions, and uncertainty. Appearance similarity is optional, session-scoped, ephemeral, and must be ablated separately.

Association produces a score breakdown and one of `matched`, `unmatched`, or `ambiguous`; it must not force a merge. Global IDs are random anonymous identifiers valid only within one video/shopping session. Track points retain their local-camera evidence.

Evaluation plan: compare independent tracking, spatial-temporal association, and permitted fused signals using IDF1, HOTA, ID switches, duplicate-count rate, global-ID precision/recall, and trajectory position/completeness. Scenario 007 supplies global floor tracks but no per-camera 2D boxes, so it alone cannot support every standard metric.
