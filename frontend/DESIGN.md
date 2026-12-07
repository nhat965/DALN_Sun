---
name: "SmartStore Visual Intelligence"
description: "Shadcn Admin và trực quan hóa theo nguồn cho bán lẻ"
colors:
  bg: "#f7f9fc"
  surface: "#fff"
  ink: "#172033"
  secondary: "#46546a"
  muted: "#59677d"
  accent: "#2563eb"
  accent-hover: "#1d4ed8"
  tint: "#eff6ff"
  rule: "#e2e8f0"
  canvas: "#eef3f9"
  warn: "#92400e"
  warn-bg: "#fff5e4"
  success: "#047857"
  success-bg: "#ecfdf5"
  danger: "#b91c1c"
  danger-bg: "#fef2f2"
  traffic: "#2563eb"
  behavior: "#8b5cf6"
  sales: "#059669"
  inventory: "#d97706"
  operations: "#ea580c"
  camera: "#0891b2"
  baseline: "#64748b"
  sidebar-active: "#eef2ff"
  sidebar-active-text: "#3730a3"
  sidebar-text: "#334155"
  scene-map: "#eaf1f1"
  scene-control: "#155f64"
  scene-camera-tag: "#163f48"
  critical: "#dc2626"
  density-1: "#e0f2fe"
  density-2: "#7dd3fc"
  density-3: "#38bdf8"
  density-4: "#6366f1"
  density-5: "#a855f7"
  density-6: "#f97316"
typography:
  title:
    fontFamily: "Be Vietnam Pro, sans-serif"
    fontSize: "27px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-.035em"
  body:
    fontFamily: "Be Vietnam Pro, sans-serif"
    fontSize: "14px"
    lineHeight: 1.6
  navigation:
    fontFamily: "Be Vietnam Pro, sans-serif"
    fontSize: "13px"
  button:
    fontFamily: "Be Vietnam Pro, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  status:
    fontFamily: "Be Vietnam Pro, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
  section: "12px"
  sidebar-active: "7px"
  status: "4px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  workspace: "28px"
  2xl: "32px"
  3xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
    padding: "8px 13px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "8px 13px"
  button-ghost:
    textColor: "{colors.accent}"
    padding: "5px 0"
  sidebar-item:
    backgroundColor: "{colors.sidebar-active}"
    textColor: "{colors.sidebar-active-text}"
    rounded: "{rounded.sidebar-active}"
    padding: "0 10px"
    height: "39px"
  status-warning:
    backgroundColor: "{colors.warn-bg}"
    textColor: "{colors.warn}"
    rounded: "{rounded.status}"
    padding: "3px 7px"
  source-control:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.accent}"
    rounded: "{rounded.sm}"
    padding: "7px 10px"
  section:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.section}"
---

# Design System · SmartStore Visual Intelligence

## Overview

**Creative North Star: "Điều hành bán lẻ theo nguồn dữ liệu"**

SmartStore dùng khung Shadcn Admin với sidebar trắng, chữ slate và điểm nhấn xanh lam. Thanh đầu trang giữ nguồn và nút tìm màn trong tầm nhìn. Tổng quan dẫn từ chỉ số đến không gian cửa hàng, việc ưu tiên và bằng chứng.

Biểu đồ và Digital Twin mang màu theo nghiệp vụ. Chuyển động giúp theo dõi playhead, trạng thái và lựa chọn qua các màn cùng nguồn. Phiên nghiên cứu và pilot giữ phạm vi riêng.

**Key Characteristics:**

- Sidebar thu gọn thành icon trên desktop và mở qua Sheet trên mobile.
- Các loại dữ liệu có màu riêng đi kèm nhãn và đơn vị.
- Nguồn, thời gian và phân loại hiển thị gần bằng chứng.

## Colors

