# Kết quả và bằng chứng cục bộ

Nội dung hướng dẫn là `synthetic`. `generated/` chứa kết quả chạy, logs, manifests/hash seals và snapshot đã ghi nhận trên máy dự án. Thư mục này không được upload GitHub vì có thể chứa dữ liệu lớn, artifact có điều kiện license hoặc trạng thái riêng của máy.

Các mốc RA-01–08 và SS-01 có report folders riêng. Bằng chứng đã seal phải giữ nguyên; cache có tên giống report không được mặc định là rác. Review journal RA-07 là trạng thái mutable, được tách khỏi static seals.

Clone repository không tái tạo được kết quả lịch sử chỉ bằng `npm install`. Cần đúng dữ liệu, artifact, tools và điều kiện truy cập đã mô tả trong [cấu trúc](../docs/REPOSITORY_STRUCTURE.md) và [baseline](../docs/SMARTSTORE_SYSTEM_BASELINE.md). Không tự chạy training/download để lấp chỗ thiếu.
