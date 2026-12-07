# P2-01 Stage D-2 — command specification, chưa được phép thực thi

D-1 chỉ chuẩn bị executable adapter/evaluator. Phải có authorization riêng, implementation commit sạch đã review (hiện chưa commit), protocol/producer pins khớp, accepted regression, model/raw/source hashes và license, đủ budget12GB/free reserve trước mọi NVIDIA constructor/warmup. Không set gate hoặc chạy các lệnh dưới đây trong D-1. Gate token là application control, không phải chứng chỉ hay OS sandbox.

Các lệnh PowerShell sau là specification cho lần thực thi đã được cho phép sau này, chạy tại canonical checkout `D:\Đồ án liên ngành`. Tên output phải mới; thay placeholder RUN bằng execution ID đã ghi nhận. Evidence hash các file source/config/environment và authorization bên ngoài prediction bundle trước run.

```powershell
$env:SMARTSTORE_PYTHON='D:\Đồ án liên ngành\.tools\python-embed\python.exe'
$env:SMARTSTORE_USE_PROJECT_TOOLS='1'
$env:SMARTSTORE_NVIDIA_DETECTION_EXECUTION='AUTHORIZED_STAGE_D2'
node scripts/physicalai_detection.mjs produce --selection SMOKE --output 'D:\Đồ án liên ngành\reports\generated\physicalai-detection\RUN-smoke' --authorization AUTHORIZED_STAGE_D2
```

SMOKE đủ10 cameras×frames0/1/2=30; functional only, không scoring, tuning hay primary denominator. Kiểm tra PTS, all30 coverage,1.2 contracts, empty/missing/failure, preprocessing và budget. Dừng nếu fail; không đổi selection/threshold. Chỉ sau smoke acceptance và authorization full tương ứng:

```powershell
node scripts/physicalai_detection.mjs produce --selection FULL --output 'D:\Đồ án liên ngành\reports\generated\physicalai-detection\RUN-full' --authorization AUTHORIZED_STAGE_D2
node scripts/physicalai_detection.mjs validate --bundle 'D:\Đồ án liên ngành\reports\generated\physicalai-detection\RUN-full' --temp 'D:\Đồ án liên ngành\reports\generated\physicalai-detection' --authorization AUTHORIZED_STAGE_D2
```

FULL luôn3000 camera-frames, một inference pass, không GT vào model worker. COMPLETE manifest cuối cùng liên kết coverage và các atomic10-frame shards. Seal byte hashes toàn bundle và actual implementation/config/model/environment ngoài bundle trước cho phép evaluator đọc GT. Không thêm audit/log files bên trong bundle: unexpected files bị chặn. Logs/resource monitor để ở sibling evidence directory. Quét CPU/RSS(process tree nếu đo được)/disk/free/output bytes mỗi10s và mỗi camera; hard output2,5GB, dataset12GB, producer wall3600s, Node timeout3630s. Ngưỡng là giới hạn, không performance estimate. Decoder90s/probe30s giữ nguyên; failure không thành empty. Không GPU/install.

Sau khi sealed prediction bundle được chấp nhận, scoring riêng cần authorization tương ứng:

```powershell
node scripts/physicalai_detection.mjs evaluate --bundle 'D:\Đồ án liên ngành\reports\generated\physicalai-detection\RUN-full' --gt 'D:\Đồ án liên ngành\reports\generated\physicalai-integration\p2-01-stage-cr-20261203\gt-revalidation-a\gt.jsonl' --availability 'D:\Đồ án liên ngành\reports\generated\physicalai-integration\p2-01-stage-cr-20261203\gt-revalidation-a\annotation-availability.jsonl' --output 'D:\Đồ án liên ngành\reports\generated\physicalai-detection\RUN-eval-a' --temp 'D:\Đồ án liên ngành\reports\generated\physicalai-detection' --authorization AUTHORIZED_STAGE_D2
```

Chạy lại cùng command với output `RUN-eval-b`, không inference lại. Một evaluator invocation xuất cả primary và secondary từ cùng bundle; không policy override. So semantic digests, counts, per-camera/pooled/macro và AP curves; physical runtime paths không tham gia. Chuỗi GT/availability SHA cố định phải khớp normalized source hiện có; không normalize lại hay đổi raw.

Checkpoint là atomic shard hoàn thành; coverage/FAILED ghi lại trạng thái khi exception xử lý được. Hard kill có thể chỉ còn partial files nhưng không COMPLETE manifest. Không có auto-resume: giữ nguyên failed directory để kiểm toán, khởi động run mới sau review/corrected implementation hash, không append/overwrite hoặc tái dùng partial thành full. Complete manifest chỉ xuất sau đủ coverage; scalar completion marker chỉ xuất sau contract validation. Không publish scores từ failed/partial/SMOKE.

Sau execution được phép sau này, ghi actual wall/CPU/memory coverage của process monitor, resource upper bound, prediction inventory, actual/scientific limitations, transform/matching digests và hai replay seals. Nếu cần full row-level audit, tái tạo từ saved source/GT/predictions theo versioned transform/matching algorithm; digest phải khớp. Không gọi deterministic evaluator replay là full model reproducibility. Xóa authorization environment ở cuối process/session; không chuyển sang Stage E tự động.
