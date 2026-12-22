"""Bằng chứng theo camera trong một lần phát lại, không phụ thuộc nhãn."""
from math import isfinite

from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection


def ordered(rig, local, length):
    if (not rig or set(rig)!=set(local) or type(length) is not int or length<=0
            or any(type(c) is not int or c<1 or len(local[c])!=length for c in rig)):
        raise ValueError("Lệch camera hoặc dòng thời gian")
    for c in rig:
        for row in local[c]:
            keys = [p[0] for p in row]
            if len(set(keys))!=len(keys) or any(type(k) is not str or not k for k in keys):
                raise ValueError("Khóa cục bộ không hợp lệ hoặc trùng")
    # market_neural.observations ghép hai từ điển theo thứ tự duyệt.
    return {c:local[c] for c in rig}


def replay_camera(packets, expected, hz):
    """Giữ chỉ số hộp đầu vào trước lọc. So lại từng quyết định với bản đã lưu."""
    tracker = ByteTrack(ByteTrackConfig(new_track_threshold=.45, match_threshold=.85,
                                      nominal_frame_rate=float(hz)))
    states = []
    for t,((tick,boxes),control) in enumerate(zip(packets,expected,strict=True)):
        if type(tick) is not int or t!=tick:
            raise ValueError("Lặp, đảo hoặc thiếu khung")
        index, detections, links, records = {}, [], {}, []
        for j,row in enumerate(boxes):
            l,y,r,b,score=map(float,row)
            if not all(map(isfinite,(l,y,r,b,score))) or not (l<r and y<b and 0<=score<=1):
                raise ValueError("Hộp không hợp lệ")
            if score>=.1:
                k=f"{t}:{len(detections)}"
                index[k]=j
                detections.append(Detection(k,(l,y,r,b),score))
        observed = []
        for item in tracker.update(t,detections):
            k=item.detection_id
            identity=str(item.local_track_id)
            if item.observation_status=="OBSERVED":
                if k not in index or k in links:
                    raise ValueError("Hộp không tồn tại hoặc bị dùng lại")
                j=index[k]
                links[k]=identity
                if item.state=="ACTIVE":
                    observed.append([identity,*map(float,boxes[j][:4]),float(item.score)])
            elif item.observation_status=="PREDICTED" and k is None:
                j=None
            else:
                raise ValueError("Nguồn dự đoán không được nhận detection")
            records.append([identity,j,item.state,item.observation_status,bool(item.reactivated)])
        if observed!=control:
            raise ValueError(f"Sai khớp detection và track tại khung {t}")
        states.append(dict(count=len(boxes),eligible=list(index.values()),tracks=records))
    return states


def membership(groups, available):
    used={}
    for i,g in enumerate(groups):
        if not g["sources"]:
            raise ValueError("Nhóm rỗng")
        cameras=set()
        for c,k in g["sources"]:
            if c in cameras or (c,k) in used or (c,k) not in available:
                raise ValueError("Thiếu nguồn, dùng lại hoặc trùng camera trong nhóm")
            cameras.add(c)
            used[c,k]=i
    return used


def split_check(parts):
    """Một recording và mọi biến thể của nó chỉ được dùng cho một tập."""
    assigned={}
    for name, sessions in parts.items():
        if name not in ("development","validation","held_out","retrospective"):
            raise ValueError("Sai tên tập")
        for record in sessions:
            if (not isinstance(record,str) or not record.strip() or record!=record.strip()
                    or record in assigned):
                raise ValueError("Phiên trống hoặc rò rỉ giữa các tập")
            assigned[record]=name
    return assigned
