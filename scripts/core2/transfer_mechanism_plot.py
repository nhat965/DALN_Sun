"""Biểu đồ từ dữ liệu tổng hợp đã kiểm chứng. Không mở ảnh hay video của khách."""
import argparse
from functools import lru_cache
from pathlib import Path

from . import runtime,transfer_check as qa, transfer_plot as base, transfer_window_report as windows
from . import transfer_chain_report as chain,transfer_id_report as identity,transfer_mechanism_report as mech

NAVY,MUTED,TEAL,RED = base.NAVY,base.MUTED,base.TEAL,base.ORANGE
GRID,FAINT,WHITE = base.GRID,"#EFF4F6",base.WHITE
PURPLE,BLUE = base.PURPLE,base.BLUE
DIMS = (1560,1300)


def source(folder):
    identity.verify(folder,chain.PARENT)
    mech.verify(folder,identity.PARENT)
    data = {}
    for file,pin in ((windows.EVIDENCE,mech.PARENT),(mech.EVIDENCE,identity.PARENT),
                     (identity.EVIDENCE,chain.PARENT)):
        data.update(windows.load_csv(folder,runtime.verify(folder/file,pin)))
    return data


def signed(value):
    return ("+" if value>0 else "−" if value<0 else "")+base.number(abs(value))


def count(rows,arm,test,field):
    selected = [r for r in rows if r["arm"]==arm and r["scenario"]==test]
    qa.check(len(selected)==4 and sum(int(r["visible"]) for r in selected)==244,"Thiếu video")
    return sum(int(r[field]) for r in selected)


