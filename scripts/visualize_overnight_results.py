"""V03 · Vẽ riêng hai cửa hàng từ dữ liệu tổng hợp đã khóa."""
import argparse
from pathlib import Path

from scripts.visualize_store_study import (
    NAVY, TEAL, GREY, RED, GOLD, Patch, Rectangle, np, plt, read, require, save, sha,
)
from packages.shopmap.object_stability import _match

PINS = {
    "M17-audit.json":"4f70c708311377d16c89d2bb830ca0091bd730f084b4effac99e8042560c57e1",
    "objects.json":"e6cef3bb86a28a4778d3c108530150bcdeaf8fb03126f2b6eb061f2d935c2597",
    "T20/metrics.json":"2e5dad151b52b880d75c95f371c7fc5818626f37c66aaf342a294b1bae89a953",
    "T25/metrics.json":"454431c98496bb9ba5ca3d14c2454640ebec22cfaeed47c4a4810927eb49abd0",
    "T33/metrics.json":"6696eea216dbbbaa420b129b3c8be26f688af65bcb967e87a778b55d59473acb",
    "T34/metrics.json":"53c2257ea75cfa961b97fd8c17a7386aad7080d3dad976b296543c4267a203aa",
    "T36/metrics.json":"86b48a8fb4608795fc541d12f0a38b19d8638ccd4dd9df68c8937fa7ddda0571",
    "D03-T34-audit.json":"67a72e5301e26e239cef399a7ea83065d5d0e9a23d6d6c167a8de9b3f006d37b",
}
KEY = "64am-retail_1"


def poster(tag,headline,subtitle):
    fig = plt.figure(figsize=(12,7.3))
    fig.text(.05,.936,tag,fontsize=10,weight="bold",color=TEAL)
    fig.text(.05,.867,headline,fontsize=21,weight="bold")
    fig.text(.05,.822,subtitle,color=GREY,fontsize=11)
    return fig


def number(v):
    return f"{v:,}".replace(",",".")


def floor(root,out):
    original,study = read(root/"objects.json"),read(root/"M17-audit.json")
    data = study["results"][0]
    require(not data["omitted"] and study["frameId"]==original["frameId"]
            and not study["scaleVerified"] and study["status"]=="MAP_ONLY","Sai bản đồ")
    p = original["protocol"]
    before,after = [{o["id"]:o for o in data["boxes"][mode]} for mode in ("origin","canonical")]
    common = _match(before,after)
    require(len(common)==data["control"]["all"]["kept"],"Sai số hộp")
    fig = poster("SHOPMAP    /    SITE03    •    M17    /    BẢN DỰNG",
                 "Hướng trục ảnh hưởng đến các hộp được trích",
                 "Cùng đám mây điểm, sáu camera và lưới 7 cm danh định. Hai hình dùng chung hệ XY.")
    width,height = p["widthM"],p["depthM"]
    palette = (TEAL,"#92a9ba",RED,GOLD)
    for i,(items,matched,label) in enumerate(((before,set(common),"Gốc"),
            (after,{v["id"] for v in common.values()},"Sau chuẩn hóa"))):
        ax = fig.add_axes([.045+i*.245,.155,.227,.555])
        ax.set_title(f"{label}   ·   {len(items)} vật",fontsize=12)
        for key,obj in items.items():
            x,y,X,Y = obj["rect"]
            j = (0 if obj["kind"] in p["shelfKinds"] else 1) if key in matched else 2+i
            ax.add_patch(Rectangle((x,y),X-x,Y-y,color=palette[j],alpha=.92,zorder=2 if j<2 else 3))
        ax.set(xlim=(0,width),ylim=(0,height),aspect="equal",xlabel="X (m danh định)")
        if i==0:
            ax.set_ylabel("Y (m danh định)")
        ax.set_facecolor("#f2f6f8")
        ax.grid(color="white",alpha=.9)
    fig.legend([Patch(color=c) for c in palette],["Kệ khớp","Vật khác khớp","Chỉ có ở bản gốc","Mới ở bản thử"],
               loc="lower left",bbox_to_anchor=(.045,.061),ncol=4,frameon=False,fontsize=9)
    trials = study["results"]
    old,new = [sum(v[m]["differentPairs"] for v in trials) for m in ("origin","canonical")]
    n = sum(v["origin"]["all"]["pairs"] for v in trials)
    info = [(f"{len(common)} / {len(before)}","vật gốc còn khớp khi dùng đủ sáu góc"),
            (f"{data['control']['shelves']['footprintIoU']:.2%}".replace(".",","),
             "IoU giữa hai hợp diện tích kệ khi đủ góc"),
            (f"{number(old)} → {number(new)}","cặp khác nhau trong "+number(n)+" cặp hướng")]
    for y,(value,description) in zip((.62,.45,.28),info):
        fig.text(.575,y,value,weight="bold",fontsize=23,color=TEAL)
        fig.text(.575,y-.049,description,fontsize=10.5)
    fig.text(.575,.13,"42 cấu hình bỏ 0–3 nguồn điểm.\nTám phép đảo và hoán vị trục trên mỗi cấu hình.",
             color=GREY,linespacing=1.5)
    save(fig,out,"truc-ban-do.png","MAP_ONLY    •    Kích thước chưa được đo độc lập. Hộp thay đổi không chứng minh cửa hàng thay đổi.")


