"""Fit the visible cream armchair envelope from one calibrated stereo rig."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

import cv2
import numpy as np


CAMERA = "C0001055_v4"
FRAME = 45
# Image-space construction, marked on native frame 45. Front panel corners
# lie above the floor; this experiment does not assert foot/leg contacts.
MARKS = {
    "back-upper-left": [[483,330],[427,349]],
    "back-upper-right": [[581,332],[524,352]],
    "front-panel-lower-left": [[475,488],[421,505]],
    "front-panel-lower-right": [[576,495],[520,508]],
}


def read(path):
    return json.loads(path.read_bytes())


def main():
    parser=argparse.ArgumentParser()
    for name in ("repo","handoff","recovery","out"):
        parser.add_argument(name,type=Path)
    args=parser.parse_args()
    sys.path.insert(0,str(args.repo))
    from packages.calibration.camera_models import CameraModelError, Polynomial8Model
    from packages.calibration.verification import _sensor1_from_sensor0, world_ray_from_encoded_pixel
    from packages.spatial_foundation.recovery_camera import Camera, SCALE

    args.out.mkdir(parents=True,exist_ok=True)
    contract=read(args.handoff/"geometry/site03-calibration-contract.json")
    row=next(x for x in contract["calibrations"] if x["camera_id"]==CAMERA)["payload"]
    camera=Camera(contract,CAMERA)
    models=[camera.model,Polynomial8Model.from_publisher_json(row["sensor1"])]
    poses=[camera.pose,_sensor1_from_sensor0(row).then(camera.pose)]
    sources={}
    photos=[]
    for i in (0,1):
        path=f"camera/camera-frames/{CAMERA}-sensor{i}-f{FRAME:06d}.png"
        image=(args.recovery/path).read_bytes()
        sources[str(i)]={"relativeRecoveryPath":path,"sha256":sha256(image).hexdigest(),"frame":FRAME,"pts":FRAME*1024,
                         "camera":CAMERA,"sensor":i,"provenance":"real"}
        photos.append(cv2.imdecode(np.frombuffer(image,np.uint8),cv2.IMREAD_COLOR))

    def project(world,sensor):
        try:
            pose=poses[sensor].inverse()
            return models[sensor].project(pose.transform_point(world))/SCALE
        except CameraModelError:
            return None

    def triangulate(pixels):
        rays=[world_ray_from_encoded_pixel(contract,CAMERA,[uv[0]+i*896,uv[1]]) for i,uv in enumerate(pixels)]
        if any(r["status"]!="VALID_RAY" for r in rays):
            return {"status":"INVALID_CALIBRATED_RAYS","pixels":pixels}
        origin,direction=map(np.asarray,zip(*[(r["origin_world"],r["direction_world"]) for r in rays],strict=True))
        distances=np.linalg.lstsq(np.column_stack((direction[0],-direction[1])),origin[1]-origin[0],rcond=None)[0]
        points=origin+distances[:,None]*direction
        world=np.mean(points,axis=0)
        reproj=[project(world,i) for i in (0,1)]
        errors=[float(np.linalg.norm(point-pixel)) if point is not None else None for point,pixel in zip(reproj,pixels,strict=True)]
        angle=float(np.rad2deg(np.arccos(np.clip(direction[0] @ direction[1],-1,1))))
        gap=float(np.linalg.norm(points[0]-points[1]))
        valid=(all(v is not None and v<=5 for v in errors) and min(distances)>0 and angle>=1.5 and gap<=.05)
        return {"status":"CANDIDATE" if valid else "FITTING_GATE_FAILED","pixels":pixels,"world":world.tolist(),
                "maxFittedNativeResidualPx": None if None in errors else max(errors),"rayAngleDegrees":angle,"rayGapMetres":gap}

    fit={key:triangulate(pixels) for key,pixels in MARKS.items()}
    patch=None
    report={"qualification":"REJECTED","source":sources,"construction":fit,
            "scope":"Site03 sensor0/1 frame45, one stereo rig, dataset_world metre proxy","physicalAccuracy":"NOT_EVALUATED"}
    if all(item["status"]=="CANDIDATE" for item in fit.values()):
        top_left, top_right, front_left, front_right = [np.asarray(row["world"]) for row in fit.values()]
        back=(top_left+top_right)/2
        front=(front_left+front_right)/2
        along=(back[:2]-front[:2])
        length=float(np.linalg.norm(along))
        along/=length
        width_axis=np.array([-along[1],along[0]])
        side=-1 if width_axis @ (top_left[:2]-top_right[:2])<0 else 1
        width_axis*=side
        width=float(np.mean([abs(width_axis @ (top_left[:2]-top_right[:2])),
                              abs(width_axis @ (front_left[:2]-front_right[:2]))]))
        height=float(back[2])
        front_height=float(front[2])
        shape=[front[:2]+width_axis*width/2,front[:2]-width_axis*width/2,
               back[:2]-width_axis*width/2,back[:2]+width_axis*width/2]
        full=[np.array([*v,h]) for v,h in zip(shape,[front_height,front_height,height,height],strict=True)]
        nominal_vs_marked=[[] for _ in (0,1)]
        order=[2,3,1,0]
        holder=list(MARKS.values())
        for sensor in (0,1):
            for v,k in zip(full,order,strict=True):
                projected=project(v,sensor)
                nominal_vs_marked[sensor].append(None if projected is None else float(np.linalg.norm(projected-holder[k][sensor])))

        dmap=args.handoff/"learned/six"/f"{CAMERA}-sensor0-f000045.npz"
        with np.load(dmap,allow_pickle=False) as data:
            points=data["world_points"]
            depth=data["depth_z"]
            k=data["intrinsics"]
            supported=data["calibration_mask"] & data["temporal_stable_mask"]
            comparisons={}
            for name, item in fit.items():
                native=np.asarray(item["pixels"][0],float)*SCALE
                ray=models[0].unproject(native)
                uv=k @ ray
                u,v=np.rint(uv[:2]/uv[2]).astype(int)
                mask=supported[v-2:v+3,u-2:u+3]
                samples=points[v-2:v+3,u-2:u+3][mask]
                camera_z=poses[0].inverse().transform_point(item["world"])[2]
                comparisons[name]={"DA3Samples":len(samples),"stereoAxialDepthMetres":float(camera_z),
                    "DA3AxialDepthMedianMetres":float(np.median(depth[v-2:v+3,u-2:u+3][mask])) if len(samples) else None,
                    "DA3WorldMedian":np.median(samples,axis=0).tolist() if len(samples) else None}
        accepted=(.45<=width<=1.05 and .55<=length<=1.4 and .65<=height<=1.25 and
                  all(item is not None and item<25 for sensor in nominal_vs_marked for item in sensor))
        report.update({"qualification":"APPROXIMATE_PREVIEW" if accepted else "REJECTED",
                       "widthMetresProxy":width,"lengthMetresProxy":length,"heightMetresProxy":height,
                       "frontPanelZMetresProxy":front_height,"orientationDegrees":float(np.degrees(np.arctan2(along[1],along[0]))),
                       "observedEdgeModelXYZ":[v.tolist() for v in full],"constructionEnvelopeResidualsPx":nominal_vs_marked,
                       "singleViewDepthCheck":comparisons,"depthLimit":"DA3 confidence and depth around silhouette blend foreground/behind; fit remains stereo/manual.",
                       "footprintQualification":"VERTICAL_PROJECTION_OF_VISIBLE_FRONT_PANEL_AND_BACKREST; ground contacts hidden",
                       "heightQualification":"STEREO_BACKREST_HEIGHT_RELATIVE_TO_PUBLISHER_Z0; height not surveyed",
                       "correspondence":"Cream armchair near middle of 1055 image; separate from dark sectional F01 on right."})
        if accepted:
            patch={"id":"A01","label":"Ghế bành sáng · ứng viên","type":"armchair","coordinates":[v.tolist() for v in shape],
                   "heightMetres":round(height,4),"geometryStatus":"APPROXIMATE","analysisQualified":False}
            report["candidate"]=patch
            for sensor,photo in enumerate(photos):
                for a,b in zip(full,full[1:]+full[:1],strict=True):
                    samples=[project(a*(1-t)+b*t,sensor) for t in np.linspace(0,1,16)]
                    for p,q in zip(samples,samples[1:]):
                        if p is not None and q is not None:
                            cv2.line(photo,tuple(np.rint(p).astype(int)),tuple(np.rint(q).astype(int)),(255,210,55),2,cv2.LINE_AA)
                for label,pair in MARKS.items():
                    pixel=tuple(pair[sensor])
                    cv2.circle(photo,pixel,4,(70,230,145),2)
                    cv2.putText(photo,label,(pixel[0]+6,pixel[1]+14),0,.36,(245,250,242),1,cv2.LINE_AA)
                cv2.rectangle(photo,(0,0),(895,26),(29,38,47),-1)
                cv2.putText(photo,"A01 | green: construction marks | cyan: approximate front / back envelope",
                            (7,18),0,.51,(244,247,250),1)
                okay,encoded=cv2.imencode(".png",photo)
                if not okay:
                    raise ValueError("A01 overlay export failed")
                (args.out/f"A01-construction-sensor{sensor}.png").write_bytes(encoded.tobytes())
    for name,data in [("armchair-qualification.json",report),("armchair-objects.json",[patch] if patch else [])]:
        (args.out/name).write_text(json.dumps(data,indent=2,ensure_ascii=False,allow_nan=False)+"\n",encoding="utf-8")
    print(json.dumps({key:report[key] for key in ("qualification","widthMetresProxy","lengthMetresProxy","heightMetresProxy","constructionEnvelopeResidualsPx") if key in report},indent=2))


if __name__=="__main__":
    main()
