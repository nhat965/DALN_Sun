"""Hình kiểm định ngoại tuyến từ bằng chứng đã khóa, không xuất ID tham chiếu."""
import argparse
import json
from pathlib import Path

from scripts.visualize_store_study import (
    NAVY,TEAL,GREY,GOLD,RED,PALETTE,ListedColormap,np,plt,read,require,save,sha,
    layout,model,load_support_grid,PINS,STATES,
)
from scripts.visualize_overnight_results import poster

KEY="64am-retail_1"


def trace(root,out):
    require(sha(root/"A03-events.json")=="cf2bdd2fab7a73b665b0f3ad783b7945399cc7f6deca2a14f2a0ce542bd3818c",
            "Khác A03")
    case=read(root/"A03-events.json")["results"][KEY]["example"]
    seq=case["series"]
    gids=sorted({p["gid"] for p in seq if "gid" in p})
    colors=dict(zip(gids,(TEAL,NAVY),strict=True))
    times=[p["t"] for p in seq]
    changes=[p["t"] for p in seq if p["change"]]
    missing=[p["t"] for p in seq if p["state"]=="missing"]
    focus=next(p for p in seq if p["change"] and p["mixed"])
    fig=poster("SMARTSTORE    /    RETAIL 1    •    G04 DUEL    /    NGOẠI TUYẾN",
               f'{case["trajectory"]} đổi mã {len(changes)} lần trong 10 giây',
               "Cửa sổ nhiều lần đổi kèm nhóm lẫn nhất trong các cửa sổ có mất mã. Không đại diện cho cả phiên.")
    ax=fig.add_axes([.075,.415,.39,.32])
    ax.plot(*zip(*(p["xy"] for p in seq)),lw=.65,color="#b6c7d3",alpha=.6)
    for gid,color in colors.items():
        ax.scatter(*zip(*(p["xy"] for p in seq if p["gid"]==gid)),s=14,color=color,label=gid)
    x,y=focus["xy"]
    ax.scatter([x],[y],edgecolor=RED,facecolor="none",lw=2,s=130)
    ax.set(xlabel="X (m)",ylabel="Y (m)",title="Điểm ghép trên sàn Retail · phóng to",aspect="equal")
    ax.legend(fontsize=9,loc="center left",bbox_to_anchor=(1.03,.45),frameon=False)
    fig.text(.53,.711,f'Khung {focus["t"]}   ·   Global ID {focus["gid"]}',weight="bold",fontsize=14)
    fig.text(.53,.65,"    /    ".join(f"C{c} · Local ID {k}" for c,k in focus["sources"]),color=TEAL,weight="bold")
    fig.text(.53,.56,f'Độ phân tán giữa hai góc   {focus["spread"]:.3f} m\nĐiểm hỗ trợ nhóm (logit)   {focus["support"]:.2f}',
             linespacing=1.6)
    fig.text(.53,.43,"Hai hộp bỏ phiếu cho hai người khác nhau.\nLogit hỗ trợ không đo xác suất đúng ID.\nĐộ phân tán chỉ là chỉ báo bất định.",color=GREY,linespacing=1.5)
    ax=fig.add_axes([.15,.14,.78,.15])
    for y,label,ticks,color in [(0,f"Vắng {seq[0]['gid']}",missing,RED),(1,"Đổi ID",changes,GOLD),
                                (2,"Nhóm lẫn",[p["t"] for p in seq if p["mixed"]],NAVY)]:
        ax.scatter(ticks,[y]*len(ticks),marker="|",color=color,s=145,linewidth=2)
    ax.set(xlim=(times[0],times[-1]),ylim=(-.6,2.6),yticks=[0,1,2],
           yticklabels=[f"Vắng {seq[0]['gid']}","Đổi ID","Nhóm lẫn"],xlabel="Khung hình · 15 Hz danh định")
    save(fig,out,"id.png",f"{len(missing)} mốc thiếu mã gốc. Người vẫn có khớp không gian tại mỗi mốc. Chỉ dùng mã theo phiên.")


def maps(root,shop,out):
    prefix="Site03/Crop/VGGT-Height/"
    path,support=prefix+"scene.json",prefix+"support.npz"
    grid=load_support_grid(shop/path,shop/support,map_sha256=PINS[path],support_sha256=PINS[support],enabled=True)
    require(grid.summary()==read(root/"D01b"/"coverage.json"),"Khác support")
    scene=read(shop/path)
    fig=poster("SHOPMAP    /    SITE03    •    18 ẢNH    /    6 GÓC",
               "Độ phủ của bản dựng chưa đủ để xác nhận lối đi",
               "Cùng hệ trục của Crop/VGGT-Height. Khối và tọa độ camera đều là ước lượng.")
    ax=fig.add_axes([.04,.18,.23,.52])
    ax.set_title("Bằng chứng quan sát")
    ax.imshow(np.asarray([STATES.index(v) for v in grid.states.flat]).reshape(grid.states.shape),
              cmap=ListedColormap(PALETTE),origin="lower",vmin=0,vmax=3,interpolation="nearest",
              extent=[0,grid.states.shape[1]*grid.step_m,0,grid.states.shape[0]*grid.step_m])
    ax.set(xlim=(0,grid.width),ylim=(0,grid.depth),xlabel="X",ylabel="Y")
    ax=fig.add_axes([.29,.18,.23,.52])
    layout(ax,scene)
    ax.set_title("Mặt bằng tái dựng")
    ax=fig.add_axes([.55,.16,.4,.58],projection="3d")
    model(ax,scene)
    ax.set_title("Hộp và tâm camera")
    for i,(k,label) in enumerate(zip(STATES,("Chưa biết","Sàn","Vật cản","Xung đột"),strict=True)):
        area=grid.summary()["classes"][k]["area_m2"]/(grid.width*grid.depth)
        fig.text(.062+i*.235,.088,"■",color=PALETTE[i],size=17)
        fig.text(.088+i*.235,.093,f"{label}   {area:.2%}")
    save(fig,out,"site03.png","MAP_ONLY   •   Mét danh định. Màu vàng trên hộp đánh dấu một góc hỗ trợ. Không nội suy vùng khuyết.")


