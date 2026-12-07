# Proposed PhysicalAI scientific protocols1.0.0

Status: **PROPOSED_NOT_APPROVED**. No metric implementation, model inference or scoring is authorized by Stage C. These are project-specific proposals, not official benchmark equivalence. Retain all ten cameras and source frames `[0,300)` at stride one.

## Publisher box evidence and loader compatibility

The [immutable NVIDIA dataset card](https://huggingface.co/datasets/nvidia/PhysicalAI-SmartSpaces/raw/d38193be60906679124732a4be9a6516821e2bed/README.md) documents nine whitespace columns, pixel XYWH with top-left origin, zero-based source frames, cross-camera object IDs and projected world bottom points. It does not establish inclusive/exclusive endpoints, visible-versus-full-body extent, clipping, ignore regions or exhaustive class/visibility completeness. The raw input has1,724 partially out-of-image pilot boxes under arithmetic extents; retain them unchanged.

The card-linked [NVIDIA evaluator CLI](https://github.com/NVIDIA-AI-Blueprints/video-search-and-summarization/blob/develop/libs/analytics/spatialai-data-utils/tools/evaluation/evaluate_aicity_mtmc.py) was inspected read-only on2026-12-03. Its current edition selector supports2025/2026 and its default matching uses3D-box IoU. The file declares Apache-2.0. It does not authenticate the2024 image-box endpoint or clipping convention. The inspected `develop` URL is mutable, so this observation is not a reproducible pinned evaluator candidate; no code is adopted. Point-only output must not enable its official3D-box HOTA path.

The [TrackEval MOTChallenge loader at the research-register revision](https://github.com/JonathonLuiten/TrackEval/blob/12c8791b303e0a0b50f753af204249e622d0281a/trackeval/datasets/mot_challenge_2d_box.py) expects a different layout, class/ignore metadata and preprocessing. Its format must not be applied directly to the NVIDIA nine-column file. [TrackEval box IoU primitives](https://github.com/JonathonLuiten/TrackEval/blob/12c8791b303e0a0b50f753af204249e622d0281a/trackeval/datasets/_base_dataset.py) cannot establish NVIDIA publisher semantics. A future source-specific evaluator adapter must preserve source frame identity and explicitly map any evaluator representation.

Candidate tracking evaluator: TrackEval revision `12c8791b303e0a0b50f753af204249e622d0281a`, [MIT license](https://github.com/JonathonLuiten/TrackEval/blob/12c8791b303e0a0b50f753af204249e622d0281a/LICENSE), requires NumPy/SciPy for the contemplated box-tracking path. It is not installed or executed. pycocotools/motmetrics are not selected or installed; selecting them would require a separate pinned version/license/dependency review. A project AP/retrieval/association implementation is only a proposed protocol here, not implemented metric code.

The pinned legacy MOT loader also contains `np.int` usages. It is a research candidate, not an assertion of compatibility with the workstation's modern NumPy. Any replacement revision or compatibility patch requires a separate provenance review before installation.

## Annotation availability and box policy requiring approval

Process frames0/1 through the later predictor normally. Their annotation absence has unresolved completeness. Proposed conservative scoring behavior: exclude unverified-absence frames from automatic FP/TN accounting while retaining their observations/state in the full pilot. Annotation-present frames also are not automatically exhaustive. Precision/AP and metrics requiring FN/FP populations remain blocked until a documented completeness/ignore decision is approved. Do not label a positive-only diagnostic as full detection precision or AP.

Proposed named box interpretation: `physicalai-arithmetic-xywh-no-clip-proposal-1.0.0`. Preserve raw values and use arithmetic extents only after approving a continuous interpretation. Do not add an inclusive pixel by assumption. Default proposal does not clip. If a later approved clipping variant is required, retain raw values, named transform, original and transformed area and boundary classification, and report the changed denominator. Fully outside/degenerate/nonfinite boxes must be explicitly accounted, not silently removed. This proposal cannot establish official NVIDIA equivalence.

## A. Person detection precision and recall

Require independent image-box matching, approved annotation eligibility/completeness and class semantics. Proposed fixed IoU0.50, one-to-one maximum-IoU assignment within each camera/source-frame, with deterministic record-ID tie breaks. Retain existing producer thresholds; do not use GT to tune them. A PR operating point must name its saved confidence threshold and eligible population. Unmatched predictions on unknown-completeness frames remain unassessed until protocol approval. No true-negative claim is available from missing rows.

The source has no per-row class column; the2024 card describes person labels. Proposed class mapping is the approved YOLOX COCO person index0 to canonical person, with the existing detection operating point0.30. Tracking's producer threshold0.10 is a separate declared input mode, not silently substituted into detection PR. Record producer/resolved configuration hashes and any score truncation. Do not fabricate source class/ignore fields.

## B. AP50 and AP50:95

Proposed descending-confidence greedy unmatched-GT matching, deterministic tie ordering, single documented person class, monotone precision envelope at101recall samples0:0.01:1. AP50 uses IoU0.50; AP50:95 averages0.50 through0.95 in0.05 steps. Preserve all emitted producer scores and disclose any producer confidence truncation. A candidate max-detections policy of100 per image must be approved and reported separately from tracker input limits. This is not called COCO AP unless a separately reviewed adapter proves protocol equivalence. Ignore/crowd flags cannot be fabricated from absent columns.

## C. Camera-local tracking

Propose pinned TrackEval HOTA/CLEAR/Identity adapters after approval. Camera/session scopes remain separate; rational timestamps and source frame IDs are preserved. Matching/visibility, annotation masks and continuity handling must be versioned. The77 raw annotation gaps and186 observed GT segments are coverage observations, not predicted-track fragmentation or ID switches. Report all matched, unmatched, mixed and unscorable populations. No metric is computed without compatible predictions.

Candidate CLEAR/Identity image matching uses IoU0.50; candidate image HOTA uses alpha0.05 through0.95 in0.05 steps, subject to verification against the approved evaluator implementation. MOT distractor/class preprocessing cannot be inferred from the missing source flags.

## D. Cross-camera appearance retrieval

Use independently matched predicted detection/track crops, never GT boxes supplied to the predictor. Query/gallery excludes the same camera and the identical source observation; positive labels require the same publisher identity across cameras, negatives require different identities. Propose deterministic first eligible observation per predicted camera-track, with crop/visibility quality fixed before features are inspected. The proposed gallery uses one representative per other-camera predicted track, without further temporal exclusion inside this short pilot; any different temporal rule requires a protocol revision. Queries lacking cross-camera positives are separately counted and do not silently improve the denominator.17,717 GT observation opportunities are not the final predicted-query denominator. Rank-5 additionally requires sufficient gallery size; report exclusions and identity coverage. World positions must not influence crop selection or ranking.

## E. Cross-camera association

Create independent predicted-local-track/GT correspondence from approved image matching. A proposed conservative mapping requires all matched observations of a tracklet to agree on one GT identity; mixed/unmatched tracklets remain explicitly accounted. Construct the full eligible cross-camera positive population independently of algorithm-generated candidate links. Specify temporal eligibility and transitive/global-state rules before scoring.20,191 same-source-frame GT observation pairs must not be used as the predicted-tracklet link denominator. Existing metre-based geometry/motion gates remain blocked on this source until world units and target semantics are established; do not change thresholds to force links.

## Deferred world metrics and Stage D boundary

Localization/global trajectory metrics need world units, axes, origin, target-point correspondence and a one-state-per-identity-time reference. Raw finite XY fields and matching camera PTS do not supply these proofs. Official3D-box HOTA also needs compatible3D box predictions. These capabilities remain disabled.

Stage D proposal: review/approve source contracts and the unresolved policies above; retain the completed Stage C-R authorization/evidence for the two existing Perceive model regressions; approve a bounded NVIDIA inference experiment separately with frozen source selection and resolved configuration hashes. Do not run Stage D automatically.
