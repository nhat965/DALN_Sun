"""Xuất minh họa từ các bằng chứng cục bộ. Không vẽ video hoặc ID tham chiếu."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import ListedColormap
from matplotlib.patches import Patch,Rectangle
import numpy as np

from packages.shopmap.support_grid import STATES, load_support_grid
from scripts.shopmap_floor_audit import load_site,require,sha,PINS
from scripts.shopmap_depth_audit import alternatives,remap_stereo,STEREO

NAVY="#152f47"
TEAL="#007c76"
GOLD="#da8f24"
RED="#b64740"
GREY="#62717b"
PALETTE=["#e5eaf0","#8addca","#496487","#e5a847"]
plt.rcParams.update({"font.family":"DejaVu Sans","font.size":10,"axes.titleweight":"bold",
                     "axes.titlepad":11,"axes.titlecolor":NAVY,"text.color":NAVY,
                     "axes.spines.top":False,"axes.spines.right":False,
                     "axes.edgecolor":"#bbc6d1","xtick.color":GREY,"ytick.color":GREY})


def read(path):
    return json.loads(path.read_bytes())


def save(fig,out,name,caption):
    fig.text(.05,.025,caption,color=GREY,fontsize=9)
    fig.savefig(out/name,dpi=150,facecolor="white")
    plt.close(fig)


def layout(ax,scene,annotate=False):
    for obj in scene["objects"]:
        x,y,u,v=obj["rect"]
        color=TEAL if len(obj.get("views",[]))>1 else GOLD
        ax.add_patch(Rectangle((x,y),u-x,v-y,facecolor=color,alpha=.72,edgecolor=NAVY,lw=.6))
        if annotate and obj["kind"]=="shelf":
            ax.text((x+u)/2,(y+v)/2,obj["id"],ha="center",va="center",fontsize=8)
    for cam in scene["cameras"]:
        x,y,_=cam["camera_xyz"]
        ax.plot(x,y,"o",c=NAVY,ms=4)
        ax.annotate(cam["id"],(x,y),xytext=(3,4),textcoords="offset points",fontsize=8)
    ax.add_patch(Rectangle((0,0),scene["width"],scene["depth"],fill=False,ec=GREY,ls=":"))
    ax.set_aspect("equal")
    ax.set_xlabel("X (m danh định)")
    ax.set_ylabel("Y (m danh định)")


def model(ax,scene):
    for obj in scene["objects"]:
        x,y,u,v=obj["rect"]
        c=TEAL if len(obj["views"])>1 else GOLD
        ax.bar3d(x,y,0,u-x,v-y,obj["height"],color=c,alpha=.8,edgecolor="white",linewidth=.35)
    x,y,z=np.array([c["camera_xyz"] for c in scene["cameras"]]).T
    ax.scatter(x,y,z,c=NAVY,s=11)
    ax.set_xlim(min(0,x.min()),max(scene["width"],x.max()))
    ax.set_ylim(min(0,y.min()),max(scene["depth"],y.max()))
    ax.set_zlim(0,max(3,z.max()))
    ax.set_box_aspect([scene["width"],scene["depth"],max(3,z.max())])
    ax.view_init(33,-55)
    ax.tick_params(labelsize=7,pad=0)
    ax.set_zticks([0,1,2,3])
    ax.set_xticks([0,3,6])
    ax.set_yticks([0,4,8])
    ax.set(xlabel="X",ylabel="Y")


def maps(root,evidence,out):
    rec,info,views,raw=load_site(root)
    site=root/"Site03"
    folder=site/"Crop/VGGT-Height"
    grid=load_support_grid(folder/"scene.json",folder/"support.npz",enabled=True,
              map_sha256=PINS["Site03/Crop/VGGT-Height/scene.json"],
              support_sha256=PINS["Site03/Crop/VGGT-Height/support.npz"])
    require(grid.summary()==read(evidence/"support_checked.json"),"Khác phiên bản lưới")
    stereo=site/"stereo.npz"
    require(sha(stereo)==STEREO,"Sai stereo")
    with np.load(stereo,allow_pickle=False) as data:
        z=remap_stereo(data["z"],raw["A"],raw["z"].shape,(56,50,528,380))
        known=dict(K=raw["A"]@np.array([[1,0,-56],[0,1,-50],[0,0,1.]])@data["K"],E=data["E"])
    scenes=[read(folder/"scene.json")]
    for key,data,_,_ in alternatives(raw,known,z,1.):
        if key=="per_view":
            scenes.append(rec.reconstruct(data,views,info["heightMedian"])[0])
    fig=plt.figure(figsize=(12.8,8.2))
    fig.suptitle("Site03   /   Bố cục 2D và các hộp 3D tái dựng",x=.05,y=.975,ha="left",
                 fontsize=17,fontweight="bold")
    fig.subplots_adjust(left=.06,right=.98,bottom=.14,top=.89,wspace=.32,hspace=.29)
    scores=read(evidence/"depth_checked.json")["results"]
    for i,(scene,key,label) in enumerate(zip(scenes,("original","per_view"),
                                  ("VGGT gốc","Tỷ lệ từng góc · đã loại"),strict=True)):
        values=scores[key]
        require(len(scene["objects"])==values["objects"] and
                scene["quality"]["connected"]==values["connected"],"Sai cảnh")
        ax=fig.add_subplot(1,4,2*i+1)
        layout(ax,scene)
        ax.set_title(label,fontsize=10)
        ax=fig.add_subplot(1,4,2*i+2,projection="3d")
        model(ax,scene)
        rate=values["commonSupport"]["match_rate"]
        ax.set_title(f"{len(scene['objects'])} vật · khớp sâu {rate:.2%}",fontsize=10,pad=8)
    fig.legend(handles=[Patch(color=TEAL,label="Có từ hai góc"),Patch(color=GOLD,label="Một góc"),
                        Patch(color=NAVY,label="Tâm camera")],loc="lower center",bbox_to_anchor=(.5,.069),
               ncol=3,frameon=False)
    save(fig,out,"khong-gian.png","Hệ trục riêng từng bản dựng. Cùng 86.649 phép đối chiếu độ sâu. Đơn vị danh định. Chưa kiểm chứng kích thước thực địa.")

    fig,axes=plt.subplots(1,2,figsize=(10,7.4),gridspec_kw={"width_ratios":[.92,1.28]})
    fig.subplots_adjust(left=.08,right=.97,bottom=.21,top=.84,wspace=.3)
    fig.suptitle("Site03   /   Bằng chứng mặt sàn và vùng nhìn",x=.05,ha="left",y=.965,
                 fontsize=16,fontweight="bold")
    ax,chart=axes
    grid_codes=np.select([grid.states==s for s in STATES],list(range(4)),default=-1)
    w,h=grid.width,grid.depth
    x=np.minimum(np.arange(grid_codes.shape[1]+1)*grid.step_m,w)
    y=np.minimum(np.arange(grid_codes.shape[0]+1)*grid.step_m,h)
    ax.pcolormesh(x,y,grid_codes,cmap=ListedColormap(PALETTE),vmin=0,vmax=3,shading="flat")
    for o in scenes[0]["objects"]:
        a,b,c,d=o["rect"]
        ax.add_patch(Rectangle((a,b),c-a,d-b,fill=False,ec=NAVY,lw=.9))
    ax.set_aspect("equal")
    ax.set_title("Lưới hỗ trợ VGGT",fontsize=11)
    ax.set(xlabel="X (m danh định)",ylabel="Y (m danh định)")
    v=read(evidence/"visibility-b1024.json")
    require(v["map_version"]==grid.map_version,"Nhầm bản đồ")
    counts=v["result"]
    chart.bar(list(counts),[v["missed"] for v in counts.values()],color=TEAL,width=.62)
    chart.set_title("Chân ngoài ảnh, thân còn trong vùng nhìn",fontsize=11)
    chart.set_ylabel("Số vị trí trên lưới thử")
    chart.set_axisbelow(True)
    chart.grid(axis="y",color="#dce4ea")
    for i,v in enumerate(counts.values()):
        chart.text(i,v["missed"]+.25,str(v["missed"]),ha="center")
    fig.legend(handles=[Patch(color=c,label=n) for c,n in zip(PALETTE,
                 ["Chưa biết","Có điểm sàn","Điểm cao","Xung đột"])],
               ncol=4,frameon=False,loc="lower center",bbox_to_anchor=(.5,.057))
    save(fig,out,"san.png","Viền hộp lấy từ bản dựng. Mỗi camera thử 770 vị trí giả lập ngoài hộp. Chưa xác nhận lối đi hoặc tỷ lệ phát hiện người.")


def trajectories(root,parent,out):
    base="settle_history_recover"
    key="64am-retail_1"
    run=root/"T11-id5"
    data=read(run/"metrics.json")
    require(sha(run/"seal.json")==data["seal"] and data["control"]==base,"Sai đối chứng")
    info=read(run/"seal.json")["index"][key]
    paths=[parent/key/(base+".json"),run/key/"gap.json"]
    require(sha(paths[0])==info["duel"] and sha(paths[1])==info["files"]["gap"]
            and sha(run/key/"events.json")==info["log"],"Sai phiên bản")
    a,b=map(read,paths)
    events=read(run/key/"events.json")["gap"]
    fig,axes=plt.subplots(len(events),2,figsize=(11,3.4*len(events)),squeeze=False,
                         gridspec_kw={"width_ratios":[1.35,1]})
    fig.suptitle("Retail 1   /   Hai đoạn đổi mã trên cùng quan sát",x=.06,y=.972,
                  fontsize=16,fontweight="bold",ha="left")
    fig.subplots_adjust(top=.84,left=.15,right=.96,bottom=.16,wspace=.33,hspace=.62)
    for pair,e in zip(axes,events,strict=True):
        ax,xy=pair
        t=e["first"]
        frames=np.arange(t-6,t+7)
        old,new=e["rival"],e["owner"]
        for i,(trial,label) in enumerate(((a,"ID5"),(b,"T11"))):
            for k,c in ((new,TEAL),(old,RED)):
                ticks=[j for j in frames if any(p["id"]==k for p in trial[j])]
                ax.scatter(ticks,[1-i]*len(ticks),marker="s",s=58,c=c)
        ax.set_ylim(-.65,1.65)
        ax.set_yticks([0,1],["T11","ID5"])
        ax.set_xticks(frames[::3])
        ax.set_title(f"Sự kiện tại khung {t}  ·  15 Hz danh định",fontsize=11)
        ax.axvline(t,ls=":",color=GREY,zorder=-1)
        ax.set_xlabel("Khung")
        path=[next((p for p in b[j] if p["id"]==new),dict(x=np.nan,y=np.nan)) for j in frames]
        xy.plot([p["x"] for p in path],[p["y"] for p in path],color=TEAL,lw=1.2,marker="o",ms=4)
        pt=next(p for p in a[t] if p["id"]==old)
        xy.scatter([pt["x"]],[pt["y"]],s=60,color=RED,zorder=4)
        xy.set(xlabel="X (m)",ylabel="Y (m)")
        xy.set_title("Vị trí các điểm giữ nguyên",fontsize=11)
        xy.axis("equal")
        xy.ticklabel_format(useOffset=False)
    save(fig,out,"hanh-trinh.png","Xanh là mã chủ, đỏ là mã xen vào tại ID5. Xác nhận thay đổi tên kỹ thuật theo phiên. Không xác nhận người thật.")

    fig,axes=plt.subplots(1,2,figsize=(11,6))
    fig.suptitle("Mô phỏng   /   Hai mặt bằng và quỹ đạo cùng phiên",x=.05,y=.965,
                 fontsize=16,fontweight="bold",ha="left")
    fig.subplots_adjust(left=.09,bottom=.18,top=.84,right=.95,wspace=.28)
    for i,ax in enumerate(axes,1):
        doc=read(root/f"synthetic/simulation-{i}.json")
        text=doc["sceneText"]
        scene=json.loads(text)
        scope=doc["session"]["scope"]
        require(scene["synthetic_fixture"] and sha256(text.encode()).hexdigest()==scope["map_version"]
                and scope["provenance"]=="synthetic","Sai dữ liệu mô phỏng")
        layout(ax,scene)
        frames=doc["session"]["frames"]
        for j,name in enumerate(sorted({p["id"] for row in frames for p in row})):
            pos=np.array([next(([p["x"],p["y"]] for p in row if p["id"]==name),
                              [np.nan,np.nan]) for row in frames])
            ax.plot(pos[:,0],pos[:,1],c=["#6741ad","#175cc5",RED,NAVY][j%4],lw=2)
            start=pos[np.isfinite(pos[:,0])][0]
            ax.annotate(name,start,xytext=(0,6),textcoords="offset points",fontsize=8)
        ax.set_title(f"Cảnh {i} · {doc['summary']['observations']} quan sát",fontsize=11)
    save(fig,out,"mo-phong.png","Dữ liệu synthetic có sẵn liên kết nguồn. Chỉ kiểm đường dữ liệu, không tính chất lượng MTMC trên các cảnh này.")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("root","parent","shopmap","out"):
        p.add_argument(k,type=Path)
    args=p.parse_args()
    args.out.mkdir(exist_ok=False,parents=True)
    maps(args.shopmap,args.root,args.out)
    trajectories(args.root,args.parent,args.out)
