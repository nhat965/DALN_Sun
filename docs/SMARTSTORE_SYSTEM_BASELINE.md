# SmartStore — Baseline hệ thống SS-01

Tài liệu `synthetic`, 2026-12-07. Current source baseline từ RA08 `43a85fb`, nhánh SS01. RetailAction RA01–08 đóng ở scope research/demo; không mở RA09. Kiến trúc logical hiện thực dùng một Node loopback server/React app với source-specific APIs và các pipeline Python/Node ngoại tuyến, không phải microservices mới.

```mermaid
flowchart LR
  UI["React /app/: shell và mode selector"]
  START["npm run product:start → frontend/start.mjs"]
  RA["RetailAction handler"]
  SIM["buildModernData: /store/*"]
  LEGACY["Retail dashboard server: route lịch sử"]
  PIN["Product-v5 SHA pin: annotation + AI lưu sẵn"]
  MEDIA["SQLite / TAR: clip validation theo mẫu và rank"]
  REVIEW["HUMAN_REVIEW 1.0.0: journal cục bộ"]
  FIX["Synthetic store fixture"]
  SC["Sales, inventory, forecast, scenario calculations"]
  HIST["Site03 / CITIC / PhysicalAI artifact readers"]
  PILOT["RETAIL_PILOT: checklist và readiness"]
  START --> UI
  START --> RA
  START --> SIM
  START --> LEGACY
  UI -->|"RESEARCH: mẫu, mô hình, rà soát"| RA
  RA --> PIN
  RA --> MEDIA
  RA --> REVIEW
  UI -->|"SIMULATION"| SIM
  SIM --> FIX
  FIX --> SC
  UI -->|"Chọn riêng nguồn lịch sử"| LEGACY
  LEGACY --> HIST
  UI -->|"RETAIL_PILOT"| PILOT
```

Research phục vụ annotation/prediction đã pin và media validation, không chạy model khi mở UI. Review journal tách riêng, mã reviewer tự khai báo. Simulation có sales, tồn, forecast proxy và ba scenario; Pilot chỉ readiness. Spatial lịch sử được opt-in riêng theo site, không ghép RetailAction với geometry/POS giả.

| Subsystem | Trạng thái theo scope | Giới hạn |
|---|---|---|
| Data ingestion | PARTIAL | No live camera ingestion or automatic onboarded store feeds |
| Camera management | PARTIAL | No live provisioning, calibration capture or fleet admin |
| Dataset adapters | PARTIAL | No generic adapter or MMPTRACK implementation |
| Computer vision | RESEARCH_ONLY | No production live detector. RA-06 oracle and conditional metrics never exposed as end-to-end |
| Object tracking | RESEARCH_ONLY | No RetailAction trajectory or cross-visit identity; accuracy requires compatible GT |
| Multi-camera association | RESEARCH_ONLY | No physical clock proof or verified identity accuracy; no fuzzy cross-source joins |
| Spatial projection | RESEARCH_ONLY | No independent surveyed residual from RetailAction or physical synchronization inferred |
| Spatial Digital Twin | PARTIAL | No RetailAction floorplan or deployed real retail twin |
| Customer behavior analytics | PARTIAL | Historical fusion run had zero multi-camera denominator. No compatible real zones/GT or transaction attribution |
| RetailAction interaction analysis | RESEARCH_ONLY | Research only, uncalibrated scores, no physical seconds/metres, purchase or store KPI |
| POS analytics | SIMULATION_ONLY | No real receipt capture, authenticated sale workflow or RetailAction POS linkage |
| Inventory intelligence | SIMULATION_ONLY | No ERP integration or guarantee of stock forecasts |
| Demand forecasting | SIMULATION_ONLY | No real holdout forecast accuracy or guaranteed demand |
| Operational decision support | SIMULATION_ONLY | No observed business impact, staffing optimizer or implied average wait/revenue |
| Human review | VERIFIED_IMPLEMENTED | Self-declared ID, trusted local storage, no auth or accuracy inference |
| Product UI | VERIFIED_IMPLEMENTED | No cross-browser or production readiness claim from RA-08 evidence |
| Security and provenance | PARTIAL | No production auth/tenant isolation. Prior 45 PhysicalAI permission failures separate; SS-01 status in engineering receipt |

Các trạng thái là theo scope, không đồng nghĩa đã triển khai trên cửa hàng thật. Ma trận generated có source paths, runtime entrypoint, I/O/contracts/data/tests/dependencies/routes và thời điểm evidence cho đủ 17 subsystems. Historical detector/tracker/association/fusion chưa chạy lại SS01; accepted association có zero links và fusion không có multicamera denominator. Metadata alignment không phải physical sync; projection computational không phải physical accuracy.

SS01 current: review 4/4, frontend 22/22, product/business/contracts 27/27, HTTP mode/scenario và 15 nhóm browser IAB desktop đạt. Các scope test chồng lấn. Fresh canonical startup/GET200/shutdown exit0; RA08 build tái sử dụng, SS01 build NOT_RUN vì product source không đổi. Tám seal/2.380 entries và 4 product payloads reverified. Full canonical SS01 NOT_RUN; 558/603 thuộc RA06 và 9 ACL paths vẫn USER_ACTION_PENDING. No product/scientific source, dependency, training, default or wire drift.

Readiness: scientific/engineering PARTIAL, product/demo PASS_WITH_WARNINGS, production NOT_READY. Không training, test evaluation, weights/dataset mới, adapter MMPTRACK hoặc ACL mutation. Không push/merge. Kế hoạch tích hợp: master còn ancestor thì chỉ fast-forward sau approval và kiểm lại; không merge blanket các side branches R10–12.

Startup và kiểm thử: xem `reports/generated/ss-01-system-consolidation/REPRODUCE.md`. Entry `npm run product:start`, default 18767; demo đặt `SMARTSTORE_FRONTEND_PORT=18787` với portable Python/FFmpeg theo runbook. URL http://127.0.0.1:18787/app/?source=RESEARCH#overview. Generated reports được ignore: SS01_EXECUTIVE_REPORT, CURRENT_SYSTEM_ARCHITECTURE, SYSTEM_MODULE_MATRIX, BUSINESS_CAPABILITY_MATRIX, RETAILACTION_PHASE_CLOSURE, PROJECT_COMPLETION_ROADMAP, QA_REPORT và seal. Large assets/caches/weights/journal giữ ngoài Git.

Ưu tiên: chốt scope/claim và rubric thật, xử lý quyền để nghiệm thu engineering, rehearsal/packaging trên máy đích. Usability và real-store data gates kế tiếp. Khi được cung cấp nguồn spatial, kiểm license/revision/site/camera/clock/calibration/coordinate/GT/coverage trước adapter; không mặc định có floorplan/POS/SKU. Không cần toàn bộ production feature để bảo vệ; chưa có tiêu chí trường được cung cấp.
