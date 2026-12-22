"""Xuất hình chẩn đoán Core 2.0 cục bộ. Không tải ảnh thật hay hiển thị nhãn người gốc."""
from pathlib import Path
import argparse
import math

import matplotlib as mpl
mpl.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.patches import Ellipse, Rectangle
from matplotlib.colors import ListedColormap
from . import runtime

SITE="4a4c20613cba0f8ec5714ad681bdab40d8270d88c3e8e2ee39f6f41b77fe5bb3"
X02={"joint":"8a6175d90663b7b73d523485fa8420ad555b29e290759ac73278729497da3e2c",
     "motion":"5bb9c3f134d2c01385239c8967d4e968474af81d1332816e3a37ecd454f72ce8"}
INK,NOTE,LINE,TEAL,RED,BLUE,GOLD,PALE="#152e47","#526a7c","#d6e1e4","#03766b","#b5333e","#2355a3","#b7731b","#f0f5f6"
mpl.rcParams.update({"font.family":"DejaVu Sans","font.size":11,"axes.labelcolor":NOTE,"axes.edgecolor":LINE,
                      "text.color":INK,"axes.titlecolor":INK,"xtick.color":NOTE,"ytick.color":NOTE,
                      "axes.spines.top":False,"axes.spines.right":False,"axes.spines.left":False,
                      "axes.spines.bottom":False,"xtick.major.size":0,"ytick.major.size":0})


def label(x, digits=2):
    return f"{x:.{digits}f}".replace(".",",")


def sheet(head, title, sub, height=8.25):
    fig=plt.figure(figsize=(15,height),facecolor="white")
    fig.text(.045,.937,head,fontsize=11,fontweight="bold",color=TEAL)
    fig.text(.045,.865,title,fontsize=23,fontweight="bold")
    fig.text(.045,.813,sub,fontsize=12,color=NOTE)
    fig.add_artist(plt.Line2D([.045,.955],[.785,.785],color=LINE,lw=1.2,transform=fig.transFigure))
    return fig


def legend(fig,x,y,text,color):
    fig.add_artist(Rectangle((x,y-.006),.011,.019,facecolor=color,transform=fig.transFigure))
    fig.text(x+.016,y,text,fontsize=10,va="center",color=INK)


def save(fig, path, caption):
    fig.text(.045,.035,caption,fontsize=10,color=NOTE)
    with path.open("xb") as f:
        fig.savefig(f,format="png",dpi=145,facecolor="white",metadata={"Software":"SmartStore Core 2.0"})
    plt.close(fig)
    return runtime.pin(path)