def tracking(root,out):
    runs = [("Duel","T20","duel"),("ID5","T20","id5"),("ID5 gap","T20","id5_gap"),
            ("T20","T20","id5_gap_flank"),("T25","T25","joint"),("T33","T33","context_union"),
            ("T34","T34","seen"),("T36","T36","settle_history_recover_elapsed")]
    rows = [read(root/f"{trial}/metrics.json")["results"][KEY][arm] for _,trial,arm in runs]
    require(len({v["tp"] for v in rows})==1 and all(v["trials"]==187 for v in rows),"Lệch đoạn chấm")
    fig = poster("G04 DUEL    /    RETAIL 1    •    TẬP PHÁT TRIỂN",
                 "Ít lần đổi ID chưa bảo đảm hành trình liên tục",
                 "4.089 khung ở 15 Hz danh định. Các cột bám theo 187 lượt thử 10 giây tại pha đầu.")
    cols = [("switches","Đổi liền",.27),("idf1","Spatial IDF1",.435),("missing","Thiếu",.615),
            ("other","Nhầm",.71),("fragments","Phân mảnh",.81),("complete","Bám trọn",.92)]
    for name,x in [("Phương án",.05),*((s,c) for _,s,c in cols)]:
        fig.text(x,.73,name,fontsize=10,weight="bold",ha="left" if x==.05 else "center")
    for i,((label,_,_),r) in enumerate(zip(runs,rows,strict=True)):
        y = .676-i*.063
        fig.add_artist(Rectangle((.04,y-.024),.92,.058,transform=fig.transFigure,
                      fc="#eff5f7" if i%2==0 else "white",zorder=-2))
        fig.text(.05,y,label,weight="bold",va="center")
        for k,_,x in cols:
            if k=="switches":
                fig.add_artist(Rectangle((.19,y-.009),.108*r[k]/600,.018,transform=fig.transFigure,
                               color=TEAL if label.startswith("T") else "#7896ad",zorder=-1))
                fig.text(.317,y,str(r[k]),ha="right",va="center")
                continue
            text=f"{r[k]:.3%}".replace(".",",") if k=="idf1" else number(r[k])
            alert = (label=="T20" and k=="missing") or (label=="T36" and k=="fragments")
            fig.text(x,y,text,ha="center",va="center",weight="bold" if alert else "normal",
                     color=RED if alert else NAVY)
    fig.text(.05,.145,"T20 tăng 31 mốc thiếu so với ID5 gap. T36 thêm một phân mảnh và hai lần đổi mới so với ID5.",
             color=RED,weight="bold",fontsize=10.5)
    fig.text(.05,.092,"T33 có 51 lượt chuyển thiếu bằng chứng và 25 điểm đã khớp bị tách. Cả tám hàng đều là đối chứng hoặc thử nghiệm.")
    save(fig,out,"doi-id.png","Tham chiếu sàn tái dựng   •   Spatial IDF1 tại 0,5 m   •   Core 1.0 có đầu vào khác, chưa có số liệu tương ứng tại Retail 1.")


def horizon(root,out):
    arms=read(root/"D03-T34-audit.json")["results"][KEY]["arms"]
    fig=poster("G04 DUEL    /    RETAIL 1    •    ĐỐI CHIẾU VỚI ID5 GAP",
               "Kết quả bám phụ thuộc thời điểm bắt đầu",
               "Mỗi cột là một cách chọn mốc bắt đầu trong 150 khung. Số dương nghĩa là phát sinh thêm mốc thiếu.")
    for i,(mode,name) in enumerate((("context_union","T33 · Kết hợp hai phương án"),("seen","T34 · Giữ mã đã hiện trong 10 giây"))):
        a,b=arms[mode],arms["id5_gap"]
        require(len(a["phases"])==len(b["phases"])==150 and
                all(v["ticks"]==w["ticks"] for v,w in zip(a["phases"],b["phases"])),"Khác mẫu số")
        delta=np.array([v["missing"]-w["missing"] for v,w in zip(a["phases"],b["phases"])])
        ax=fig.add_axes([.095,.503-.328*i,.845,.205])
        ax.set_title(name,fontsize=11,loc="left")
        ax.set_title(f"{np.sum(delta>0)}/150 pha tăng thiếu",fontsize=11,loc="right",color=RED if max(delta)>0 else TEAL)
        ax.bar(range(150),delta,color=np.where(delta>0,RED,TEAL),width=.95)
        ax.axhline(0,lw=.85,color=NAVY)
        ax.set_ylabel("Chênh lệch mốc")
        ax.set_xlim(-1,150)
        if i:
            ax.set_xlabel("Độ lệch mốc bắt đầu (khung)")
        else:
            ax.set_xticks([])
    save(fig,out,"pha-bam.png","Dữ liệu phát triển    •    Các pha chồng lấn. Không xem đây là 150 phiên độc lập. Hai biểu đồ dùng thang dọc riêng.")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    require(all(sha(args.root/name)==pin for name,pin in PINS.items()),"Khác đầu vào hình")
    args.out.mkdir(parents=True,exist_ok=False)
    for f in (floor,tracking,horizon):
        f(args.root,args.out)
    for path in sorted(args.out.glob("*.png")):
        print(path.name,sha(path))


if __name__=="__main__":
    main()
