# Cấu trúc repository SmartStore

Chỉ mục hiện hành: [docs/INDEX.md](INDEX.md) · Cleanup inventory: [docs/REPOSITORY_CLEANUP_INVENTORY.md](REPOSITORY_CLEANUP_INVENTORY.md)

Phần cleanup ở cuối tài liệu này là lịch sử dọn dẹp cục bộ. Trạng thái tracked-content hiện tại được ghi trong Cleanup inventory.

Tài liệu `synthetic`, cập nhật 2026-12-07. Repository canonical trên máy dự án là `D:\Đồ án liên ngành`; đường dẫn này không phải yêu cầu trên máy clone. Mô tả dưới đây phản ánh code đang có, không nâng các module nghiên cứu thành hệ thống production.

## 1. Phân biệt source và tài sản cục bộ

```text
SmartStore/
├── README.md                     Điểm bắt đầu: chạy app, mode, test, giới hạn
├── AGENTS.md                     Quy tắc phát triển và provenance
├── package.json / package-lock.json   Node orchestration và lockfile gốc
├── pyproject.toml                Python project, pytest markers, lint config
├── .env.example                  Ví dụ cấu hình, không chứa secret thật
├── .gitignore / .gitattributes    Ranh giới Git và quy tắc line endings
├── frontend/                     Ứng dụng React/TypeScript
├── packages/                     Các module nghiệp vụ và nền tảng
├── scripts/                      CLI/setup/build/test/research entrypoints
├── schemas/                      JSON Schema, giữ các version lịch sử
├── configs/                      Các cấu hình và pin được review
├── datasets/
│   ├── examples/                 Manifest fixture synthetic trong Git
│   ├── manifests/                Liên kết nguồn/asset/site trong Git
│   ├── catalogs/                 Metadata inventory trong Git
│   ├── raw/                      Dữ liệu cục bộ, ignored
│   └── processed/                Dữ liệu xử lý cục bộ, ignored
├── requirements/                 Python dependency lockfiles
├── tests/                        Node và Python tests
├── docs/                         Hướng dẫn, thiết kế, lịch sử khoa học/kỹ thuật
├── reports/
│   ├── README.md                 Giải thích kết quả cục bộ
│   └── generated/                Evidence, sealed runs, journals; ignored
├── models/, weights/, checkpoints/   Model artifacts cục bộ, ignored
├── node_modules/, frontend/node_modules/  Dependency đã cài; ignored
├── frontend/dist/                Build đang phục vụ app; ignored
├── .tools/, .venv/               Portable tools / Python environment; ignored
├── .codex/                       Cấu hình agent riêng trên máy; ignored
└── .cache/                       Checkout/work-in-progress/forensics cục bộ; ignored
```

Một số thư mục cục bộ không xuất hiện khi clone. Xóa cache thuần khác với xóa `.cache/` toàn bộ: thư mục sau đang chứa cả checkout có thay đổi chưa commit và tài liệu forensics. Chỉ gỡ checkout sạch, hoặc checkout có toàn bộ thay đổi trùng SHA-256 với bản vẫn giữ trong repository chính; commit/ref phải còn phục hồi được và không có ignored data riêng. Các file cá nhân/chưa commit, dữ liệu, môi trường đang dùng và historical evidence được giữ.

## 2. Luồng ứng dụng canonical

```mermaid
flowchart LR
  Start["npm run product:start"] --> Server["frontend/start.mjs · loopback"]
  Server --> UI["frontend/dist → React /app/"]
  Server --> Modern["retail_dashboard/modern_data.mjs · /store/*"]
  Server --> RA["retailaction_product/server.mjs"]
  Server --> Legacy["retail_dashboard/server.mjs · historical routes"]
  Modern --> Fixture["Synthetic fixture + commerce/scenario calculations"]
  RA --> Snapshot["Pinned product-v5 · annotation + saved prediction"]
  RA --> Media["Authorized validation media/index/cache"]
  RA --> Review["review-store.mjs · local journal"]
  UI --> Pilot["Pilot readiness · not connected"]
```

UI không tự training hoặc suy luận model mới khi người dùng mở Research. Các CLI nghiên cứu chạy tách biệt và tạo artifacts. Các route `/product/`, `/twin/` lịch sử còn có callers/tests nên vẫn giữ; entry chính là `/app/`.

## 3. Frontend

