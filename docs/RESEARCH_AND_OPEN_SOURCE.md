# Research and Open-source Register

Review date: 2026-12-01. Revisions below are read-only observations unless an implementation decision pins a release. A listed project is not automatically a dependency. P1-04 approves only the exact YOLOX-Tiny artifact described below; every other candidate remains unchanged.

## Selection policy

Every candidate is assigned one decision: `ADOPT`, `ADAPT`, `PORT`, `REFERENCE`, `BENCHMARK`, `DEFER`, `REJECT`, or `NOT EVALUATED`. Integration additionally requires an exact revision, code and weight licenses, compatible input/output contract, environment/resource spike, safe artifact loading, tests, and rollback. A paper or README alone is insufficient evidence.

## Code and method shortlist

| Component / method | Paper / official source | Repository revision | License evidence | Decision | Rationale and verification status |
|---|---|---:|---|---|---|
| PRCV Multiview | Official PRCV source and Perceive dataset | `7e334db96ca7ab685628365a2eaa2d5e8117eac3` | Apache-2.0 code; dataset CC-BY-NC-4.0 | ADAPT | Primary camera/scene semantics and downstream geometry reference. P0-08 adapted calibration math; P0-09 additionally traced `floor-histogram.hpp::{Params::hist_sz,project_to_histogram_f,unproject_hist_xyz}` and Site03 scene/grid assets. The accepted `z=0` meaning is publisher computational localization, not surveyed physical accuracy. The legacy runtime is not adopted. |
| YOLOX | Official repository/source; release `0.1.1rc0` | adapter source `6ddff4824372906469a7fae2dc3206c7aa4bbaee`; release `e1052df71842031413f6030723c3607b839c80ce` | Apache-2.0 code; official ONNX release asset reviewed separately, with no separate checkpoint statement or publisher checksum | ADAPT | P1-04 selects only YOLOX-Tiny. The 20,219,662-byte official ONNX has local SHA-256 `427cc366…70b0f7`, runs locally through OpenCV DNN with no pickle/auto-download, and is approved only for local non-commercial research/no redistribution. CPU execution and canonical P1-03 output were verified; no accuracy metric is claimed. |
| RT-DETR | Official repository/source | `df2a96c8c3a098567a1149bf0248da6efe6d495d` | Apache-2.0 code; weights remain per-artifact review | REFERENCE | P1-03 observed labels/boxes/scores and original-image scaling semantics. Compatible through an adapter; no runtime or accuracy claim. |
| torchvision detection API | Official source/documentation | `4174d08e42fb04453a373a1208bb086913347adf` | BSD-3-Clause code; weights/datasets have separate terms | REFERENCE | Common boxes/labels/scores output supports the canonical boundary. It is not added to the project environment. |
| MMDetection | Official repository/source | `cfd5d3a985b0249de009b67d04f37263e11cdf3d` | Apache-2.0 code; model artifacts/config dependencies require separate review | REFERENCE | Confirms the need for adapters around preprocessing, coordinate restoration, class, score, and box outputs. Not installed or selected. |
| Ultralytics YOLO family | YOLO paper lineage; current implementation is a separate evolving family | `9955dd0b003f4e39bb09076aa3c9350b021ba4a4` | AGPL-3.0 repository; enterprise option; weight terms require per-artifact review | DEFER | Useful pretrained detector candidate, but it is not selected or installed. P1-04 needs a detector/license/runtime spike and an approved model/weight revision before integration. |
| ByteTrack | arXiv:2110.06864 | `d1bf0191adff59bc8fcfeaa0b33d3d1642552a99` | MIT | ADAPT | Executed in P1-05 as a tracking-only NumPy port with canonical detections, explicit frame accounting, independent camera/sensor state, deterministic replay, and no training stack. |
| BoT-SORT | arXiv:2206.14651 | `251985436d6712aaf682aaaf5f71edb4987224bd` | MIT | BENCHMARK | Comparative tracker only after ByteTrack baseline. Camera-motion compensation is off by default for fixed cameras unless evidence supports it; not executed here. |
| TorchReID / OSNet | arXiv:1905.00953 | `f8cd150fdf77e8d9e1ed143b7f308c2c609ded50` | MIT code; official Market1501 checkpoint has no separate terms found | ADAPT | P1-07 uses only OSNet x0.25 through safe tensor-only conversion to verified ONNX and OpenCV DNN CPU. Local non-commercial research/no redistribution only; 512-D session-ephemeral features, no identity decision or accuracy claim. |
| BoxMOT | Official repository | `8351f5c74d5dda49cd1b322664f5cd42230cdb6a` | AGPL-3.0 | REJECT | Overlaps the narrower planned adapters and adds copyleft/dependency surface. Keep out of the current production graph; individual algorithm papers may still be consulted. |
| TrackEval / HOTA | HOTA arXiv:2009.07736 | `12c8791b303e0a0b50f753af204249e622d0281a` | MIT | ADAPT | P1-09 confirms current Site03 predictions/labels are incompatible with conventional image-box tracking metrics, so TrackEval is deliberately not installed or executed. Retain as a future adapter only after an approved dataset supplies compatible formats/semantics. |
| MVDet | arXiv:2007.07247 | `8b4792f899a3b8522b0cdcf2d8a06797838969ec` | No clear repository license found in inspected root | REFERENCE | Useful ground-plane feature projection concept. Pinhole/homography/dataset assumptions and absent clear license block code reuse. |
| MVDeTr | arXiv:2108.05888 | `7c901bc30dd4caba07ab3e37790c50e2b12afbd1` | MIT with third-party notices | REFERENCE | Advanced feature-fusion reference after geometric baseline; training/resource and camera-model compatibility are not evaluated. |
| TrackTacular | arXiv:2403.12573 | `d9a0a3b88640f1cf4ad81810f6082f44cbd65efc` | No license file exposed in inspected repository root | REFERENCE | BEV tracking research reference only; no code copying or dependency until license and Perceive compatibility are resolved. |
| RetailVision | Community implementation | `a0fae89b97fa45dd7e86ac0627935a682ec68ce8` | MIT code; datasets/weights retain separate terms | REFERENCE | Useful workflow and uncertainty-reporting comparison, not an authoritative source and not a drop-in architecture. Its claims were not reproduced. |
| OmniTrack | Community source linked from the supplied portfolio | `f84694e3832ced08f03aa838c2dc9ac4c7d283e1` | GitHub API reports `NOASSERTION`; no approved reusable license | REFERENCE | Visual/architecture reference for camera monitoring, coverage, global trajectories, heatmap, 2D/3D views and playback concepts. README claims and demos were not reproduced; no source is copied or installed. |
| Supplied Ashish Isaac portfolio / Sakshi AI | User-supplied public portfolio | NOT VERIFIED | NOT VERIFIED | REFERENCE | Visual/architecture/research reference only for interactive retail digital-twin concepts. Website behavior is not treated as production evidence, and compatibility/source/license remain unverified. |