def simulation(root,out):
    fig=poster("SHOPMAP    /    MÔ PHỎNG    •    2 BỐ CỤC",
               "Một hành trình kiểm thử qua bốn camera",
               "Liên kết giữa các góc đã biết trước. Hai lần dựng có số kệ khác nhau.")
    for i in (1,2):
        sample=read(root.parent/"E01"/f"simulation-{i}.json")
        scene=json.loads(sample["sceneText"])
        data=sample["session"]
        import hashlib
        require(data["scope"]["provenance"]=="synthetic" and sample["store"]==data["scope"]["store_id"]
                and hashlib.sha256(sample["sceneText"].encode()).hexdigest()==data["scope"]["map_version"],
                "Sai mô phỏng")
        ax=fig.add_axes([.05+.48*(i-1),.16,.4,.54])
        layout(ax,scene)
        ax.set_title(f"Mô phỏng {i}   ·   {sample['summary']['shelves']} kệ")
        for row in data["frames"]:
            for p in row:
                ax.scatter(p["x"],p["y"],color=RED if p["kind"]=="prediction" else NAVY,s=14)
        for row in data["frames"]:
            for p in row:
                if p["kind"]=="prediction":
                    ax.scatter(p["x"],p["y"],marker="D",color=RED,s=31,zorder=5)
        ax.set_xlabel("X (m mô phỏng)")
        ax.set_ylabel("Y (m mô phỏng)")
    save(fig,out,"mo-phong.png","Chấm xanh đậm là quan sát, đỏ là nhóm có dự đoán. Không có quỹ đạo Retail hay Site03 trong hai hình này.")


def comparison(root,out):
    p=root/"C06"/"metrics.json"
    require(sha(p)=="160aae0df5c881343152aaf9917ef04295825db4d7f09bb4d1981e0f8cc21f5a","Sai điểm")
    entry=read(p)["results"][KEY]["T50"]
    a,b=[entry[k]["trajectories"] for k in ("off","both")]
    x=np.arange(len(a))
    fig=poster("SMARTSTORE    /    RETAIL 1    •    THÍ NGHIỆM C06",
               "Giảm 14 lần đổi ID nhưng số mốc mất dấu giữ nguyên",
               "C06 dùng hai phía trên cùng đầu ra T50. So sánh trên từng quỹ đạo trong phiên phát triển.")
    ax=fig.add_axes([.085,.24,.48,.46])
    for i,(label,values,color) in enumerate((("T50",a,"#a2b8cd"),("T50 + C06",b,TEAL))):
        bars=ax.bar(x+(i-.5)*.38,[r.get("switches",0) for r in values],width=.37,color=color,label=label)
        ax.bar_label(bars,padding=3,fontsize=8)
    ax.set_xticks(x,[r["trajectory"] for r in a])
    ax.set_title("Đổi ID ở hai khung liên tiếp")
    ax.set_ylim(0,max(r["switches"] for r in a)*1.15)
    ax.legend(loc="upper left",frameon=False,fontsize=9)
    ax=fig.add_axes([.65,.24,.29,.46])
    delta=[q["known_missing"]-r["known_missing"] for q,r in zip(b,a,strict=True)]
    ax.barh(x,delta,color=[RED if d>0 else TEAL for d in delta])
    ax.set_yticks(x,[r["trajectory"] for r in a])
    ax.invert_yaxis()
    ax.set_xlim(-5,5)
    ax.axvline(0,lw=.7,color=GREY)
    for i,d in enumerate(delta):
        ax.text(d+(.15 if d>=0 else -.15),i,f"{d:+d}" if d else "0",
                ha="right" if d<0 else "left",va="center",color=GREY)
    ax.set_title("Thay đổi số mốc thiếu")
    fig.text(.65,.14,"Ít hơn ←                         → Nhiều hơn",color=GREY)
    save(fig,out,"so-sanh.png","Cửa sổ 10 giây, pha 0. Tổng số mốc thiếu là 2.294 cho mỗi nhánh. Kết quả chưa xác nhận trên phiên độc lập.")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("root","shop","out"):
        p.add_argument(name,type=Path)
    args=p.parse_args()
    args.out.mkdir(exist_ok=False)
    trace(args.root,args.out)
    maps(args.root,args.shop,args.out)
    simulation(args.root,args.out)
    comparison(args.root,args.out)


if __name__=="__main__":
    main()
