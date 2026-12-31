# Perceive Site03 · scenario 007 · kiểm tra bằng chứng công khai

**Quyết định ngày 31/12/2026 (ICT) · BLOCKED_FOR_OPERATIONAL_EXPERIMENT.** Có thể dùng metadata để kiểm tra cách gắn một phiên với hệ tọa độ. Chưa đủ căn cứ chọn vị trí đặt kệ, mở việc kiểm tra tại một vùng cụ thể hay so sánh thời gian dừng. Không chọn bộ dữ liệu thay thế trong vòng này.

## Phạm vi và xuất xứ

Chỉ xét `007_site03_sparse_tracks` thuộc `site03_scene03` trên base `49b73c7eb9edbc2f922743d20e460c6b999570d9`. Dữ liệu gốc được nhà phát hành mô tả là **real**, đã xử lý riêng tư. Lần kiểm tra này chỉ dùng metadata. Không mở media, tọa độ người, tệp nhãn, nội dung hiệu chuẩn, nguồn vận hành hay thư mục bàn giao.

DS-05 trong `research_library/DATASET_INVENTORY.csv` và `LICENSE_REGISTER.csv` ghi lại lỗi 404 ở GitHub. Giữ nguyên lịch sử đó. [Thẻ bộ dữ liệu PRCV Labs](https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking/blob/6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5/README.md) và [manifest công khai của phiên](https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking/blob/6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5/testcases/007_site03_sparse_tracks/manifest.json) tại revision đầy đủ ghi trong `docs/RESEARCH_AND_OPEN_SOURCE.md` đều truy cập được. SHA-256 của manifest Git khớp DS-05. Sáu mã LFS SHA-256 của nhà phát hành khớp sáu khai báo trong Git. Đây là đối chiếu danh mục từ xa. Chưa băm lại video.

| Hạng mục | Bằng chứng và giới hạn |
| --- | --- |
| Quyền sử dụng | PRCV Labs / Perceive, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Ghi nguồn, giấy phép và thay đổi khi chia sẻ hợp lệ. Giới hạn ở nghiên cứu, giáo dục phi thương mại. Không tìm danh tính hay địa điểm. Apache-2.0 thuộc mã nguồn. Muốn dùng cho hoạt động thương mại cần quyền riêng. |
| Cửa hàng, phiên | Site03 là mã ẩn danh, loại hình bán lẻ theo thẻ. Không ánh xạ sang cửa hàng nghiệp vụ. Giữ đúng thứ tự 6 cặp stereo, mỗi cặp có một tệp video và tham chiếu hiệu chuẩn. |
| Hiệu chuẩn, tỉ lệ | Danh mục có 6 tệp binocular và một scene. Profile cục bộ ánh xạ chính xác scene sang `site03_scene03_v1`. Cả 6 revision hiệu chuẩn trong schema chuẩn hóa còn unknown. Lưới 90 × 130 ô, bước 0,1 m trên z=0 theo publisher. Chưa có điểm khống chế khảo sát hay sai số vật lý độc lập. |
| Đồng bộ | Manifest nguồn khai báo cùng epoch ẩn danh 1970 và 15 fps. Manifest dự án kỳ vọng 500 chỉ số khung hình. Sáu luồng thiếu bộ metadata đầy đủ để xác nhận thời lượng. Không có phép đo lệch, trôi đồng hồ, múi giờ nghiệp vụ hay chứng cứ đồng bộ vật lý trong phạm vi này. |
| Vùng và mặt bằng | Không có CAD Site03 trong manifest. Biên lưới và ứng viên tái dựng không chứng minh vùng kệ, cửa ra vào hay vùng được phép. Cấm ghép CAD từ site khác. |
| Nhãn và chất lượng | Danh mục có `ground-truth.json`. Ghi chú manifest mô tả hai quỹ đạo sàn ẩn danh, thiếu box từng camera. Không thấy `annotation-data.json` của phiên trong danh mục. Chưa đánh giá độ phủ, khoảng thiếu, người duyệt, mức đồng thuận hay tính độc lập của split. Nhà phát hành ghi nhận làm mờ có thể giảm recall. |
| Quyết định | Chưa có bằng chứng nhãn vào/ra, dwell, tương tác kệ, hành vi mua hoặc vai trò customer/staff cho phiên này. Giữ vai trò unknown. Không suy diễn các nhãn từ chuyển động, không tạo ground truth hoặc nâng bằng chứng kinh doanh. |

## Ánh xạ hợp đồng