def geometry(root, out):
    folder=root/"M02-c"
    seal=runtime.verify(folder/"seal.json",SITE)
    files=seal["files"]
    scene=runtime.verify(folder/"map.json",files["map.json"])
    report=runtime.verify(folder/"report.json",files["report.json"])
    if (scene["validation_status"]!="MAP_ONLY" or scene["scale_verified"] or report["scope"]!=seal["scope"]
            or runtime.pin(folder/"geometry.npz")!=files["geometry.npz"]):
        raise ValueError("Sai nguồn Site03")
    with np.load(folder/"geometry.npz",allow_pickle=False) as src:
        cloud,ids,status,states,step=(src[n] for n in ("xyz","source_index","status","states","step"))
    w,h=report["size"]
    total=w*h
    proof=report["evidence"]
    fig=sheet("SHOPMAP     /     SITE03     /     TÁI DỰNG     /     MAP_ONLY",
              label(100*proof["unknown"]["area"]/total)+"% mặt bằng chưa có bằng chứng quan sát",
              f'{report["images"]} ảnh từ {len(scene["cameras"])} tâm camera. Cả hai hình dùng cùng một lưới và cùng hệ tọa độ danh định.')
    palette=[LINE,"#e7b56a","#4da39c","#ad4856"]
    dims=status.shape
    xedge=np.minimum(np.arange(dims[1]+1)*step,w)
    yedge=np.minimum(np.arange(dims[0]+1)*step,h)
    for i,(title,colors,names,values) in enumerate([
            ("01    Bằng chứng bề mặt",[LINE,"#70b9b4","#37597c","#c25d46"],
             ("Chưa biết","Sàn","Vật cản","Xung đột"),("unknown","floor","obstacle","conflict")),
            ("02    Độ phủ liên góc",palette,
             ("Chưa biết","Tin cậy thấp","Từ hai góc","Nội suy"),("unknown","low_confidence","observed","inferred"))]):
        raw=states if not i else status
        mat=np.full(dims,-1)
        for v,code in enumerate(values):
            mat[raw==code]=v
        if mat.min()<0:
            raise ValueError("Thiếu lớp hình học")
        x=.045+i*.3
        ax=fig.add_axes([x,.195,.26,.508])
        ax.pcolormesh(xedge,yedge,mat,cmap=ListedColormap(colors),vmin=-.5,vmax=3.5,rasterized=True)
        fig.text(x,.73,title,fontsize=13,fontweight="bold")
        for camera in scene["cameras"]:
            p=camera["camera_parameters"]
            cx,cy,_=p["center"]
            d=np.asarray(p["direction"][:2])
            if np.linalg.norm(d)>0:
                u,v=d/np.linalg.norm(d)*.85
                ax.annotate("",xy=(cx+u,cy+v),xytext=(cx,cy),
                            arrowprops=dict(arrowstyle="-|>",color=INK,lw=1.7))
            ax.text(cx,cy,camera["camera_id"],fontsize=8.5,color="white",ha="center",va="center",
                    bbox=dict(boxstyle="circle,pad=.24",fc=INK,ec="white",lw=.6))
        ax.set_xlim(min([-1.7]+[p["camera_parameters"]["center"][0]-.75 for p in scene["cameras"]]),w+.2)
        ax.set_ylim(-.2,h+.2)
        ax.set_aspect("equal")
        ax.tick_params(labelsize=9)
        ax.set_xticks(np.arange(0,w,2))
        for j,n in enumerate(names):
            legend(fig,x+.127*(j%2),.135-.04*(j//2),n,colors[j])
    fig.text(.65,.73,"03    Diện tích danh định",fontsize=13,fontweight="bold")
    for j,(v,tone,text) in enumerate(zip(("unknown","low_confidence","observed","inferred"),palette,
                              ("Chưa biết","Tin cậy thấp","Có ít nhất hai góc","Nội suy"),strict=True)):
        y=.661-j*.087
        fig.text(.65,y,text,fontsize=11)
        area=proof[v]["area"]
        fig.text(.95,y,label(area)+" m²",ha="right",fontsize=12,fontweight="bold")
        fig.add_artist(Rectangle((.65,y-.027),.3,.01,fc=PALE,transform=fig.transFigure))
        fig.add_artist(Rectangle((.65,y-.027),.3*area/total,.01,fc=tone,transform=fig.transFigure))
    loss=sorted(((r["addedUnknown"],name) for name,r in proof["byCamera"].items()),reverse=True)
    outside=[p["camera_id"] for p in scene["cameras"] if
             any(not 0<=c<=hi for c,hi in zip(p["camera_parameters"]["center"][:2],(w,h),strict=True))]
    fig.text(.65,.303,"Rủi ro khi thiếu góc nhìn",fontsize=13,fontweight="bold")
    fig.text(.65,.184,f'Bỏ {loss[0][1]} làm tăng vùng chưa biết thêm\n{label(loss[0][0])} m² trên lưới hiện tại. Tâm '+", ".join(outside)+
             "\nnằm ngoài hình chữ nhật sàn danh định.",linespacing=1.55,fontsize=11)
    fig.text(.65,.092,"Cần đo mốc độc lập trước khi ghép hành trình.",fontsize=10.5,color=RED,fontweight="bold")
    image1=save(fig,out/"site03-coverage.png","M02  ·  VGGT-Height và SegFormer từ bộ nhớ đệm. Mũi tên là hướng camera. Không suy diện tích thực hoặc khả năng đi lại từ phần chưa biết.")
    return image1,cloud_view(scene,cloud,ids,out)


def cloud_view(scene,cloud,ids,out):
    w,h=scene["floor_geometry"]["width"],scene["floor_geometry"]["depth"]
    fig=sheet("SHOPMAP     /     SITE03     /     ĐÁM MÂY ĐIỂM",
              "Cấu trúc 3D theo độ cao và góc đóng góp",
              f'{len(cloud):,}'.replace(",",".")+" điểm tái dựng. Hình lấy một trong mỗi năm điểm, không chèn mặt kín vào vùng khuyết.")
    colors=["#03766b","#20629f","#e29431","#a14262","#685bb2","#507c30"]
    small=cloud[::5]
    for j,title in enumerate(("Độ cao trên mặt sàn danh định","Nguồn camera của từng điểm")):
        x=.042+j*.47
        ax=fig.add_axes([x-.025,.14,.49,.66],projection="3d",proj_type="ortho")
        fig.text(x+.015,.724,title,fontweight="bold",fontsize=13)
        params=dict(s=.35,depthshade=False,rasterized=True,linewidths=0,alpha=.7)
        if j==0:
            plot=ax.scatter(*small.T,c=small[:,2],cmap="viridis",**params)
            bar=fig.colorbar(plot,cax=fig.add_axes([.109,.125,.315,.014]),orientation="horizontal")
            bar.ax.tick_params(labelsize=9)
        else:
            ax.scatter(*small.T,c=ids[::5],cmap=ListedColormap(colors),**params)
            for i,p in enumerate(scene["cameras"]):
                legend(fig,.535+i*.069,.122,p["camera_id"],colors[i])
        ax.set_axis_off()
        ax.set_box_aspect((w,h,3),zoom=1.16)
        ax.set_xlim(0,w)
        ax.set_ylim(0,h)
        ax.set_zlim(0,3)
        ax.view_init(28,-51)
    return save(fig,out/"site03-cloud.png","M02  ·  Mét danh định. Các đám màu biểu thị nguồn chiếu, chưa chứng minh vị trí hay kích thước thật của tường và kệ.")


K13="d03243f38c5ed905a5479ee7358002040f98c82611c7825b0d7374cf5eb7c3e4"
AUDIT="c7cef23eb67eb190a39969695ffa44ad647cbda82f702ad04dc56fbbd21baffd"
TRIAL="2ff66bc95de1b706296ccc9fe90674cab94587ca9c6b5623d684202c6960296b"


def source_graph(root,out):
    # Chọn tình huống đã thử can thiệp một khung ở X01. Nhãn chỉ là khóa kỹ thuật trong phiên.
    focus={(1,"11"):(.17,.69),(4,"7"):(.16,.26),(4,"10"):(.68,.25),
           (1,"4"):(.75,.69),(5,"11"):(.46,.10)}
    entry={}
    for name,pin in X02.items():
        d=runtime.verify(root/f"X02-{name}-trace.json",pin)
        if d["config"]["key"]!="retail0-c":
            raise ValueError("Sai nguồn X02")
        for f in d["frames"]:
            if f["relative"] in (425,426):
                entry[name,f["relative"]]=f
    fig=sheet("CORE 2.0     /     PHÂN TÍCH X01–X02     /     RETAIL 0 C",
              "Một thay đổi ở khung 2025 làm đảo mã tại khung 2026",
              "Mỗi nút là một nguồn camera và mã local. Hiển thị tối đa năm nguồn liên quan từ cùng tập quan sát trước khi gom.")
    for j,name in enumerate(("motion","joint")):
        for i,t in enumerate((425,426)):
            f=entry[name,t]
            left=.045+.46*i
            top=.731-.302*j
            title=("Chuyển động" if j==0 else "Liên kết đồng thời")+"   ·   "+str(f["frame"])
            fig.text(left,top,title,fontweight="bold",fontsize=12)
            ax=fig.add_axes([left,top-.236,.265,.223])
            ax.set_xlim(0,1)
            ax.set_ylim(-.04,1)
            ax.set_axis_off()
            xy={k:focus[(n["camera"],n["local"])] for k,n in enumerate(f["nodes"])
                if (n["camera"],n["local"]) in focus}
            tones={"G0.3":TEAL,"G125.6":BLUE,None:NOTE}
            for edge in f["edges"]:
                a,b=edge["i"],edge["j"]
                if a not in xy or b not in xy:
                    continue
                if edge["selected"] or edge["reason"] in ("same_camera","eligible"):
                    color=tones[f["nodes"][a]["gid"]] if edge["selected"] else (
                         RED if edge["reason"]=="same_camera" else "#b7c9cf")
                    ax.plot(*zip(xy[a],xy[b]),lw=3 if edge["selected"] else 1.5,
                            ls="-" if edge["selected"] else (0,(3,3)),color=color,zorder=1)
            for k,(x,y) in xy.items():
                n=f["nodes"][k]
                tag=f'C{n["camera"]} · {n["local"]}'
                ax.text(x,y,tag,ha="center",va="center",fontsize=10,fontweight="bold",color="white",
                        bbox=dict(boxstyle="round,pad=.45",fc=tones[n["gid"]],ec="white",lw=1.5))
            group=next(g for g in f["groups"] if any((f["nodes"][v]["camera"],f["nodes"][v]["local"])==(1,"11")
                          for v in g["nodes"]))
            desc=("Bị lọc" if group["gid"] is None else group["gid"])
            fig.text(left+.257,top-.067,"Nguồn C1 · 11",fontsize=10,color=NOTE)
            fig.text(left+.257,top-.118,desc,fontsize=16,fontweight="bold",color=tones[group["gid"]])
            fig.text(left+.257,top-.155,"Logit "+label(group["logit"],3),fontsize=10)
            fig.text(left+.257,top-.194,("Duel kích hoạt" if group.get("duel") else "Không kích hoạt Duel"),
                     fontsize=9.5,color=NOTE)
    legend(fig,.045,.115,"Mã G125.6",BLUE)
    legend(fig,.19,.115,"Mã G0.3",TEAL)
    legend(fig,.325,.115,"Ngoài kết quả",NOTE)
    legend(fig,.49,.115,"Cùng camera, cấm ghép",RED)
    fig.text(.74,.115,"Nét liền thể hiện nhóm đã chọn",fontsize=10,va="center")
    return save(fig,out/"graph.png","Các vị trí nút chỉ mô tả quan hệ. Cạnh xám đứt là ứng viên không được chọn. Logit hỗ trợ nhóm chưa phải xác suất đúng ID.")


def crossing(root,out):
    spec=runtime.verify(root/"K13/seal.json",K13)
    audit=runtime.verify(root/"K13-audit-report.json",AUDIT)
    score=runtime.verify(root/"K13-score-metrics.json",TRIAL)
    if score["seal"]!=K13 or audit["source"]!=K13:
        raise ValueError("Khác đầu vào")
    key="retail0-c"
    ref=audit["results"][key]["stable"]["case"]
    rows=ref["frames"]
    names=ref["owners"]
    start=ref["start"]+ref["first"]
    stop=ref["stop"]+ref["first"]
    file=spec["index"][key]["files"]
    controls=runtime.verify(root/"K13"/key/"control.json",file["control"]["prediction"])
    trial=runtime.verify(root/"K13"/key/"stable.json",file["stable"]["prediction"])
    fig=sheet("CORE 2.0     /     RETAIL 0 C     /     K07 PEER_DUEL VÀ K13 STABLE",
              f"Cùng {stop-start} khung hình, hai cách giữ mã qua giao cắt",
              "Màu biểu thị mã đường đi dự đoán của từng quỹ đạo tham chiếu. Vùng tô nhạt là khoảng được xét lại, không thêm hộp.")
    colors={names[0]:TEAL,names[1]:BLUE,None:LINE,"other":GOLD}
    people=sorted({v["person"] for q in rows for tt in ("original","trial") for v in q[tt].values() if v["person"]})
    if len(people)!=2:
        raise ValueError("Sai trường hợp kiểm tra")
    ax=fig.add_axes([.16,.432,.77,.271])
    for j,choice in enumerate(("original","trial")):
        for i,who in enumerate(people):
            y=3.3-2*j-.68*i
            for q in rows:
                outcome=next((k for k,v in q[choice].items() if v["person"]==who),None)
                ax.add_patch(Rectangle((q["frame"]-.5,y-.225),1.01,.45,fc=colors[outcome],lw=0))
            ax.text(rows[0]["frame"]-1.6,y,who,ha="right",va="center",fontsize=11,fontweight="bold")
        ax.text(-.138, .82-.512*j, ["K07","K13"][j],transform=ax.transAxes,fontweight="bold",fontsize=13)
    ax.axvspan(start-.5,stop-.5,fc="#f6dfb8",alpha=.63,zorder=-1)
    ax.set_xlim(rows[0]["frame"]-.5,rows[-1]["frame"]+.5)
    ax.set_xticks([rows[0]["frame"],start,stop-1,rows[-1]["frame"]])
    ax.set_ylim(.02,3.92)
    ax.set_yticks([])
    ax.axhline(1.95,color=LINE)
    ax.text((start+stop-1)/2,4.15,"Đoạn gộp nguồn",ha="center",color=GOLD,fontweight="bold",fontsize=10)
    legend(fig,.045,.335,"Mã "+names[0],TEAL)
    legend(fig,.176,.335,"Mã "+names[1],BLUE)
    legend(fig,.31,.335,"Không khớp một trong hai mã đang xét",LINE)
    fig.text(.93,.335,"Số khung gốc  ·  15 Hz danh định",ha="right",fontsize=10,color=NOTE)
    m=score["results"][key]
    for j,(k,desc) in enumerate((("idf1","Spatial IDF1"),("switches","Đổi ID liền khung"),("other","Mốc bám nhầm"),("missing","Mốc mất dấu"))):
        x=.046+j*.235
        a,b=(m[q]["metrics"][k] for q in ("control","stable"))
        fmt=lambda v:label(100*v)+"%" if k=="idf1" else str(v)
        fig.text(x,.217,desc,color=NOTE,fontsize=11)
        fig.text(x,.148,fmt(a)+"  →  "+fmt(b),fontsize=16,color=TEAL,fontweight="bold")
    if any(dict(a,id=b["id"])!=b for fa,fb in zip(controls,trial,strict=True) for a,b in zip(fa,fb,strict=True)):
        raise ValueError("Tọa độ hoặc nguồn thay đổi")
    return save(fig,out/"before-after.png","Toàn cửa sổ Retail 0 C, pha gốc. Khớp sàn 0,5 m theo nhãn tái dựng. K13 chưa tách được người bị thiếu quan sát trong đoạn này.")


def phases(root,out):
    result=runtime.verify(root/"S02-K13-report.json","6200004292a32f9f0ff1d98f522f0a22fb920d42b11f70b80858238800ad9aa0")
    if result["config"]["pin"]!=K13 or result["release"] is not False:
        raise ValueError("Sai bản kiểm nhạy")
    data=result["results"]
    fig=sheet("CORE 2.0     /     ĐỘ NHẠY     /     CỬA SỔ 10 GIÂY",
              "Tác động của thời điểm bắt đầu theo dõi",
              "Chênh lệch số mốc với T50 trên đúng tập người và điểm đầu chung. Giá trị âm thể hiện ít lỗi hơn.")
    colors=[NOTE,GOLD,TEAL]
    for i,(session,short) in enumerate([("retail0-c","Retail 0 C"),("64am-retail_1","Retail 1")]):
        trials=data[session]["results"]
        if data[session]["origin"]!="T50":
            raise ValueError("Khác tham chiếu")
        counts=[trials[k]["anyWorse"] for k in ("control","owner","stable")]
        fig.text(.069+i*.48,.723,short+"    ·    Pha xấu  "+"  /  ".join(map(str,counts)),fontsize=13,fontweight="bold")
        for j,kind in enumerate(("other","missing")):
            ax=fig.add_axes([.09+i*.475,.491-j*.28,.375,.176])
            ax.axhline(0,color=INK,lw=.9)
            for k,(arm,tone) in enumerate(zip(("control","owner","stable"),colors,strict=True)):
                values=trials[arm]
                a,b=values["controlCommon"],values["candidateCommon"]
                delta=[y[kind]-x[kind] for x,y in zip(a,b,strict=True)]
                if len(delta)!=150 or sum(delta)!=values["assessed"][kind]["total"]:
                    raise ValueError("Sai pha")
                ax.plot(delta,color=tone,lw=1.2 if k!=2 else 1.8,alpha=.9)
            ax.set_xlim(0,149)
            ax.set_xticks([0,30,60,90,120,149])
            ax.set_ylabel(["Bám nhầm","Mất dấu"][j],fontsize=10)
            ax.grid(axis="y",color=LINE,zorder=-2,alpha=.55)
            ax.tick_params(labelsize=9)
    for i,(k,col) in enumerate(zip(("K07 peer_duel","K12 owner","K13 stable"),colors,strict=True)):
        legend(fig,.075+.186*i,.113,k,col)
    fig.text(.93,.113,"Thứ tự pha từ 0 đến 149",ha="right",va="center",color=NOTE,fontsize=10)
    return save(fig,out/"phase-sensitivity.png","Pha xấu khi tăng ít nhất một trong hai lỗi. Retail 1 có nhiều đường trùng nhau. Các cửa sổ chồng lấn, chưa phải kiểm chứng độc lập.")


def uncertainty(root,out):
    source=runtime.verify(root/"X02-joint-trace.json",X02["joint"])
    award=runtime.verify(root/"K13-audit-report.json",AUDIT)["results"]["retail0-c"]["stable"]["case"]
    seal=runtime.verify(root/"K13/seal.json",K13)
    stats=seal["index"][award["session"]]["files"]["stable"]
    rows=runtime.verify(root/"K13"/award["session"]/"stable.json",stats["prediction"])
    if award["session"]!=source["config"]["key"]:
        raise ValueError("Sai phiên")
    frames={f["relative"]:f for f in source["frames"]}
    fig=sheet("CORE 2.0     /     NGUỒN VÀ VỊ TRÍ     /     RETAIL 0 C",
              "Tọa độ từng nguồn trước, trong và sau khi nhập nhóm",
              "Đường liền là lịch sử mã K13 tối đa một giây. Ellipse dùng ma trận nhiễu hình học, chưa hiệu chuẩn xác suất.")
    selected=[award["start"]-3,(award["start"]+award["stop"])//2,award["stop"]+1]
    tracks=award["owners"]
    colors={tracks[0]:TEAL,tracks[1]:BLUE}
    limits=[]
    def active(t):
        return [p for p in rows[t] if p["id"] in tracks]
    for t in selected:
        f=frames[t]
        keep={tuple(s) for p in active(t) for s in p["sources"]}
        limits.extend(n["xy"] for n in f["nodes"] if (n["camera"],n["local"]) in keep)
    mx,my=np.mean(limits,axis=0)
    size=max(np.max(np.abs(np.asarray(limits)-(mx,my)))+.6,1.4)
    for col,t in enumerate(selected):
        x=.053+col*.314
        f=frames[t]
        ax=fig.add_axes([x,.28,.272,.401])
        ax.set_facecolor("#f4f8f9")
        ax.set_aspect("equal")
        ax.set_xlim(mx-size,mx+size)
        ax.set_ylim(my-size,my+size)
        ax.grid(color="#dce6ec",alpha=.6)
        ax.tick_params(labelsize=9)
        fig.text(x,.725,("Trước","Đang gộp","Sau")[col]+f'   ·   Khung {f["frame"]}',fontsize=12,fontweight="bold")
        for j,point in enumerate(active(t)):
            nam=point["id"]
            tone=colors[nam]
            nodes={tuple(s) for s in point["sources"]}
            path=[next(((p["x"],p["y"]) for p in active(q) if p["id"]==nam),(np.nan,np.nan))
                  for q in range(t-award["fps"]+1,t+1)]
            ax.plot(*zip(*path),color=tone,lw=2.4,zorder=4)
            codes=[]
            for n in f["nodes"]:
                if (n["camera"],n["local"]) not in nodes:
                    continue
                u,v=n["xy"]
                a=n["covariance"]
                eig,vec=np.linalg.eigh([[a["xx"],a["xy"]],[a["xy"],a["yy"]]])
                angle=math.degrees(math.atan2(*vec[::-1,1]))
                ax.add_patch(Ellipse((u,v),2*math.sqrt(eig[1]),2*math.sqrt(eig[0]),angle=angle,
                                     ec=tone+"b0",fc=tone+"1b",lw=1.1))
                ax.plot([u,point["x"]],[v,point["y"]],ls=":",lw=1,color=tone)
                ax.scatter([u],[v],s=32,color=tone,edgecolor="white",zorder=3)
                codes.append(f'C{n["camera"]}·{n["local"]}')
            ax.scatter([point["x"]],[point["y"]],marker="D",s=80,fc=tone,ec="white",lw=1.3,zorder=5)
            fig.text(x,.212-.041*j,nam+"    "+"   ".join(codes),fontsize=10,fontweight="bold",color=tone)
    fig.text(.05,.103,"●  Điểm nguồn     ◆  Tâm đã lọc     ·     Tên dưới mỗi bản đồ ghi Global ID, camera và local ID.",color=NOTE,fontsize=10)
    return save(fig,out/"uncertainty.png","Mặt sàn Retail theo mét danh định. Trục X và Y chung cả ba hình. Không ghép với sơ đồ Site03. Quan sát được truy về cùng khung và nguồn.")


def run(root,out):
    out.mkdir(exist_ok=False)
    xy,xyz=geometry(root,out)
    expected={"site03-coverage":xy,"site03-cloud":xyz,"graph":source_graph(root,out),
              "before-after":crossing(root,out),"phase-sensitivity":phases(root,out),
              "uncertainty":uncertainty(root,out)}
    print(runtime.write(out/"index.json",dict(images=expected,release=False,driver=runtime.pin(Path(__file__)),
                                             site=SITE,profiles=K13,trace=X02,audit=AUDIT)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