| Đường dẫn | Vai trò |
|---|---|
| `frontend/src/App.tsx` | Nối mode, query, route, selected entity và drawer bằng chứng |
| `frontend/src/AppShell.tsx` | Sidebar, navigation và shell responsive |
| `frontend/src/ProductFlow.tsx` | Research Overview theo sample/model/review progress và Pilot entry |
| `frontend/src/business/Business.tsx` | Sales, stock/forecast, workload, recommendations, setup và data readiness |
| `frontend/src/business/VisualAnalytics.tsx` | Biểu đồ nghiệp vụ dùng cùng nguồn |
| `frontend/src/Scenario.tsx` | Chọn tham số, tính và giải thích checkout/layout/inventory |
| `frontend/src/ScenarioReplay.tsx` | Phát lại hai phương án với clock phù hợp |
| `frontend/src/retailaction/` | Player hai view, timeline/contact, review/history, model/source contracts |
| `frontend/src/scene/` | 2D/3D simulation, camera và spatial workspace theo nguồn |
| `frontend/src/playback/` | Clock, seek/step, frame/time và trajectory helpers |
| `frontend/src/api.ts`, `types.ts`, `types-ui.ts`, `citic.ts` | HTTP/schema validation và types theo nguồn |
| `frontend/src/ui/`, `components/ui/`, `hooks/`, `lib/` | Các primitive/components/helpers tái sử dụng |
| `frontend/src/visual/` | Palette và mô tả chart/journey |
| `frontend/src/*.css` | Token/theme, shell, component và workspace styles |
| `frontend/start.mjs`, `scenario-detail.mjs` | Static/API wrapper và dữ liệu phát lại |
| `frontend/tests/` | Tests chạy bằng Node; bao gồm API, playback, journey và RetailAction |
| `frontend/PRODUCT.md`, `DESIGN.md` | Ngữ cảnh sản phẩm và thiết kế hiện tại |
| `frontend/THIRD_PARTY_NOTICES.md`, `third_party_licenses/` | License/notices của code, font, component và thư viện |

## 4. Packages nghiệp vụ

`packages/retail_dashboard/` là module nghiệp vụ trung tâm:

- `server.mjs`: route product/spatial/legacy, được wrapper canonical tái sử dụng.
- `modern_data.mjs`: response cho UI mới, không thay thế các phép tính nguồn.
- `store_fixture.mjs`, `commerce_fixture.mjs`: fixtures synthetic có provenance.
- `store_context.mjs`, `retail_command_data.mjs`: scope, layout, camera/zone/SKU và thông tin tổng hợp.
- `commerce.mjs`, `commerce_intelligence.mjs`: ledger bán, tồn và forecast proxy.
- `store_checkout.mjs`: arrival/service events và queue metrics.
- `store_connected_scenarios.mjs`, `store_layout_connected.mjs`, `store_inventory_connected.mjs`: ba phương án dùng cùng source/assumptions.
- `whatif_operations.mjs`, `whatif_spatial.mjs`, `decision_support.mjs`: các đường tính/đề xuất lịch sử còn được tests và routes sử dụng.
- `pilot_readiness.mjs`: yêu cầu nguồn và readiness. Setup trong frontend kiểm cú pháp JSON; module validation đầy đủ theo URL `/store/store_camera_registration.mjs` hiện chưa có trong source tracked, nên chưa coi đăng ký camera là hoàn chỉnh.
- Các HTML/JS/CSS product/twin/dashboard và `spatial_data.mjs`: giao diện/adapter lịch sử; chưa có căn cứ xóa như code orphan.

Tất cả kết quả commerce và scenario hiện được kiểm chứng trong Simulation. Không nối RetailAction sample ID với giao dịch, SKU hoặc customer identity.

## 5. Packages dữ liệu, CV và spatial

