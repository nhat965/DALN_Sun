"""Đối chiếu khoảng cách mặt sàn. Không sửa tọa độ hoặc cấp quyền ghép quỹ đạo."""
from itertools import combinations
from math import dist, isfinite, sqrt
from statistics import mean


def scope_of(scene):
    return {**{k:scene[k] for k in ("store_id","map_version","calibration_version",
                                     "measurement_unit","provenance")},
            "frame_id":scene["coordinate_system"]["frame_id"]}


def number(x):
    if type(x) not in (int,float) or not isfinite(x) or abs(x)>1e6:
        raise ValueError("Đại lượng không hợp lệ")
    return float(x)


def span(rows):
    # Trị tuyệt đối sin góc giữa hai phương, bỏ qua chiều.
    if len(rows)<2 or max(abs(x[0]*y[1]-x[1]*y[0])
                          for x,y in combinations(rows,2)) < .5-1e-12:
        raise ValueError("Cần hai phương đo độc lập ở mỗi tập")


def check(scene, survey=None, *, enabled=False):
    if enabled is False:
        return None
    scope=scope_of(scene)
    if (enabled is not True or scene["coordinate_system"]["axes"]!="X_RIGHT_Y_BACK_Z_UP"
            or scope["frame_id"]!="shopmap:"+scope["map_version"]
            or scope["measurement_unit"]!="m" or scope["provenance"] not in ("synthetic","reconstructed")):
        raise ValueError("Sai hệ tọa độ")
    result=dict(scope=scope,scale_verified=False,physical_sync_verified=False,
                physical_accuracy=None,release=False,status="MISSING_REFERENCE")
    if survey is None:
        return result
    expected="synthetic" if scope["provenance"]=="synthetic" else "real"
    if (survey["scope"]!=scope or survey["measurement_source"]!=expected
            or survey["version"]!="survey-v1" or survey["unit"]!="m"):
        raise ValueError("Sai phạm vi, đơn vị hoặc nguồn đo")
    floor=scene["floor_geometry"]
    cameras={p["camera_id"] for p in scene["cameras"]}
    tolerance=number(survey["tolerance_m"])
    if tolerance<=0 or not 4<=len(survey["segments"])<=500:
        raise ValueError("Cần dung sai dương và ít nhất bốn đoạn")
    marks=set()
    points=set()
    parts={"fit":[],"check":[]}
    for row in survey["segments"]:
        ends=[]
        for end in (row["a"],row["b"]):
            name=end["id"]
            x,y=map(number,end["xy"])
            obs=end["views"]
            if (not isinstance(name,str) or not name.strip() or name.strip().casefold() in marks
                    or (x,y) in points or not 0<=x<=floor["width"] or not 0<=y<=floor["depth"]
                    or end["support"]!="observed" or not isinstance(obs,list)
                    or len(set(obs))<2 or not set(obs)<=cameras):
                raise ValueError("Mốc trùng, ngoài sàn hoặc thiếu hai góc quan sát")
            marks.add(name.strip().casefold())
            points.add((x,y))
            ends.append((x,y))
        length=dist(*ends)
        measured=number(row["distance_m"])
        err=number(row["error_m"])
        pick=number(row["map_length_error"])
        if (row["split"] not in parts or not 0<err<measured or not 0<pick<length
                or min(length-pick,measured-err)<1e-6):
            raise ValueError("Đoạn hoặc biên sai số không hợp lệ")
        ((x,y),(u,v))=ends
        parts[row["split"]].append(((u-x)/length,(v-y)/length,length,measured,err,pick))
    for rows in parts.values():
        span(rows)
    train=parts["fit"]
    scale=sum(d*m for _,_,d,m,_,_ in train)/sum(d*d for _,_,d,_,_,_ in train)
    low=max((m-e)/(d+p) for _,_,d,m,e,p in train)
    high=min((m+e)/(d-p) for _,_,d,m,e,p in train)
    if low>high:
        return dict(result,candidate_scale=None,fit_interval=None,status="INCONSISTENT_SCALE")
    # Nghiệm bình phương tối thiểu có ràng buộc một chiều trên tập khả thi.
    scale=min(high,max(low,scale))
    result.update(candidate_scale=scale,fit_interval=[low,high])
    for split,rows in parts.items():
        residuals=[scale*d-m for _,_,d,m,_,_ in rows]
        # Biên bảo thủ theo sai số chiều dài đã khai, không phải khoảng tin cậy thống kê.
        limits=[max(abs(low*(d-p)-(m+e)),abs(high*(d+p)-(m-e))) for _,_,d,m,e,p in rows]
        result[split]=dict(n=len(rows),residuals_m=residuals,worst_bound_m=max(limits),
                           mae_m=mean(map(abs,residuals)),rmse_m=sqrt(mean(v*v for v in residuals)),
                           before_mae_m=mean(abs(d-m) for _,_,d,m,_,_ in rows))
    okay=all(result[k]["worst_bound_m"]<=tolerance for k in parts)
    return dict(result,tolerance_m=tolerance,status="REVIEW_ONLY" if okay else "OUTSIDE_TOLERANCE")
