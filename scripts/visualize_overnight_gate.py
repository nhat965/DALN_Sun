"""V05 · Đối chiếu khả năng bám và độ nhạy của kệ, không đọc dữ liệu định danh."""
import argparse
from pathlib import Path

from scripts.visualize_overnight_results import (
    GREY, NAVY, TEAL, RED, GOLD, KEY, np, poster, require, save, read, sha
)

PINS = {
    "baseline.json": "689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670",
    "T48/metrics.json": "fe1ee5db1ef465b25bb7f4d5e952628e4816354ce1100019ad5e72d37dc47f94",
    "D03-T46-audit.json": "9f72343f226671046372ad689a95bf298e312da8cec9c94c4f025ab4ad304ae9",
    "M23b-audit.json": "17ea61ca9f0120cbff6202be22eaf8f5d65aba4adf6db1a87b4f217d2de3645f",
    "M24-audit.json": "d06cceb4caff07609370101449129ed9fe27bc55f66a106f6d9ef78ab7114f44",
    "D17-audit.json": "b445f1ce571654992bd34055bf6c9f90dd2d81003ced9b9aba40373c99caea54",
}


def tracking(first, latest, phases, out):
    duel = first["results"][KEY]["duel"]
    group = latest["results"][KEY]
    follow = phases["results"][KEY]["arms"]
    names = ("id5_gap","covered")
    ticks = [follow[n]["phases"] for n in names]
    changes = np.array([b["missing"]-a["missing"] for a,b in zip(*ticks,strict=True)])
    require(len(changes)==150 and all(a[0]["missing"]==group[n]["missing"] for a,n in zip(ticks,names)),
            "Khác phép chấm")
    fig = poster("G04 DUEL    /    RETAIL 1    •    4.089 KHUNG    /    T46 VÀ T48",
                 "Đổi ID ít hơn, nhưng vẫn có lúc mất dấu lâu hơn",
                 "Hai cách kiểm tra trên cùng đoạn phát triển. Mốc đối chiếu bên phải là ID5 gap.")
    left = fig.add_axes([.14,.295,.29,.362])
    left.set_title("Số lần đổi ID liền khung",loc="left",fontsize=13,pad=17)
    values = [r["switches"] for r in (duel,group["id5_gap"],group["covered"])]
    bars = left.barh(["Duel","ID5 gap","T48"],values,color=[GREY,"#97afc1",TEAL],height=.58)
    left.bar_label(bars,padding=4,color=NAVY,fontsize=11)
    left.invert_yaxis()
    left.set_xlim(0,max(values)*1.16)
    left.set_xticks([0,200,400,600])
    right = fig.add_axes([.545,.295,.40,.362])
    right.set_title("Chênh lệch số mốc mất dấu",loc="left",fontsize=13,pad=17)
    right.bar(range(len(changes)),changes,color=np.where(changes>0,RED,TEAL),width=1.)
    right.axhline(0,color=NAVY,lw=.8)
    right.set_xlabel("Pha bắt đầu cửa sổ 10 giây")
    right.set_xlim(-1,len(changes))
    for ax in (left,right):
        ax.grid(alpha=.12)
        ax.set_axisbelow(True)
    fig.text(.056,.145,f"Giảm {values[0]-values[-1]} lần đổi so với Duel",weight="bold",fontsize=13,color=TEAL)
    fig.text(.53,.145,f"{int((changes>0).sum())}/{len(changes)} pha tăng mất dấu",weight="bold",fontsize=13,color=RED)
    save(fig,out,"doi-id-va-mat-dau.png",
         "Nguồn real, tham chiếu sàn reconstructed. Các pha chồng thời gian. IDTP của T48 và ID5 gap đều bằng 16.051.")


def density(first, revised, out):
    require(first["site"]==revised["site"]=="Site03" and revised["parent"]==PINS["M23b-audit.json"],
            "Sai nguồn cảnh")
    fig = poster("SHOPMAP    /    SITE03    •    192 ĐIỀU KIỆN    /    M23b VÀ M24",
                 "Kệ khó tái tạo hơn khi mất điểm theo từng vùng",
                 "Giữ ngẫu nhiên 90%, 75% hoặc 50% số điểm theo kỳ vọng. Mỗi mức có 32 lần trích trên cùng cảnh.")
    for i,(field,title) in enumerate((("kept","Kệ khớp trong 160 lượt"),("footprintIoU","IoU hợp vùng kệ so với bản đủ điểm"))):
        ax=fig.add_axes([.09+.47*i,.262,.36,.422])
        ax.set_title(title,fontsize=12,loc="left",pad=14)
        ax.set_ylim(0,182 if i==0 else 1.14)
        for family,color,label,shift in (("points",TEAL,"Mất rải rác",-.18),("blocks",GOLD,"Mất theo vùng",.18)):
            heights=[]
            for p in (90,75,50):
                rows=[r["origin"] for r in revised["cases"] if r["family"]==family and r["percent"]==p]
                require(len(rows)==32 and sum(v["trials"] for v in rows)==160,"Sai mẫu số")
                values = [r[field] for r in rows]
                heights.append(sum(values) if not i else np.mean(values))
            bars = ax.bar(np.arange(3)+shift,heights,.34,label=label,color=color)
            ax.bar_label(bars,labels=[str(v) if not i else f"{v:.2f}".replace(".",",") for v in heights],
                         padding=3,color=NAVY,fontsize=10)
        ax.set_xticks([0,1,2], ["90%","75%","50%"])
        ax.set_xlabel("Tỷ lệ giữ điểm")
        ax.grid(axis="y",alpha=.15)
        ax.set_axisbelow(True)
    ax.legend(ncols=2,loc="upper center",bbox_to_anchor=(-.16,-.22),frameon=False)
    save(fig,out,"mat-mau-ke.png",
         "Bản dựng reconstructed, mô phỏng synthetic. Khớp cùng loại ở IoU ≥ 0,5. Chưa có số đo thực địa hoặc nhãn tồn kho.")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    require(all(sha(args.root/p)==v for p,v in PINS.items()),"Khác dấu nguồn")
    base,result,phases,cloud,medoid,replay = [read(args.root/p) for p in PINS]
    require(len(replay["results"])==97 and not any(n for r in replay["results"] for n in r["changes"].values()),
            "T48 khác T46")
    args.out.mkdir(exist_ok=False)
    tracking(base,result,phases,args.out)
    density(cloud,medoid,args.out)
    for file in sorted(args.out.glob("*.png")):
        print(file.name,sha(file))