`ADAPT` does not authorize installation. Each implementation milestone must pin a reviewed revision rather than silently following the observed `HEAD`.

Official/reference links: [PRCV Multiview](https://github.com/prcvlabs/multiview), [Perceive dataset](https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking), [YOLOX](https://github.com/Megvii-BaseDetection/YOLOX), [RT-DETR](https://github.com/lyuwenyu/RT-DETR), [torchvision](https://github.com/pytorch/vision), [MMDetection](https://github.com/open-mmlab/mmdetection), [Ultralytics](https://github.com/ultralytics/ultralytics), [ByteTrack](https://github.com/FoundationVision/ByteTrack), [BoT-SORT](https://github.com/NirAharon/BoT-SORT), [TorchReID](https://github.com/KaiyangZhou/deep-person-reid), [BoxMOT](https://github.com/mikel-brostrom/boxmot), [TrackEval](https://github.com/JonathonLuiten/TrackEval), [MVDet](https://github.com/hou-yz/MVDet), [MVDeTr](https://github.com/hou-yz/MVDeTr), [TrackTacular](https://github.com/tteepe/TrackTacular), [RetailVision](https://github.com/Jay14090/retailvision), [OmniTrack](https://github.com/AshishIsaac/OmniTrack), and the [supplied portfolio](https://ashishvisaac-portfolio.ashishrenesh.workers.dev/).

## Dataset register

| Dataset | Observed revision / access | License / provenance | Decision | Role and limitations |
|---|---|---|---|---|
| PRCV Multiview Retail Tracking (Perceive) | `6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5`; local manifest records `6cf0e10` | CC-BY-NC-4.0; real privacy-processed; research/education only | ADOPT | Current reference. Scenario 007 has six calibrated stereo streams and global floor tracks, but no per-camera boxes or same-site CAD. Physical synchronization and physical localization accuracy remain unverified. |
| NVIDIA PhysicalAI-SmartSpaces | `d38193be60906679124732a4be9a6516821e2bed`; approved MTMC_Tracking_2024 val/scene_041 only | CC-BY-4.0; synthetic | ADAPT (Stage C PASS_WITH_WARNINGS; science pending) | Stage B accepted acquisition: 21 files, 2,099,415,266 bytes. Stage C implements all-ten-camera frames [0,300) source integration and evaluation-only GT. Stage C-R full regression passes 515/515 after the two historical Perceive model tests were authorized; no NVIDIA inference, scientific score or world capability is established. Other scenes/editions/assets remain unapproved. |
| MMPTRACK | Signed terms and maintainer approval required | Research-only terms; package/license text not obtained | DEFER | Potential real indoor MTMC benchmark with boxes/global IDs. Not a dependency and not redistributable until access and exact terms are approved. |

Site/site-revision separation remains mandatory. Synthetic NVIDIA data may measure integration and controlled generalization; it cannot substitute for real Perceive evidence or be mixed into one scene.

Dataset links: [NVIDIA PhysicalAI-SmartSpaces](https://huggingface.co/datasets/nvidia/PhysicalAI-SmartSpaces) and [MMPTRACK access page](https://iccv2021-mmp.github.io/subpage/dataset.html).

## Integration decisions and risks

- **Immediate architecture reuse:** existing local validators, decoder, calibration adapter, NumPy geometry, and test runner.
- **P1-03 boundary:** detector outputs normalize to canonical xyxy/score/class plus preprocessing provenance; trackers normalize box/lifecycle/ID scope; appearance stores artifact references rather than embedded model objects; evaluators receive explicit coordinate/data-mode adapters.
- **Next external integration candidate:** P1-09 may adapt TrackEval only where labels are compatible; P1-06 reuses existing internal geometry contracts and adds no new tracker.
- **Future appearance candidate:** OSNet only after a privacy/weights/domain-shift spike. Appearance is optional evidence, never identity truth.
- **Research-only fusion:** MVDet, MVDeTr, TrackTacular, and EarlyBird concepts remain behind the geometric late-fusion baseline and resource gate.
- **License blockers:** Ultralytics and BoxMOT are AGPL-3.0; MVDet and TrackTacular lack a clear inspected license; model weights and their training datasets may differ from repository licenses.
- **Supply-chain gate:** do not enable remote code, unsafe pickle/deserialization, unchecked downloads, install scripts, or model auto-download. Record SHA-256, source URI, license, revision, format, and loader policy for every artifact.

## Scientific use

The project contribution is not a claim that the listed algorithms are novel. The candidate research question is whether calibrated geometry, time, topology, motion, observation quality, and optional appearance improve anonymous session-scoped MTMC association under fisheye/privacy-processed retail video. The required ablation and limits are defined in `EXPERIMENT_PLAN.md`.
