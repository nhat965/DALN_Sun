"""M10 · Gợi ý kiểm tra vật thể khi thiếu nguồn điểm, không sửa sàn hoặc loại quan sát."""
from hashlib import sha256
import json


def review(payload, expected_sha, site, version, calibration, absent, *, enabled=False, mode="source"):
    if enabled is False:
        return None
    if enabled is not True or mode not in ("source","all_support"):
        raise ValueError("Sai chế độ quan sát")
    if not isinstance(payload,bytes) or sha256(payload).hexdigest()!=expected_sha:
        raise ValueError("Khác bằng chứng nguồn")
    doc=json.loads(payload)
    if (doc["experiment"]!="M08" or doc["site"]!=site or doc["status"]!="MAP_ONLY"
            or doc["provenance"]!="reconstructed" or doc["frameId"]!="shopmap:"+version
            or doc["sceneCalibration"]!=calibration or not site or not calibration or not version
            or doc["protocol"]["fixedFloor"] is not True or doc["scaleVerified"] is not False):
        raise ValueError("Khác cửa hàng, hiệu chuẩn hoặc hệ tọa độ")
    data=doc["results"]
    cameras={r["omittedCamera"] for r in data["leaveOneOut"]}
    if (not isinstance(absent,(list,tuple)) or len(set(absent))!=len(absent)
            or not set(absent)<cameras or len(cameras)!=len(data["leaveOneOut"])
            or len(cameras)!=data["cameraCount"] or len(data["objects"])!=data["objectCount"]):
        raise ValueError("Sai hoặc thiếu nguồn quan sát")
    seen=set()
    items=[]
    for obj in data["objects"]:
        key=obj["id"]
        checks=obj["byOmittedCamera"]
        views=set(obj["views"])
        if (not key or key in seen or checks.keys()!=cameras or not views or not views<=cameras
                or len(views)!=len(obj["views"])):
            raise ValueError("Sai liên kết vật thể")
        seen.add(key)
        failed=sorted(c for c in absent if checks[c] is None)
        all_missing=views<=set(absent)
        if failed or mode=="all_support" and all_missing:
            items.append(dict(objectId=key,kind=obj["kind"],criticalAbsent=failed,
                              noSupportingSource=all_missing))
    return dict(site=site,frameId=doc["frameId"],calibration=calibration,absent=list(absent),
                status="MAP_ONLY",forReview=items,physicalAccuracy=None,affectsTracking=False,
                missingSourceCount=len(absent),independentValidation=False,
                interpretation="Chỉ kiểm tra độ bền nội bộ. Không xác nhận vật thể biến mất.")
