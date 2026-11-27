# Phase 0 Demo Guide

This is a validation demo, not the SmartStore MVP.

1. Ensure the Perceive sample exists under `datasets/raw/perceive` as described in the feasibility report.
2. Run `npm run phase0:verify` from the repository root.
3. Inspect the JSON from `npm run validate:dataset`, `npm run inspect:videos`, and `npm run verify:projection` individually when investigating a failure.
4. Confirm the final Node test summary reports three passing tests and zero failures.

Expected facts are six cameras, 1792×672 stereo MP4s, 500 frames, approximately 15 FPS, two floor tracks, and six ground intersections inside the site03 extent. There is intentionally no CAD preview because a matching site03 model was not published.
