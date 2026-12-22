"""V04 · Minh họa lỗi chuyển mã và mâu thuẫn giữa hai phép đối chiếu."""
import argparse
from pathlib import Path

from scripts.visualize_overnight_results import (
    GREY, NAVY, TEAL, RED, GOLD, KEY, np, poster, require, save, read, sha
)

PINS = {
    "T37/pairs.json": "06de85ccd393d3a490872355dffdd4479c2d82e81666ecd7bda3895d0ef367df",
    "D13-audit.json": "940f581879df57fefe8630b407186095f39c5d472d47922ae3eaf6bae2267903",
    "D14/audit.json": "bbeae4f87a544384f9886beed7ec139c114fb1e2839bfb7bab4f3c0a52d3cc76",
    "D15-audit.json": "d8988f925224f79f1a64ad2039a5e0d378399a7c583f479271cd08a432534a4c",
    "D16-audit.json": "ef86f563f0d08d959cfa27f079e5f3a8e472e9d3ffa2696fb044b720fb71c4b1",
}


def flow(data, out):
    fig = poster("G04 DUEL    /    RETAIL 1    •    T37    /    SÁU GÓC CAMERA",
                 "Chuyển động giúp nối hộp ở bước sáu khung",
                 "Cùng cặp khung cách nhau 0,4 giây danh định. Cột ngắn hơn cho biết ít lỗi hơn.")
    cams = sorted(data, key=int)
    y = np.arange(len(cams))
    for pos, field, title in ((.09, "miss", "Bỏ nối khi có đủ hai phiếu"), (.56, "bad", "Nối hai tham chiếu khác nhau")):
        ax = fig.add_axes([pos, .215, .37, .48])
        ax.set_title(title, loc="left", fontsize=13)
        for mode, offset, color, label in (("raw", -.18, "#98adbf", "IoU hộp gốc"),
                                           ("flow", .18, TEAL, "Hộp dịch theo KLT")):
            entries = [data[c]["6"][mode] for c in cams]
            require(all(r["good"]+r["miss"] == r["eligible"] for r in entries), "Thiếu cặp")
            bars = ax.barh(y+offset, [r[field] for r in entries], .31, color=color, label=label)
            ax.bar_label(bars, padding=4, color=NAVY, fontsize=10)
        ax.set_xlim(0, ax.get_xlim()[1]*1.08)
        ax.set_yticks(y, ["C"+c for c in cams])
        ax.invert_yaxis()
        ax.xaxis.grid(alpha=.18)
        ax.set_axisbelow(True)
    ax.legend(ncols=2, frameon=False, loc="upper right", bbox_to_anchor=(1.04, 1.30))
    fig.text(.06,.109,"Toàn đoạn     Bỏ nối  179 → 130        Nối sai  19 → 17        Cặp chưa rõ tăng 45",
             fontsize=12, color=NAVY, weight="bold")
    save(fig, out, "goc-camera.png",
         "Nguồn real, phiếu từ hộp reconstructed. KLT dùng hộp cũ khi thiếu điểm. Không suy ra khả năng giữ Global ID.")


def position(counts, events, outcomes, out):
    fig = poster("G04 DUEL    /    RETAIL 1    •    D13, D15, D16",
                 "Vì sao một lần đổi ID cần nhiều cách kiểm tra",
                 "Bên trái là số lần đổi của Duel. Bên phải là một khung của T33 khi thử nhiễu vị trí.")
    left = fig.add_axes([.06, .24, .36, .44])
    left.set_title("553 lần đổi giữa hai khung liền", loc="left", fontsize=12)
    for i,(k, text, color) in enumerate((("unmatchedOnly", "Mã cạnh tranh chưa khớp", TEAL),
                                        ("otherMatch", "Mã cạnh tranh khớp người khác", RED),
                                        ("noRival", "Không có mã cạnh tranh", "#98adbf"))):
        left.text(0, i-.21, text, fontsize=10)
        left.barh(i+.1, counts[k], height=.35, color=color)
        left.text(counts[k]+9, i+.1, str(counts[k]), va="center", weight="bold")
    left.set_xlim(0, 490)
    left.set_ylim(2.6, -.57)
    left.axis("off")
    right = fig.add_axes([.56, .24, .384, .44])
    right.set_title("Khung 1702  ·  Khoảng cách đến người khác", loc="left", fontsize=12)
    require(len(events)==5 and {e["t"] for e in events}=={1702}, "Khác sự kiện")
    values = [events[0]["clean"]["alternative"]]+[e["noisy"]["alternative"] for e in events]
    labels = ["Gốc"]+[("Góc " if e["case"][0]=="camera" else "Điểm ")+str(e["case"][2]) for e in events]
    right.axvline(.5, color=RED, ls="--")
    for j,x in enumerate(values):
        right.plot([.46, x], [j,j], lw=2, color="#c7d5de")
        right.scatter(x, j, color=TEAL if not j else GOLD, s=67, zorder=4)
        right.text(x+.004,j,("%.3f"%x).replace(".",","), va="center", fontsize=9)
    right.set_xlim(.46,.59)
    right.set_xticks([.46,.5,.54,.58], ["0,46", "0,50 m", "0,54", "0,58"])
    right.set_yticks(range(len(labels)), labels)
    right.invert_yaxis()
    require(sum(x["focus"]["reciprocal/C6"].get("conflict>agree",0) for x in outcomes)==5,
            "Thiếu đối chiếu hai chiều")
    fig.text(.055,.117,"330/412 lần quay về mã cũ trong 1 giây.", fontsize=11, weight="bold")
    fig.text(.53,.117,"C6 trở lại đúng phiếu hộp ở cả 5 ca.", fontsize=11, weight="bold")
    save(fig, out, "khop-san.png",
         "Đường đỏ chỉ ngưỡng ghép 0,5 m. Nhiễu synthetic 100 mm theo góc hoặc điểm, số sau nhãn là hạt giống. Tham chiếu reconstructed.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    require(all(sha(args.root/name)==pin for name,pin in PINS.items()), "Sai dấu nguồn")
    pairs, changes, alarms, combined, verify = [read(args.root/name)["results"][KEY] for name in PINS]
    counts = changes["duel"]["all"]
    require(counts["total"]==alarms["duel"]["switches"]==553 and counts["unmatchedOnly"]==412
            and counts["unpairedReturn"]==330, "Sai tổng lần đổi")
    for field, diff in (("miss",-49),("bad",-2),("unknown",45)):
        require(sum(row["6"]["flow"][field]-row["6"]["raw"][field]
                    for row in pairs.values())==diff, "Sai chênh lệch")
    args.out.mkdir(exist_ok=False)
    flow(pairs, args.out)
    position(counts, combined["events"], verify, args.out)
    for path in sorted(args.out.glob("*.png")):
        print(path.name, sha(path))


if __name__ == "__main__":
    main()
