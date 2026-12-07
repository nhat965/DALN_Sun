# RA-02 implementation checkpoint

Date 2026-12-06 (Asia/Bangkok). Authored guide: `synthetic`; referenced execution/data/model artifacts: `real`; fault-injection fixtures: `synthetic`.

Canonical repository: `D:/Đồ án liên ngành`, branch `codex/ra02-retailaction`. RA-01 preservation commit: `5e540d0f64fc740b13a512d5cc802ee29fa90fe8`. All source inputs for new experiments come from RetailAction revision `49cb590723db921a4bd5a38adea92f6abd3f7a00` at `D:/RetailAction`.

The executable research slice provides indexed selective TAR access, strict event bundles, an internal evaluator, three actual CPU-trained RGB heads, a paired-video explorer and scoped analytics. Train 256 / validation 1277 / test 0. Paired clip class F1: Take 0.81419, Put 0.10067, Touch 0. Presence F1=0.84301 versus always-event 0.94811; temporal F1=0.22517. Paired-minus-rank0 bootstrap 95% includes 0. Accuracy is insufficient for production; official benchmark parity is unresolved.

Commands from repository root:

```powershell
npm run retailaction:source -- --help
npm run retailaction:baseline -- --help
npm run retailaction:product:build -- --help
npm run test:retailaction
npm --prefix frontend test
npm --prefix frontend run build
npm run product:start
```

Open `/app/?source=RESEARCH#retailaction` on the printed local port. Existing local acceptance server uses 127.0.0.1:18779; default entry uses 18767. Product source config pins `product-v2` SHA256 `7568649bbe652533d1572cf8d0f824995105a6c31799ad7f3774156355626a55`. Reproduction uses fresh output directories; see the ignored [full report](../reports/generated/ra-02-retailaction/RA02_EXECUTIVE_REPORT.md) and [commands](../reports/generated/ra-02-retailaction/REPRODUCE.md).

RA-02 tests 73/73 plus 24 subtests, frontend 17/17 and build pass. Full canonical 558/603, 45 fail, 0 skip remains separate from the isolated historical 82/82 pass. Chrome desktop/mobile and synthetic missing-model/video-error states were exercised. Evidence seal and final local commit are recorded in the generated report after commit. Large assets, evidence and pre-existing untracked user paths remain uncommitted. No push.

X3D checkpoint terms, CUDA qualification, publisher physical time/endpoints/pose ordering, Spatial Twin, MTMC and storewide business outcomes remain unresolved or blocked.
