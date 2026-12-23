"""Báo cáo tiếng Việt từ các bảng kiểm chứng đã niêm phong. Chỉ dùng số tổng hợp."""
import argparse
from io import BytesIO
import os
from pathlib import Path
import sys

from . import runtime,transfer_validate as validation,transfer_audit as audit,transfer_window_report as windows

NAVY,GRAY,TEAL,RED = "#112B40","#415B6A","#006E65","#A44229"
LIGHT,LINE,PAPER = "#EBF4F3","#CBD9DD","#F4F7F8"
BLUE = "#335F93"
W,H = 595,842
L,R = 37,558
ARMS = ("duel","K01R","K14R","K19")


def pct(v):
    return f"{100*float(v):.2f}".replace(".",",")


def num(v,sign=False):
    n = int(v)
    return ("+" if sign and n>0 else "")+f"{n:,}".replace(",",".")


def load(folder,pin):
    validation.validate(folder,pin)
    data = audit.load(folder,validation.identity.BASE)
    for name,sha in (*validation.EVIDENCE[1:],(validation.chain.EVIDENCE,pin)):
        data.update(windows.load_csv(folder,runtime.verify(folder/name,sha)))
    return data


def build(tables,fonts):
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.lib.colors import HexColor
    from reportlab.pdfgen.canvas import Canvas
    for name,file in (("S","segoeui.ttf"),("B","segoeuib.ttf")):
        pdfmetrics.registerFont(TTFont(name,str(fonts/file)))
    stream = BytesIO()
    c = Canvas(stream,pagesize=(W,H),invariant=True,pageCompression=1)
    c.setTitle("SmartStore | Kiểm chứng giữ ID trên nhiều bộ dữ liệu")
    c.setAuthor("SmartStore")
    c.setSubject("G04 Duel và Core 2.0, ngày 23/12/2026")
    c.setCreator("SmartStore - Báo cáo kiểm chứng")
    def pick(table,**keys):
        return audit.only(tables[table],**keys)

    def rect(x,y,w,h,color):
        c.setFillColor(HexColor(color))
        c.rect(x,H-y-h,w,h,stroke=0,fill=1)

    def text(x,y,s,z=10.6,color=NAVY,bold=False,end=False,limit=None):
        f = "B" if bold else "S"
        s = str(s)
        width = pdfmetrics.stringWidth(s,f,z)
        x0 = x-width if end else x
        audit.check(x0>=L-.6 and x0+width<=R+.6 and (limit is None or width<=limit) and 20<y<H-15,
                    f"Nội dung ra ngoài ô tại {y}, rộng {width:.1f} / {limit} - {s}")
        c.setFillColor(HexColor(color))
        c.setFont(f,z)
        c.drawString(x0,H-y,s)

    def para(y,s,*,x=L,z=10.8,color=GRAY,width=R-L,lines=4,step=15):
        group = []
        for w in s.split():
            if not group or pdfmetrics.stringWidth(group[-1]+" "+w,"S",z)>width:
                group.append(w)
            else:
                group[-1] += " "+w
        audit.check(len(group)<=lines,f"Đoạn quá cao, {len(group)} dòng tại {y} - {s[:30]}")
        for i,ln in enumerate(group):
            text(x,y+step*i,ln,z,color,limit=width)

    def page(number,section,title,lead):
        c.bookmarkPage("p"+str(number))
        c.addOutlineEntry(section,"p"+str(number),level=0)
        rect(0,0,W,6,TEAL)
        text(L,37,"SMARTSTORE     /     "+section.upper(),9.2,TEAL,True)
        text(R,37,"23.12.2026     •     NGHIÊN CỨU NỘI BỘ",8.8,GRAY,True,True)
        text(L,81,title,23,NAVY,True)
        para(107,lead,lines=3)
        rect(L,792,R-L,.8,LINE)
        text(L,812,"CORE 2.0     /     Kiểm chứng hồi cứu     •     Không dùng để nhận diện cá nhân",8.4,GRAY)
        text(R,812,f"{number:02d}   /   04",9,TEAL,True,True)

    def table(y,heads,ends,items,*,h=22,z=10,tones=None):
        audit.check(len(ends)==len(heads) and ends[-1]==R,"Sai độ rộng bảng")
        for i,values in enumerate([heads,*items]):
            audit.check(len(values)==len(heads),"Thiếu cột")
            yy = y+h*i
            if i==0 or i%2==0:
                rect(L,yy,R-L,h,LIGHT if not i else PAPER)
            for j,v in enumerate(values):
                tone = GRAY if i==0 else (tones or {}).get((i-1,j),NAVY)
                text(ends[j]-7 if j else L+7,yy+h*.5+3.5,v,min(z,9) if not i else z,
                     tone,i==0 or j==0 or tone!=NAVY,j>0,ends[j]-(ends[j-1] if j else L)-10)
        rect(L,y+h*(len(items)+1),R-L,.6,LINE)

    def section(y,title):
        text(L,y,title,14,NAVY,True)

    def note(y,title,s,ht=76):
        rect(L,y,R-L,ht,LIGHT)
        rect(L,y,3,ht,TEAL)
        text(L+14,y+19,title,11,TEAL,True)
        para(y+38,s,x=L+14,z=10.3,width=R-L-28,lines=3,step=14)

    page(1,"Kết luận","Core 2.0 chưa vượt Duel một cách ổn định",
         "Giữ Core 1.0 trong vận hành. K14R và K19 cải thiện rõ trên Retail 1 nhưng chưa đủ tin cậy ở nơi khác. Chưa có phiên bản nghiên cứu nào đạt đầy đủ tiêu chí để nâng cấp.")
    section(163,"So sánh trên cùng đầu vào của từng bộ")
    summary = []
    for name,k in (("Retail 1 · phát triển","64am-retail_1"),("WILDTRACK · 7 góc","full"),
                   ("CITIC-MTMC · 2 góc","CITIC-Y9"),("CAVIAR · 11 clip","video")):
        cells = [name]
        for a,b in zip(ARMS,("duel","control","stable","handover"),strict=True):
            if k=="video":
                r = pick("CAVIAR_GROUPS",group="toàn bộ",arm=a)
            elif k=="64am-retail_1":
                r = pick("EXPERIMENT_RESULTS",session=k,arm=b)
            else:
                r = pick("EXTERNAL_RESULTS",session=k,arm=a)
            cells.append(pct(r.get("spatialIDF1") or r["IDF1"])+" / "+num(r.get("switches") or r["IDSW"]))
        summary.append(cells)
    table(179,("Nguồn","G04 Duel","K01R","K14R","K19"),(176,269,363,460,R),summary,h=26,z=10.2)
    para(330,"Mỗi ô ghi điểm (%) / số đổi ID. Ba hàng đầu dùng Spatial IDF1 và đổi liền mốc trên sàn. CAVIAR dùng IDF1 hộp và đổi BOX-T, gồm cả gián đoạn. K01R trực tuyến. K14R và K19 ngoại tuyến. Không cộng điểm các bộ.",z=10.1,lines=3,step=14)
    section(395,"WILDTRACK  /  Số đoạn giữ đúng ID trong 10 giây")
    para(417,"Các thanh dùng cùng thang từ 0 đến 449 cửa sổ có nhãn. Trong đó K14R và K19 đều giữ đúng ID ít hơn Duel 39 lần.",lines=2)
    for i,(a,label,color) in enumerate((("duel","G04 Duel",NAVY),("K14R","K14R",TEAL),("K19","K19",BLUE))):
        r = pick("EXTERNAL_RESULTS",session="full",arm=a)
        y = 461+27*i
        text(L,y,label,10.5,color,True)
        rect(128,y-9,331,10,PAPER)
        rect(128,y-9,331*int(r["complete"])/int(r["trials"]),10,color)
        text(R,y,r["complete"]+" / "+r["trials"],11,color,True,True)
    section(558,"Vì sao chưa thể đổi mô hình?")
    para(581,"WILDTRACK có 313 quỹ đạo. So với Duel, K14R mất 454 mốc đúng ID, trong đó 444 do một người bị chia ra nhiều mã. Khi bỏ riêng từng camera, K14R vẫn kém Duel ở cả bảy phép thử.",lines=3)
    para(641,"CITIC có hai quỹ đạo. K14R tăng 186 mốc đúng ID trên quỹ đạo đầu, giảm 10 trên quỹ đạo còn lại. Số vị trí bỏ sót tăng từ 215 lên 228. Dữ liệu chưa xác nhận đồng bộ vật lý.",lines=3)
    note(697,"Tác động đến cửa hàng","Không dùng số mã để đếm khách hoặc phân ca. Tách một khách thành nhiều mã có thể làm tăng số lượt qua kệ. Gộp hai người làm sai thời gian dừng tại khu vực.")
    c.showPage()

    page(2,"15 video thực tế","K19 có lợi trên một số video bán lẻ",
         "11 video CAVIAR có 7.685 khung chấm được trong 7.689 khung. Điểm IDF1 gộp tăng 2,86 điểm phần trăm. Trên bốn MP4 cửa hàng, chưa có nhãn chuẩn để tính IDF1.")
    section(162,"CAVIAR  /  IDF1 hộp (%) và số đổi BOX-T")
    clips = sorted(r["session"] for r in tables["EXTERNAL_RESULTS"]
                   if r["metric"]=="IDF1 hộp" and r["arm"]=="duel")
    items,tones = [],{}
    for i,key in enumerate(clips):
        d,m,k = [pick("EXTERNAL_RESULTS",session=key,arm=a) for a in ("duel","K14R","K19")]
        items.append((key,num(d["scoredFrames"]),pct(d["IDF1"]),pct(m["IDF1"]),pct(k["IDF1"]),
                      d["IDSW"]+" / "+k["IDSW"]))
        if d["IDF1"]!=k["IDF1"]:
            tones[i,4] = TEAL if float(k["IDF1"])>float(d["IDF1"]) else RED
    table(177,("Phiên","Khung","Duel","K14R","K19","Đổi Duel / K19"),(220,280,339,397,456,R),
          items,tones=tones,h=20.4,z=9.7)
    para(443,"K19 tăng IDF1 ở 5 clip, giảm ở 1 clip và hòa ở 5 clip. Riêng ShopAssistant1front tăng điểm nhưng số đổi gần gấp đôi. Các góc cùng cảnh không phải phiên độc lập.",z=10.1,lines=2,step=14)
    section(500,"Bốn MP4  /  Số cặp khớp phiếu khi giữ nguyên luồng")
    items = []
    for i in range(1,5):
        d,m,k = [pick("RETAIL_PARTIAL_LOSS",session=f"retail-{i}",scenario="clean",arm=a)
                 for a in ("duel","K14R","K19")]
        items.append((f"retail {i}.mp4",num(d["ticks"]),d["visible"],d["agrees"],m["agrees"],k["agrees"],d["unknown"]))
    table(517,("Video","Khung","Đích rõ","Duel","K14R","K19","Chưa rõ"),(148,220,289,353,418,475,R),
          items,h=21,z=10)
    para(645,"64 đoạn, mỗi đoạn 3 giây. Trong 340 hộp đầu, 244 có đích rõ, 82 chưa rõ và 14 không có đích. Khớp phiếu lần lượt 234, 232 và 229 cặp. Một lượt đọc bằng mô hình thị giác, ẩn tên nhánh, chỉ kiểm hai đầu đoạn.",lines=3,z=10.2,step=14)
    note(702,"Thử mất tín hiệu vượt thời hạn ByteTrack một khung","Duel mất liên tục ở toàn bộ 231 cặp còn đủ nguồn. K19 khớp 213, nối sang hộp khác ở 7 cặp và đứt 11 cặp. Phép ngắt này mô phỏng mất đầu vào, chưa mô tả che khuất thật.")
    c.showPage()

    page(3,"Phân tích WILDTRACK","Điểm chân ảnh hưởng đến phân nhóm",
         "Đây là thí nghiệm dùng nhãn để tìm nguyên nhân. 18.384 quan sát được thay một hoặc hai thành phần vị trí bằng nhãn. Tất cả 25.776 quan sát chiếu được vẫn đi vào xử lý, kể cả nguồn thiếu nhãn hộp.")
    section(161,"Sai số chiếu P90 theo camera")
    para(183,"Đơn vị mét theo hệ tọa độ của bộ dữ liệu. P90 là ngưỡng chứa 90% sai số nhỏ nhất. Cột ngang chỉ thay tâm ngang, cột đáy chỉ thay tung độ đáy của hộp.",z=10.3,lines=2)
    items = []
    for i in range(1,8):
        group = [pick("WILD_FOOTPOINT_ORACLE",camera=str(i),axis=a,rule="full")
                 for a in ("original","horizontal","vertical","both")]
        items.append(("C"+str(i),num(group[0]["common"]),*(f"{float(r['p90']):.3f}".replace(".",",") for r in group)))
    table(219,("Góc","Số nguồn","Gốc","Ngang","Đáy","Cả hai"),(116,216,300,385,470,R),
          items,h=20,z=10,tones={(i,4):TEAL for i in range(7)})
    section(416,"Kết quả chẩn đoán khi chạy lại toàn chuỗi")
    items = []
    for a,name in (("duel","Duel"),("K14R","K14R")):
        for axis,label in (("original","gốc"),("horizontal","ngang"),("vertical","đáy"),("both","cả hai")):
            r = pick("WILD_FOOTPOINT_CHAIN",axis=axis,arm=a)
            items.append((name+" / "+label,pct(r["idf1"]),num(r["switches"]),num(r["alreadyHit"]),
                          num(r["fn"]),num(r["minorityRows"])))
    table(432,("Điều kiện","Spatial IDF1 %","Đổi liền","Điểm dư¹","Bỏ sót","Mốc lẫn"),
          (161,260,333,411,482,R),items,h=20.2,z=9.9)
    para(636,"¹ Điểm dư có phiếu hộp của đúng một người đã được điểm khác khớp. Khi thay đáy, Duel còn 98 điểm dư loại này, K14R còn 1.040. Vẫn có lỗi chọn thành viên và giữ mã dù đã giảm sai số hình học.",z=10.2,lines=3,step=14)
    note(698,"Giới hạn của phép đối chứng","Hộp và tọa độ sàn tham chiếu có thể phụ thuộc nhau. Chưa có ước lượng chân tự động đạt các điểm trên. Không suy ra sai số thực địa hoặc dùng hiệu chuẩn này cho cửa hàng khác.")
    c.showPage()

    page(4,"Đánh đổi khi phục hồi","Nối được lâu hơn vẫn có thể nối nhầm",
         "K19 giảm số lần đổi trên cả hai cảnh MOT17 nhưng giảm cả IDF1 lẫn HOTA. Khi hai người bị nối thành một mã dài, số lần đổi có thể ít đi dù nhiều mốc bị gán sai.")
    section(158,"Kiểm tra bằng TrackEval trên video một camera")
    para(181,"Từng ô là Duel / K19. MOT17 dùng nhãn pedestrian. Hai nguồn detector A và C của MOT20-03 cùng 500 khung đầu, có mặt nạ đánh giá riêng.",lines=2,z=10.2)
    items = []
    for k,s in (("MOT17-04-DPM","MOT17-04"),("MOT17-11-DPM","MOT17-11"),("A","MOT20-03 A"),("C","MOT20-03 C")):
        branch = len(k)==1
        pair = [pick("MOT20_DETECTORS",source=k,arm=a) if branch else pick("MOT17_ACTIVE",session=k,arm=a)
                for a in ("duel","K19")]
        def cell(name,fmt):
            return " / ".join(fmt(r[("te_" if branch else "")+name]) for r in pair)
        items.append((s,cell("IDF1",pct),cell("HOTA",pct),cell("IDSW",num),cell("Frag",num)))
    table(217,("Cảnh","IDF1 (%)","HOTA (%)","Đổi CLEAR","Phân mảnh"),(142,259,375,466,R),items,h=23,z=10)
    section(371,"Thành phần thay đổi số mốc đúng ID so với Duel")
    para(394,"Số dương là mốc thu hồi, số âm là mốc mất thêm. Ba phần cộng lại bằng thay đổi IDTP sau khi ghép một đối một trên từng phiên. Không cộng điểm giữa các bộ.",lines=2,z=10.2)
    comparison = []
    names = (("WILDTRACK","K14R","WILDTRACK / K14R"),("WILDTRACK","K19","WILDTRACK / K19"),
             ("CITIC-Y9","K19","CITIC / K19"),("CAVIAR","K19","CAVIAR / K19"),
             ("MOT17-04-DPM","K19","MOT17-04 / K19"),("MOT17-11-DPM","K19","MOT17-11 / K19"),
             ("MOT20-A","K19","MOT20-03 A / K19"),("MOT20-C","K19","MOT20-03 C / K19"))
    for key,a,name in names:
        group = [r for r in tables["ID_LOSS_CONTRASTS"] if r["parent"]=="duel" and r["arm"]==a and
                 (r["session"]==key or (key=="CAVIAR" and r["session"] in clips))]
        audit.check(len(group)==(11 if key=="CAVIAR" else 1),"Thiếu tập phân rã")
        comparison.append((name,*(num(sum(int(r[k]) for r in group),True) for k in
                           ("saved_unsupported","saved_scattered","saved_competing","deltaIDTP"))))
    table(431,("Tập / nhánh","Hỗ trợ","Phân tán","Tranh mã","Chênh IDTP"),(202,280,367,458,R),
          comparison,h=19.5,z=9.8,tones={(i,4):TEAL if int(r[4].replace(".",""))>0 else RED
                                         for i,r in enumerate(comparison)})
    para(631,"Thiếu hỗ trợ là mốc không có cặp đủ điều kiện. Phân tán xảy ra khi một người dùng nhiều mã. Tranh mã là phần mất thêm khi nhiều người cùng cần một mã. Trên MOT17-04, K19 thu hồi 578 mốc nhưng mất 2.389 vì tranh mã.",z=10.1,lines=3,step=14)
    section(702,"Hướng ưu tiên")
    para(723,"Kiểm điểm chân và phân nhóm trước Fusion, sau đó chặn nối mâu thuẫn trên dữ liệu phát triển. Kiểm lại trên phiên độc lập có nhãn. Giữ Site03 ở chế độ xem bản đồ.",lines=2,z=10.2)
    text(L,773,"Đối chiếu tại FINAL_REPORT.md, EXTERNAL_STRESS_RESULTS.md, EXPERIMENT_LOG.md.",8.7,GRAY)
    c.showPage()
    c.save()
    return stream.getvalue()


def save(folder,pin,out,fonts):
    allowed = (runtime.ROOT/".cache",runtime.ROOT/"output/pdf")
    audit.check(out.suffix==".pdf" and any(out.resolve().is_relative_to(p.resolve()) for p in allowed),
                "Chỉ xuất trong cache hoặc output/pdf")
    path = runtime.ROOT/".tools/ss-report-pdf"
    if path.is_dir():
        sys.path.insert(0,str(path))
    raw = build(load(folder,pin),fonts)
    out.parent.mkdir(parents=True,exist_ok=True)
    with out.open("xb") as f:
        f.write(raw)
    print(runtime.pin(out))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("pin",help="Băm EXT_CHAIN_EVIDENCE.json")
    parser.add_argument("out",type=Path)
    parser.add_argument("--fonts",type=Path,default=Path(os.environ.get("WINDIR","."))/"Fonts")
    save(**vars(parser.parse_args()))
