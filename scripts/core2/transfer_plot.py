"""Hình tổng hợp không có ảnh, tọa độ hoặc mã người. Chỉ đọc các bảng đã kiểm băm."""
import argparse
import csv
from functools import lru_cache
import json
from pathlib import Path

from . import runtime, transfer_check as qa

NAVY = "#10283C"
MUTED = "#445C6B"
TEAL = "#006E67"
BLUE = "#30558A"
PURPLE = "#72529A"
ORANGE = "#AE4529"
GRID = "#D7E1E6"
WHITE = "#FFFFFF"
ARMS = (("duel", "G04 Duel", NAVY), ("K01R", "K01R", BLUE), ("K14R", "K14R", TEAL), ("K19", "K19", PURPLE))


def lookup(source):
    proof = json.loads((source / "EXTERNAL_EVIDENCE.json").read_bytes())
    qa.check(proof["release"] is False, "Hình chỉ dành cho nghiên cứu")
    rows = {}
    for name in ("EXTERNAL_RESULTS", "CAVIAR_GROUPS", "MULTIVIEW", "WILD_GAPS", "VIDEO_EDGES"):
        path = source / (name + ".csv")
        info = proof["tables"][name]
        qa.check(runtime.pin(path) == info["sha256"], "Bảng đã thay đổi")
        with path.open(encoding="utf8", newline="") as f:
            rows[name] = list(csv.DictReader(f))
        qa.check(len(rows[name]) == info["rows"], "Thiếu dòng")

    def one(name, **criteria):
        data, = [r for r in rows[name] if all(r[k] == v for k, v in criteria.items())]
        return data
    return one


def percent(s):
    return f"{float(s)*100:.2f}%".replace(".", ",")


def number(s):
    return f"{int(s):,}".replace(",", ".")


