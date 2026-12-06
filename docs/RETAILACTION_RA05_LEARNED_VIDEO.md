# RA-05 learned video research

Authored source and protocol documentation are `synthetic`. Original RetailAction
pixels and actual derived caches, trained weights and execution measurements are
`real`. Dataset revision is `49cb590723db921a4bd5a38adea92f6abd3f7a00`.
The sealed test split is excluded from selection, decoding, inference and scoring.

The new RGB cache samples eight chronological encoded indices and resizes original
decoded pixels to 112×112. It preserves member hashes, original frame counts,
selected indices and timestamp availability. It does not upscale the old 64-pixel
cache. The paired input is uint8 `[B,2,8,112,112,3]`; labels, intervals, contact
points, pose and timestamps are absent from model inference inputs.

L1 trains a shared small frame CNN and ordered temporal convolutions. L2 trains a
small 3D CNN. Both retain spatial feature layout and use per-view features for
contact regression, simple masked feature fusion, five event queries and a binary
presence head. All parameters train from random initialization. External X3D,
R3D-18 and R(2+1)D weights remain blocked on exact artifact terms and provenance.
No pretrained weight was acquired.

Qualification, fitting-only learning sanity and scientific training are separate.
The eight-example sanity requires finite gradients, real optimizer updates, exact
checkpoint reload, a registered loss decrease and improved supervised assignment
on the same fitting examples. This does not demonstrate generalization. Main
training reinitializes the model, uses the final epoch only, and retains the
historical S1/development partition. S2 adds 1,328 verified empty-annotation fitting
clips, retaining all original rare-class events. Distribution, null-class loss
weights, presence weighting and optimizer updates change together under S2; this
comparison does not isolate a pure sample-count effect.

The registry freezes eight epochs, Adam 0.001, batch two, accumulation eight,
FP32, no augmentation or mining, and seeds 1702/1703/1704. Train-only development
governs expansion, shared thresholds and family selection. The quality objective
equally combines balanced presence, Put F1, macro-F1, internal temporal F1 and
`1/(1+count_MAE)`, subject to sensitivity floors. Fixed and selected operating
points retain every gate-rejected positive in evaluation. Seed 1702 is the fixed
export, never a validation-selected best seed. Original validation remains
repeated development validation, with no official benchmark or unbiased-test claim.

GPU tensor/conv/composite probes and actual fitting workers have different scopes
from full candidate training. Preserve native failures and explicit resource
guard stops, including the original and amended source/registry profiles. CPU
fallback has the same video input and numerical training settings; it qualifies
only the CPU scope actually executed. Neither environment nor the driver is
modified. A CPU result must not be reported as a GPU training result.

`npm run test:retailaction:learned` runs model, chronology, evaluator, runner-gate
and product tests. `npm run retailaction:learned -- --help` exposes the worker;
pass `--device cpu` for the historical portable CPU runtime. Cache extraction,
evaluation and independent replay are available through
`node scripts/run_retailaction_learned.mjs cache|evaluate|replay`.
Fresh output roots and the exact pinned source/cache/registry are required.

RA-02 remains the product default. Existing B1702 and E21702 presets remain
available. Only a real, eligible learned checkpoint can add a research preset.
Predictions are unreviewed and uncalibrated; they are separate from annotations
and human-reviewed events. No purchase, SKU/POS, storewide KPI, identity, physical
time, metres or camera/world reconstruction follows from these curated clips.
Executed results, failures, commands, QA and all acceptance gates are recorded in
ignored `reports/generated/ra-05-retailaction/`.