`shell.css` được nạp sau `app.css` và áp dụng palette xanh lam, slate và trắng. Sidebar dùng indigo nhạt để đánh dấu mục đang chọn. Bảng màu dữ liệu từ `visual/palette.ts` giữ lưu lượng xanh lam, hành vi tím, bán hàng xanh lục, tồn kho hổ phách, vận hành cam, camera cyan, lỗi đỏ và đối chứng slate. Heatmap dùng thang chung từ xanh nhạt đến cam. Teal cục bộ thuộc nền, điều khiển và nhãn camera của scene trong `scene.css`.

## Typography

Be Vietnam Pro lưu cục bộ gồm Latin và tiếng Việt ở 400, 500, 600 và 700. Tiêu đề workspace 27 px ở chiều rộng chuẩn, thân bài 14 px, mục sidebar 13 px, nút 12 px. Dùng số tabular cho đồng hồ và so sánh.

Nhãn trục, chú giải và trạng thái gọn có quy mô riêng để đọc dữ liệu. Giữ tên, đơn vị và bảng số liệu để người dùng đọc được kết quả khi nhãn trên canvas cần thu gọn.

## Layout

Sidebar điều chỉnh từ Shadcn Admin. Desktop rộng 16 rem, thu gọn còn 3 rem. Sheet mobile rộng 18 rem. Thanh đầu trang desktop cao 72 px và sticky. Workspace có chiều rộng tối đa 1920 px và đệm ngang 28 px ở chiều rộng chuẩn. Tổng quan đặt không gian 3D cạnh ưu tiên ở desktop. Lưới xếp dọc ở ngưỡng 960 px. Twin gom điều khiển chất lượng và phát lại ở mobile.

## Elevation & Depth

Khung dữ liệu dùng nền trắng và viền slate. Hộp thoại và ngăn bằng chứng dùng lớp phủ và bóng. Mô hình dùng vật liệu nhám và bóng tiếp xúc để đọc khoảng cách.

Revision `smartstore-visual-twin-v2` sinh kệ và sản phẩm trưng bày từ kích thước tổng hợp mô phỏng. Mức Cân bằng và Chi tiết thay chi tiết hiển thị trong cùng hình học và hệ tọa độ. SVG 2D tiếp tục dùng được khi WebGL thiếu.

Màu bao bì và bề mặt đồ vật là vật liệu trang trí có nguồn synthetic trong scene.

## Shapes

Góc nút 6 px, khung dữ liệu 12 px, mục sidebar đang chọn 7 px và nhãn trạng thái 4 px. Cụm công cụ scene đặt sát vùng tương tác. Ngăn bằng chứng mở sát cạnh màn hình.

## Components

- Sidebar giữ nhóm điều hướng nghiệp vụ và dùng Motion để đánh dấu mục hiện hành. Trình chọn nguồn tách mô phỏng, nghiên cứu và pilot.
- Playback dùng đồng hồ theo nguồn cho Tổng quan, Twin, Camera và so sánh theo giây. Site03 lấy PTS ghi nhận. Tồn kho dùng ngày mô phỏng riêng. Chuyển nguồn đặt lại phạm vi đồng hồ.
- Motion 15.0.1 dùng `MotionConfig reducedMotion="user"`. Giữ điều khiển phát, dừng, tua, bước và đổi tốc độ cho cả chế độ giảm chuyển động.
- Biểu đồ dùng tên chuỗi, đơn vị và bảng số liệu. Ngăn bằng chứng hiển thị nguồn, phạm vi và dữ kiện trước mã kỹ thuật.

## Do's and Don'ts

- Dùng xanh lam và slate cho shell, tiêu điểm và điều khiển chung.
- Ghi nhãn synthetic, real hoặc reconstructed tại nơi đọc bằng chứng.
- Giữ cùng phạm vi, mốc và thang khi hai phương án được so sánh.
- Tránh dùng màu để thay cho nhãn trạng thái.
- Tránh đưa vật liệu, mặt bằng và KPI mô phỏng vào cảnh nghiên cứu hoặc pilot.
- Tránh hoạt ảnh trang trí làm chậm truy cập dữ liệu.