| Nhóm | Module | Input → output / giới hạn |
|---|---|---|
| Manifest/validation | `dataset_manifest`, `dataset_validation`, `contracts` | Schema, semantic/source/path checks → báo cáo/record hợp lệ |
| Runtime capabilities | `environment_doctor` | Kiểm tool/env → khả năng và lỗi được báo rõ |
| Media | `video_inspection`, `video_decoding` | Authorized video → metadata/frame/PTS; không tự xác lập physical sync |
| Multi-camera frames | `multi_camera_iterator` | Manifest/camera/timebase → frame batches theo metadata |
| Camera geometry | `calibration`, `spatial_localization`, `perception_geometry`, `spatial_mapping` | Pixel/ray/constraint → projection có status; cần đúng camera/site/calibration |
| Perception | `person_detection`, `local_tracking`, `appearance_reid` | Frame → detection → local track/feature; IDs giới hạn theo camera/run |
| Association | `multi_camera_association` | Tracklets và evidence → match/unmatched/ambiguous; không identity qua nhiều lượt ghé |
| Fusion/analytics | `global_trajectory_fusion`, `anonymous_spatial_analytics` | Valid world observations → trajectory/heat/dwell/flow trong coverage |
| Ground truth/evaluation | `ground_truth`, `evaluation_harness` | Labels và predictions riêng → chỉ số theo ngữ nghĩa tương thích |
| Orchestration/replay | `vertical_slice`, `replay2d` | Ghép pipeline đã có và đọc artifacts; không tự nâng chất lượng khoa học |
| Nguồn lịch sử | `physicalai_source`, `physicalai_detection`, `spatial_foundation` | Adapter/contract theo nguồn, không phải dataset mới được tích hợp trong SS-02 |

Historical detection/tracking/spatial có source và evidence cũ, không đồng nghĩa đã triển khai live retail. Association accepted case từng không nhận link vì ambiguity; fusion thiếu multi-camera denominator trong accepted run. Xem [baseline SS-01](SMARTSTORE_SYSTEM_BASELINE.md).

## 6. Packages RetailAction

| Nhóm | Module | Vai trò |
|---|---|---|
| Dữ liệu/sự kiện | `retailaction_source`, `retailaction_events`, `retailaction_research_data` | Archive index, sample media, event/summary/provenance và fitting/dev scopes |
| Baseline RA-02 | `retailaction_model`, `retailaction_evaluation` | RGB features + learned heads và evaluator nội bộ |
| RA-03 | `retailaction_research_model`, `retailaction_research_evaluation` | Các candidate và ablation đã chạy trong lịch sử |
| RA-04 | `retailaction_representation`, `retailaction_reliable_model`, `retailaction_reliability_evaluation` | Representation/presence-gating và false-positive tradeoffs |
| RA-05 | `retailaction_learned_video`, `retailaction_learned_model`, `retailaction_learned_evaluation` | Scratch learned video models, loader và evaluation đã lưu |
| RA-06 diagnostics | `retailaction_component_diagnostics`, `retailaction_diagnostic_audit`, `retailaction_oracle_classifier`, `retailaction_presence_diagnostic`, `retailaction_spatial_diagnostics` | Các head/component probes; oracle metrics không phải end-to-end |
| Product/review | `retailaction_product` | Read-only pinned snapshots, media allowlist và journal review riêng |

RA-02 mặc định; RA-03/04/05 opt-in. Không có integrated RA-06 candidate. Giai đoạn RA-01–08 đóng ở scope research/demo; giữ module và source để truy vết, không xóa theo tiêu chí “ít được import vào UI”.

## 7. Scripts và cấu hình

| Vùng | Nội dung / cách dùng |
|---|---|
| `scripts/setup_environment.ps1`, `environment_doctor.mjs`, `ffmpeg_smoke_test.mjs` | Setup/diagnose môi trường hiện hữu; không cần cho Simulation thuần |
| `scripts/validate_*`, `inspect_*`, `verify_*`, `decode_videos.mjs`, `iterate_multicamera.mjs` | Manifest, video và geometry validation/inspection |
| `scripts/detect_persons.mjs`, `track_persons.mjs`, `extract_appearance.mjs`, `associate_multicamera.mjs`, `fuse_global_trajectories.mjs`, `extract_spatial_analytics.mjs` | Entrypoint pipeline CV/spatial ngoại tuyến |
| `scripts/run_vertical_slice.mjs`, `evaluate_baseline.mjs`, `build_replay2d.mjs` | Orchestration, evaluation và replay |
| `scripts/run_retailaction*.mjs`, `run_ra*.py`, `train_*.py`, `build_ra*.py`, `qualify_*.py`, `replay_ra*.py` | Nghiên cứu RetailAction đã đóng; không chạy chỉ để demo |
| `scripts/retailaction_product_media.py` | Worker phục vụ clip đã được cấp quyền |
| `scripts/qa_ra08_mode_scenarios.mjs`, `measure_ra08_startup.mjs` | Kiểm mode/scenario và startup canonical có đóng process |
| `scripts/serve_ra08_fault_fixture.mjs` | Harness lỗi synthetic riêng cho QA, không production import |
| `scripts/audit_ra*_regression*.ps1` | Công cụ lịch sử; ACL work hiện tạm hoãn, không tự chạy/sửa quyền |
| `scripts/verify_*_preservation.py` | Đối chiếu seal lịch sử khi thật sự cần; không là bước bắt buộc mỗi thay đổi UI |
| `configs/retailaction/` | Pin source/product snapshot và baseline model; root dữ liệu tùy máy |
| `configs/models/`, `detection/`, `association/`, `fusion/`, `analytics/`, `evaluation/`, `runtime/`, `sources/`, `spatial/` | Cấu hình đã phiên bản hóa theo task/source |