def render(folder,out,font="segoeui.ttf",bold="segoeuib.ttf"):
    runtime.bootstrap()
    from PIL import Image,ImageDraw,ImageFont
    qa.check(out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()) and out.suffix==".png",
             "Chỉ xuất ảnh vào cache")
    data = source(folder)
    one = windows.stress.audit.only
    fac = 2
    im = Image.new("RGB",tuple(n*fac for n in DIMS),WHITE)
    draw = ImageDraw.Draw(im)

    @lru_cache(maxsize=None)
    def face(size,strong):
        return ImageFont.truetype(bold if strong else font,int(size*fac))

    def label(x,y,v,size=20,color=NAVY,strong=False,anchor="lm",limit=None):
        f = face(size,strong)
        b = draw.textbbox((x*fac,y*fac),str(v),font=f,anchor=anchor)
        qa.check(0<=b[0]<b[2]<=im.width and 0<=b[1]<b[3]<=im.height and
                 (limit is None or b[2]-b[0]<=limit*fac),"Nhãn ngoài ô "+str(v))
        draw.text((x*fac,y*fac),str(v),font=f,fill=color,anchor=anchor)

    def rect(x,y,w,h,c):
        if w>0:
            draw.rectangle(tuple(fac*z for z in (x,y,x+w,y+h)),fill=c)

    def dot(x,y,c):
        draw.ellipse(tuple(fac*z for z in (x-6,y-6,x+6,y+6)),fill=c)

    rect(0,0,1560,9,TEAL)
    label(52,49,"SMARTSTORE    /    KIỂM TRA KHẢ NĂNG GIỮ DANH TÍNH    •    23.12.2026",18,TEAL,True)
    label(52,105,"Ít lần đổi ID hơn vẫn có thể bám sai người lâu hơn",42,NAVY,True)
    label(52,158,"K19 dùng dữ liệu tương lai. Trên hai cảnh MOT17, số lần đổi giảm nhưng IDF1 và HOTA đều thấp hơn G04 Duel.",22,MUTED)
    label(52,223,"01    Đánh giá theo hộp trên từng cảnh",25,NAVY,True)
    label(1504,223,"G04 Duel   →   K19 ngoại tuyến",20,TEAL,True,"rm")
    rect(52,254,1454,45,FAINT)
    for x,name in ((69,"Cảnh"),(469,"Đổi ID CLEAR"),(760,"IDF1 (%)"),(1052,"HOTA (%)"),(1265,"Chênh IDTP"),(1486,"Tăng / giảm¹")):
        label(x,276,name,18,MUTED,True,"lm" if x==69 else "rm")
    for i,(key,name) in enumerate((("MOT17-04-DPM","MOT17-04"),("MOT17-11-DPM","MOT17-11"),
                                   ("MOT20-A","MOT20-03   •   A"),("MOT20-C","MOT20-03   •   C"))):
        def get(a):
            return (one(data["MOT17_ACTIVE"],arm=a,session=key) if i<2 else
                    one(data["MOT20_DETECTORS"],arm=a,source=key[-1]))
        pair = [get(a) for a in ("duel","K19")]
        d = one(data["ID_LOSS_CONTRASTS"],session=key,parent="duel",arm="K19")
        y = 328+i*54
        label(69,y,name,20,NAVY,True)
        for x,k in ((469,"IDSW"),(760,"IDF1"),(1052,"HOTA")):
            p = [float(r[("" if i<2 else "te_")+k]) for r in pair]
            text = [str(int(v)) if k=="IDSW" else f"{100*v:.2f}".replace(".",",") for v in p]
            good = p[1]<p[0] if k=="IDSW" else p[1]>p[0]
            label(x,y,"  →  ".join(text),22,TEAL if good else RED,True,"rm")
        label(1265,y,signed(int(d["deltaIDTP"])),22,RED,True,"rm")
        label(1486,y,d["improved"]+"  /  "+d["worse"],21,NAVY,True,"rm")
        rect(52,y+26,1454,1,GRID)
    label(52,551,"¹ Số quỹ đạo tăng / giảm IDTP, bỏ qua trường hợp hòa. A và C dùng hai đầu vào detector trên cùng 500 khung MOT20-03.",19,MUTED)
    rect(52,581,1454,2,GRID)
    label(52,628,"02    Mất tín hiệu trên 4 MP4 cửa hàng",25,NAVY,True)
    label(52,667,"Số cặp khớp theo phiếu trong 244 cặp có đích rõ",19,MUTED)
    rect(784,612,2,536,GRID)
    label(827,628,"03    Sai số chiếu trên WILDTRACK",25,NAVY,True)
    label(827,667,"P90 theo góc, tính trên cùng 18.384 điểm chân",19,MUTED)
    for x,title in ((54,"Bỏ hộp"),(479,"Duel"),(586,"K19"),(745,"Khác đích²")):
        label(x,722,title,18,MUTED,True,"lm" if x==54 else "rm")
    for i,(test,title) in enumerate((("clean","Không bỏ"),("below","B − 1"),("at","B"),("above","B + 1"),
                                     ("left","B + 1 trái"),("right","B + 1 phải"))):
        rows = data["RETAIL_EXPIRY" if i<4 else "RETAIL_PARTIAL_LOSS"]
        y = 777+51*i
        label(54,y,title,20,NAVY,True)
        for j,(a,color) in enumerate((("duel",NAVY),("K19",PURPLE))):
            v = count(rows,a,test,"agrees")
            rect(195,y-10+13*j,200,8,FAINT)
            rect(195,y-10+13*j,v*200/244,8,color)
            label((479,586)[j],y,v,21,color,True,"rm")
        label(745,y,"  /  ".join(str(count(rows,a,test,"other")) for a in ("duel","K19")),20,RED,True,"rm")
    label(54,1093,"B là số khung trống ByteTrack còn giữ mã cục bộ.",18,MUTED)
    label(54,1125,"² Nối sang hộp khác theo phiếu, lần lượt Duel / K19.",18,MUTED)
    for x,t,c in ((828,"Góc",MUTED),(1256,"Gốc",RED),(1390,"Ngang",BLUE),(1504,"Đáy",TEAL)):
        label(x,722,t,18,c,True,"lm" if x==828 else "rm")
    for i in range(7):
        y = 775+44*i
        label(829,y,"C"+str(i+1),20,NAVY,True)
        p = [float(one(data["WILD_FOOTPOINT_ORACLE"],camera=str(i+1),rule="full",axis=a)["p90"])
             for a in ("original","horizontal","vertical")]
        qa.check(0<=min(p)<=max(p)<=1,"Trục sai số cần nới")
        rect(902,y-1,254,2,GRID)
        rect(902+min(p)*254,y-2,(max(p)-min(p))*254,4,"#879EAA")
        for j,c in enumerate((RED,BLUE,TEAL)):
            if j!=1:
                dot(902+254*p[j],y,c)
            label((1256,1390,1504)[j],y,f"{p[j]:.3f}".replace(".",","),20,c,True,"rm")
    label(829,1093,"Thang 0–1 m. Chấm đỏ là gốc, xanh là thay đáy.",18,MUTED)
    label(829,1125,"Ngang và đáy dùng nhãn tham chiếu, chỉ để chẩn đoán.",18,MUTED)
    rect(52,1172,1454,2,GRID)
    label(52,1211,"MP4 chưa có nhãn chuẩn. Phiếu so sánh hai đầu đoạn 3 giây, chưa xác nhận mọi khung ở giữa. Không tính IDF1 cho MP4.",19,MUTED)
    label(52,1253,"D19, D21, D22, D24–26    /    Đánh giá hồi cứu    •    Giữ Core 1.0 trong vận hành",18,TEAL,True)
    out.parent.mkdir(parents=True,exist_ok=True)
    with out.open("xb") as f:
        im.resize(DIMS,Image.Resampling.LANCZOS).save(f,format="PNG")
    print(runtime.pin(out))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--font",default="segoeui.ttf")
    parser.add_argument("--bold",default="segoeuib.ttf")
    render(**vars(parser.parse_args()))