def render(source, out, font="segoeui.ttf", bold="segoeuib.ttf"):
    runtime.bootstrap()
    from PIL import Image, ImageDraw, ImageFont
    one = lookup(source)
    qa.check(out.resolve().is_relative_to((runtime.ROOT / ".cache").resolve()) and out.suffix == ".png",
             "Chỉ lưu hình PNG vào bộ nhớ tạm")
    scale = 2
    image = Image.new("RGB", (scale*1540, scale*1120), WHITE)
    pen = ImageDraw.Draw(image)

    @lru_cache(maxsize=None)
    def face(size, strong):
        return ImageFont.truetype(bold if strong else font, int(size*scale))

    def label(x, y, value, size=21, color=NAVY, strong=False, align="lm"):
        pen.text((scale*x, scale*y), str(value), fill=color, anchor=align, font=face(size, strong))

    def rect(x, y, width, height, color):
        pen.rectangle((scale*x, scale*y, scale*(x+width), scale*(y+height)), fill=color)

    rect(0, 0, 1540, 10, TEAL)
    label(52, 51, "SMARTSTORE    /    CORE 2.0     •     KIỂM CHỨNG NGOÀI RETAIL", 18, TEAL, True)
    label(52, 106, "Khả năng giữ ID thay đổi theo bộ dữ liệu", 43, NAVY, True)
    label(52, 161, "Cùng hộp đầu vào trong từng phép so sánh. K01R chạy trực tuyến. K14R và K19 dùng cả dữ liệu về sau.", 22, MUTED)
    for j, (name, title, subtitle) in enumerate((("CITIC-Y9", "CITIC-MTMC", "Spatial IDF1   ·   2 camera"),
                                                ("full", "WILDTRACK", "Spatial IDF1   ·   7 camera"),
                                                ("box", "CAVIAR", "IDF1 hộp   ·   11 video đơn"))):
        x = 52 + j*488
        rect(x, 206, 450, 2, GRID)
        label(x, 243, title, 25, NAVY, True)
        label(x, 280, subtitle, 19, MUTED)
        for i, (arm, caption, color) in enumerate(ARMS):
            v = (one("CAVIAR_GROUPS", group="toàn bộ", arm=arm)["IDF1"] if name == "box" else
                 one("EXTERNAL_RESULTS", session=name, arm=arm)["spatialIDF1"])
            y = 332 + 50*i
            label(x, y, caption, 20, color, True)
            rect(x+112, y-7, 230, 14, "#EDF2F5")
            rect(x+112, y-7, 230*float(v), 14, color)
            label(x+437, y, percent(v), 21, color, True, "rm")
    rect(52, 525, 1426, 2, GRID)
    label(52, 574, "WILDTRACK   /   IDF1 hộp giảm ở cả bảy góc", 26, NAVY, True)
    label(52, 614, "Từng góc dùng cùng phép ghép hộp, thang 0–60%", 19, MUTED)
    for i, text in enumerate(("Góc", "Duel", "K14R", "Chênh lệch")):
        label((54, 417, 531, 702)[i], 665, text, 18, MUTED, True, "rm" if i else "lm")
    for k in range(1, 8):
        y = 671 + 40*k
        a, b = [float(one("MULTIVIEW", camera=str(k), arm=arm)["IDF1"]) for arm in ("duel", "K14R")]
        label(56, y, "C"+str(k), 20, NAVY, True)
        rect(109, y-9, 200*a/.6, 7, NAVY)
        rect(109, y+2, 200*b/.6, 7, TEAL)
        label(417, y, percent(a), 20, NAVY, False, "rm")
        label(531, y, percent(b), 20, TEAL, True, "rm")
        label(702, y, f"{(b-a)*100:+.2f} đpt".replace(".", ","), 20, ORANGE, True, "rm")
    rect(753, 561, 2, 406, GRID)
    label(804, 574, "Đổi ID sau gián đoạn trên WILDTRACK", 26, NAVY, True)
    label(804, 614, "Duel → K14R   ·   BOX-T, hai đầu cùng người và cùng góc", 19, MUTED)
    for j, (axis, value, name) in enumerate((("total", "all", "Tất cả khoảng trống"),
                                             ("bridge", "1", "Một góc khác khớp xuyên suốt"),
                                             ("bridge", "0", "Không có góc khớp xuyên suốt"))):
        r = one("WILD_GAPS", contrast="duel__K14R", rule="full", kind="gap", axis=axis, value=value)
        y = 675 + 62*j
        label(804, y, name, 20)
        label(1478, y, number(r["before"])+"   →   "+number(r["after"]), 22, ORANGE, True, "rm")
    edge = one("VIDEO_EDGES", session="all", scope="opposite", arm="K14R")
    rect(804, 845, 674, 125, "#F0F5F7")
    label(826, 872, "4 MP4 chưa có nhãn chuẩn", 21, NAVY, True)
    label(826, 910, f'{edge["total"]} cặp khác quyết định. Xem lại nghiêng về Duel ở {edge["forDuel"]} cặp,', 19)
    label(826, 942, f'K14R ở {edge["forCandidate"]} cặp và chưa rõ ở {edge["unknown"]} cặp. Không tính IDF1.', 19)
    rect(52, 1006, 1426, 2, GRID)
    label(52, 1046, "Các thanh trên cùng dùng thang 0–100%. Đơn vị đpt là điểm phần trăm. Không gộp điểm sàn và điểm hộp.", 19, MUTED)
    label(52, 1078, "Nguồn   X01–03, EXT-D5, EXT-D7 và EXT-D8    •    Đánh giá hồi cứu, chưa đủ điều kiện thay Core 1.0.", 18, MUTED)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("xb") as f:
        image.resize((1540, 1120), Image.Resampling.LANCZOS).save(f, format="PNG")
    print(runtime.pin(out))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--font", default="segoeui.ttf")
    parser.add_argument("--bold", default="segoeuib.ttf")
    render(**vars(parser.parse_args()))