`schemas/` giữ Dataset/Calibration/Prediction/Experiment/Ground Truth/Evaluation/Analytics/Replay/Spatial/Retail-event contracts. Không bỏ phiên bản cũ nếu artifacts lịch sử còn tham chiếu. `requirements/bootstrap.lock.txt`, `core.lock.txt`, `cv.lock.txt`, `dev.lock.txt` phân tách dependency Python; root và frontend có lockfile Node riêng.

## 8. Tests và tài liệu

- `tests/*.test.mjs`: Node unit/integration/security và module business/product.
- `tests/python/`: Python unit/synthetic/CV/geometry/evaluation. Marker và giới hạn Python trong `pyproject.toml`.
- `frontend/tests/`: tests UI-domain/API không thay cho browser acceptance.
- `scripts/run_test_suites.mjs`: phân nhóm suite; full có các yêu cầu dữ liệu/quyền riêng.
- `docs/SMARTSTORE_SYSTEM_BASELINE.md`: điểm vào kiến trúc hiện tại.
- `docs/PROGRESS.md`, `DECISIONS.md`: tiến độ và quyết định theo thời gian.
- `docs/ENVIRONMENT_SETUP.md`, `TESTING.md`: cài đặt và cách kiểm thử.
- `docs/RESEARCH_AND_OPEN_SOURCE.md`: provenance/license/reuse.
- Các tài liệu P0/P1/P2, R1 và RA: bằng chứng/thiết kế lịch sử; giữ link để truy vết.

## 9. Dọn dẹp và GitHub

Được dọn: Python bytecode và pytest/Ruff cache trong source tree, TypeScript build-info và các checkout tạm sạch/trùng lặp đã xác minh. Không đổi ACL, không đi vào chín đường dẫn regression đang bị khóa. Không xóa datasets, model weights, sealed reports, journal hoặc file chưa commit của người dùng.

GitHub chứa source, contracts, cấu hình không-secret, tests, lockfiles, licenses và tài liệu. Các tệp lớn/cá nhân/môi trường vẫn ignored. Nhánh dọn dẹp được push riêng; không force-push, merge hoặc thay `master`. Thay đổi SS-02 đang làm dở được giữ ngoài nhánh phát hành này.

### Sau khi clone

1. Cài root/frontend dependencies theo lockfile, build rồi chạy `/app/` theo [README](../README.md).
2. Dùng Simulation để xem luồng nghiệp vụ ngay.
3. Muốn Research phải cung cấp đúng source/artifact/media đã được phép và cấu hình lại đường dẫn máy. Không có auto-download hoặc mặc định dataset/weights được phân phối qua repository.
4. Kiểm thử phần độc lập. Full regression ACL lịch sử đang tạm hoãn; không dùng nó để chặn mọi workflow hoặc báo toàn bộ hệ thống đã PASS.

### Kết quả vòng dọn dẹp này

Đã xóa 150 file cache/bytecode/build-info/archive tái tạo được (5.140.156 byte) và gỡ sáu checkout tạm: ba checkout sạch, ba checkout chỉ có thay đổi trùng SHA-256 với bản chính. Các branch/commit và bản nguồn chính được giữ. Những checkout chứa phiên bản riêng, decoder forensics và file cá nhân không bị xóa.

Kiểm thử sau dọn: 8/8 product/API/review, 22/22 frontend, năm manifest validation không có lỗi chặn; các cảnh báo semantic về metadata/đơn vị chưa xác minh được giữ nguyên. Các scope có thể chồng lấn; đây không phải full canonical regression. Không thay UI/model/business calculations và không xử lý ACL.