- Manifest 0.1.0 dùng adapter hiện hành sang `dataset-manifest-1.0.0`. Giữ revision đầy đủ ở lineage, khóa site, session, scene, thứ tự camera và timebase theo frame. Chỉ dùng calibration và spatial localization ở mức quy ước số khi có profile tương thích.
- `zone-config-1.0.0` cần vùng được phép cùng scope. `retail-event-1.0.0` cần bằng chứng đúng loại sự kiện. Không sinh zone, event, alert hay work item từ bounding extent hoặc từ tệp nhãn chưa kiểm tra.
- Cần quyền sử dụng phù hợp, kiểm chứng hiệu chuẩn và đồng hồ vật lý, mốc đo độc lập, polygon vùng có phê duyệt, nhãn đủ độ phủ và tập kiểm tra tách biệt trước khi xét thí nghiệm vận hành. Handoff, ground truth và business impact vẫn bị chặn theo điều kiện dự án.

## Tái lập ở phạm vi metadata

Dùng Python 3 với assertion bật, mạng HTTPS và Git có base đã ghim. Chạy đoạn sau từ thư mục gốc. Các yêu cầu chỉ tải danh mục revision, thẻ và manifest phiên. Biên nhận `reports/continuous/runs/09-PERCEIVE-SITE03-AUDIT.json` lưu digest cùng danh sách đối chiếu.

```python
import hashlib, json, subprocess, urllib.request

def digest(data):
    return hashlib.sha256(data).hexdigest()

def read(url):
    with urllib.request.urlopen(url, timeout=30) as response:
        return response.read(1_048_576)

def check(receipt):
    rev = receipt["upstream"]["revision"]
    base = receipt["base"]
    sources = receipt["sources"]
    data = [subprocess.check_output(["git", "show", base + ":" + s["path"]]) for s in sources]
    assert all(len(b) == s["bytes"] and digest(b) == s["sha256"] for s, b in zip(sources, data))
    local = json.loads(data[0])
    assert rev.startswith(local["dataset_revision"]) and local["session_id"] == "007_site03_sparse_tracks"
    root = "https://huggingface.co/"
    dataset = "datasets/prcvlabs/multiview-retail-tracking"
    index = json.loads(read(root + "api/" + dataset + "/revision/" + rev + "?blobs=true"))
    assert index["sha"] == rev and index["cardData"]["license"] == local["license"].lower()
    assert receipt["upstream"]["license"] == local["license"] == "CC-BY-NC-4.0"
    assert index["id"] == receipt["upstream"]["id"] == "prcvlabs/multiview-retail-tracking"
    raw = root + dataset + "/raw/" + rev + "/"
    assert digest(read(raw + "README.md")) == receipt["upstream"]["cardSha256"]
    manifest = read(raw + "testcases/007_site03_sparse_tracks/manifest.json")
    assert digest(manifest) == receipt["upstream"]["scenarioManifestSha256"]
    scene = json.loads(manifest)
    assert scene["scene-key"] == local["scene_id"] == "site03_scene03"
    ids = [cam["id"] for cam in local["cameras"]]
    assert len(ids) == len(set(ids)) == 6 and ids == [v["camera"] for v in scene["videos"]]
    assert all(v["fps"] == 15 and v["timestamp"] == scene["epoch"] for v in scene["videos"])
    files = {f["rfilename"]: f for f in index["siblings"]}
    required = {local[k] for k in ("scene_calibration_file", "annotation_file", "manifest_file")}
    required.update(cam["calibration"] for cam in local["cameras"])
    assert set(receipt["upstream"]["refs"]) == required
    assert all(files[k]["blobId"] == v for k, v in receipt["upstream"]["refs"].items())
    videos = receipt["upstream"]["videos"]
    assert len(videos) == len(ids)
    for cam, recorded in zip(local["cameras"], videos):
        file = files[cam["video"]]
        assert recorded["id"] == cam["id"] and file["size"] == recorded["bytes"]
        assert recorded["lfsSha256"] == cam["sha256"] == file["lfs"]["sha256"]

if not __debug__:
    raise RuntimeError("Run with Python assertions enabled")
with open("reports/continuous/runs/09-PERCEIVE-SITE03-AUDIT.json", encoding="utf-8") as f:
    check(json.load(f))
print("Site03/007 publisher metadata matched. Physical evidence remains unverified.")
```

`node scripts/validate_manifest_schema.mjs --scope semantic --json datasets/manifests/perceive-site03-scenario007.json` trả 0. Structural PASS, semantic WARNING với 6 `CALIBRATION_REVISION_UNKNOWN` và 6 `METADATA_CONSISTENCY_NOT_EVALUATED`. Physical và dataset readiness chưa đánh giá. `node --test tests/dataset_validation_semantic.test.mjs` đạt 25/25. Kiểm tra manifest tiêu chuẩn của repository trả 0 với 18 cảnh báo chung. Không chạy physical profile, không sửa nguồn.

**Rollback** · Đóng PR audit hoặc hoàn tác riêng commit tài liệu qua review. Không có thay đổi runtime, dữ liệu hoặc quyền phát hành.
