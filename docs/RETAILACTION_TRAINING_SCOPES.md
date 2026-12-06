# Tập huấn luyện và development RA-03

Tài liệu và fixture là `synthetic`. Manifest và kết quả kiểm tra đầu vào RetailAction là `real`.

## Tách dữ liệu

Dùng chỉ mục mẫu RA-01 đã pin SHA-256 và selection RA-02 đã pin để giữ đúng cohort S0. Bộ tạo đọc metadata chỉ mục, không mở archive, decode video hay đọc dữ liệu pose. Chỉ dòng `split=train` được đưa vào chọn mẫu hoặc tính support. Split test giữ nguyên giới hạn của RA-03; validation giữ phân bố tự nhiên. Mỗi khóa mẫu được định danh bởi dataset, revision, split và sample ID.

Xếp 17.222 sample ID train theo SHA-256 của UTF-8 `revision/train/sample_id`. Development là 3.444 ID có hash thấp nhất, tức phần nguyên của 20%. `DEV_MODEL_SELECTION1024` là 1.024 ID đầu của development theo đúng thứ tự hash. Cả hai lựa chọn không dùng nhãn. Phần fitting là 13.778 clip còn lại. Exact hash của video được so giữa hai phần, lỗi nếu gặp giao nhau. Phép kiểm này không giả định có thông tin nhóm người, thời gian vật lý hoặc liên kết phiên.

S0 giữ nguyên 256 ID đã dùng ở RA-02. Có 49 ID của S0 thuộc development RA-03, vì vậy S0 được dùng làm tham chiếu lịch sử và không được so như comparator không lệch ở development. S4 là toàn bộ fitting pool sau khi tách development. `OFFICIAL_TRAIN` là kiểm kê 17.222 clip từ publisher, không phải scope huấn luyện của S4.

## Chọn candidate fitting

Các scope S1–S4 lồng nhau. Giữ mọi clip fitting có Put hoặc Touch, với clip nhiều nhãn chỉ đi vào danh sách một lần. Sau đó bù từng nhóm đến tối đa 64 clip khả dụng theo thứ tự no-action, multi-event, variable-length, timestamp null/thiếu và mismatch. Một clip được chọn có thể phủ nhiều nhóm. Cuối cùng điền theo thứ tự hash UTF-8 `1702/revision/train/sample_id`. Dùng cùng thứ tự ưu tiên và lấy prefix 1.024, 2.048 và 4.096 cho S1–S3. Tất cả scope xuất lại ID theo thứ tự từ điển để thuận tiện đối chiếu.

Đây là lấy mẫu theo clip, không lặp, trọng số lấy mẫu mỗi clip 1 và không gán trọng số sự kiện trong manifest. Tỷ lệ xuất hiện lớp ở fitting scope có chủ ý khác full train. Candidate A dùng manifest này để cô lập quy mô fitting trong phạm vi kiến trúc và cấu hình công bố; không diễn giải support đã tuyển chọn thành phân bố tự nhiên.

`CONTROL_FIT256` là tập con 256 clip của S1 để đối chiếu với S1 ở cùng kiến trúc, loss, threshold và seed. Tách các tầng rời nhau theo ưu tiên có Touch, Put không Touch, không hành động, chỉ Take. Theo thứ tự hash fitting, lấy tối đa 64 mỗi tầng, sau đó điền từ các ID S1 còn lại đến đủ 256. Tập thực tế có 48/64/64/80 clip theo bốn tầng, gồm 147 Take, 100 Put và 50 Touch event. Development giao 0 ID. Các cohort vẫn khác phân bố fitting, cần ghi điều này khi diễn giải tác động quy mô. Phần bổ sung `CONTROL_MANIFEST.json` pin hash của control và manifest cha, không thay byte của manifest và cohort đã đóng băng.

## Kết quả đối chiếu train

| Scope | Clip | Clip Take/Put/Touch | Event Take/Put/Touch | No-action | ≥2 event | Khác 32 frame | Thiếu/null timestamp | Mismatch |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Official train | 17.222 | 15.248/349/64 | 16.320/413/67 | 1.745 | 1.163 | 3.924 | 2.031 | 29 |
| Development | 3.444 | 3.057/65/16 | 3.273/81/17 | 340 | 242 | 808 | 409 | 10 |
| Development model selection | 1.024 | 904/19/6 | 968/26/6 | 108 | 76 | 244 | 120 | 5 |
| S0 | 256 | 116/100/64 | 125/120/67 | 64 | 86 | 71 | 16 | 2 |
| S1 | 1.024 | 765/284/48 | 838/332/50 | 77 | 207 | 222 | 75 | 19 |
| S2 | 2.048 | 1.669/284/48 | 1.808/332/50 | 197 | 267 | 460 | 196 | 19 |
| S3 | 4.096 | 3.510/284/48 | 3.760/332/50 | 404 | 369 | 935 | 452 | 19 |
| S4/Fitting | 13.778 | 12.191/284/48 | 13.047/332/50 | 1.405 | 921 | 3.116 | 1.622 | 19 |

Cột clip theo lớp là multi-label. Các cột chất lượng đếm clip có ít nhất một rank thỏa điều kiện, khác 32 frame áp dụng độ dài frame mã hóa. Chi tiết per-view, phân bố độ dài và lặp byte hash có trong từng manifest. Tất cả scope có 0 exposure lặp ID, video byte hash và cặp video byte hash. Chỉ mục pin không ghi pose availability trên từng clip, nên trạng thái pose giữ `NOT_RECORDED_IN_PINNED_SAMPLE_INDEX`. Thiếu timestamp nguồn không có nghĩa video không decode được.

## Tái lập

Chạy từ canonical root và dùng một output mới.

```powershell
$prior = 'reports/generated'
$destination = "$prior/ra-03-retailaction/training-manifests-repro-$([guid]::NewGuid().ToString('N'))"
& ./.tools/python-embed/python.exe -B scripts/build_retailaction_training_manifests.py `
  --index "$prior/ra-01-retailaction/EVIDENCE/sample_index.jsonl" `
  --baseline-selection "$prior/ra-02-retailaction/cpu-baseline-v1/selection.json" `
  --out $destination
Get-FileHash "$destination/MANIFEST.json"

& ./.tools/python-embed/python.exe -B scripts/build_retailaction_training_manifests.py `
  --index "$prior/ra-01-retailaction/EVIDENCE/sample_index.jsonl" `
  --out $destination --add-fitting-control
Get-FileHash "$destination/CONTROL_MANIFEST.json"
```

`MANIFEST.json` ghi thuật toán, version và hash của mọi tệp thành phần. Mỗi tệp cohort có `sample_ids`, hỗ trợ và provenance. `MEMBERS.jsonl` ghép ID với đường dẫn và SHA-256 metadata/video theo bằng chứng index RA-01. SHA-256 của bản chạy chứng cứ là `f86b170e896066a7d7fd083afdac3c20ea80ebc1ad6b3e3fe71fca39bcb8b557`. [Manifest](../reports/generated/ra-03-retailaction/TRAINING_DATA_MANIFESTS/MANIFEST.json)
