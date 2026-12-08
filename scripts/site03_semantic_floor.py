"""Recover bounded visible-floor candidates from published-pose DA3 products."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

import cv2
import numpy as np


STEP = .025
MINIMUM_SURFACE = .075
X0, Y0, X1, Y1 = (-6., -3., 3., 10.)
SCOPE = {"siteId": "site03", "sceneId": "site03_scene03", "sessionId": "007_site03_sparse_tracks",
         "coordinateFrame": "dataset_world", "unit": "metre"}


def read(path):
    return json.loads(path.read_bytes())


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def grid(step):
    return np.meshgrid(np.arange(X0 + step/2, X1, step), np.arange(Y1 - step/2, Y0, -step))


def polygons_raster(polygons, step):
    xx, yy = grid(step)
    result = np.zeros_like(xx, dtype=bool)
    for vertices in polygons:
        box = np.asarray(vertices, float)
        space = (xx >= min(box[:, 0])) & (xx <= max(box[:, 0])) & (yy >= min(box[:, 1])) & (yy <= max(box[:, 1]))
        a, b = xx[space], yy[space]
        inside = np.zeros(len(a), dtype=bool)
        for (x, y), (u, v) in zip(box, np.roll(box, -1, axis=0), strict=True):
            if y != v:
                inside ^= ((y > b) != (v > b)) & (a < (u-x)*(b-y)/(v-y)+x)
        cached = result[space]
        result[space] = cached | inside
    return result


def stats(values):
    return None if not len(values) else {"median": float(np.median(values)),
        "p10": float(np.percentile(values,10)), "p90":float(np.percentile(values,90))}


def world_grid_in_view(points, source):
    xyz = points @ source["world_to_camera"][:3,:3].T + source["world_to_camera"][:3,3]
    ray = xyz @ source["intrinsics"].T
    uv = np.divide(ray[:, :2], xyz[:, 2, None], out=np.zeros_like(ray[:,:2]), where=xyz[:,2,None]>.05)
    u, v = np.rint(uv).astype(int).T
    h, w = source["depth_z"].shape
    domain = (xyz[:,2] > .05) & (u>=0) & (u<w) & (v>=0) & (v<h)
    u, v = np.clip(u,0,w-1), np.clip(v,0,h-1)
    dz = source["depth_z"][v,u] - xyz[:,2]
    wi = source["world_points"][v,u]
    visible = domain & source["strict_mask"][v,u] & source["temporal_stable_mask"][v,u] & np.isfinite(dz) & np.isfinite(wi).all(axis=1)
    confidence_mask = source["confidence"][v,u] >= source["confidence_floor"]
    return visible & confidence_mask, dz, wi


def candidate_cells(mask):
    count, regions, sizes, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_OPEN,
                                                    np.ones((3,3), np.uint8)), connectivity=8)
    return [regions == idx for idx in sorted(range(1,count),key=lambda i:-sizes[i,cv2.CC_STAT_AREA])
            if sizes[idx,cv2.CC_STAT_AREA]*STEP**2 >= MINIMUM_SURFACE][:1]


def simplify_component(mask):
    # Contours fit to centers of confirmed grid cells. The 1-cell erosion in QA handles interpolation at boundaries.
    contours, hierarchy = cv2.findContours(mask.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    chosen = max(range(len(contours)), key=lambda i: cv2.contourArea(contours[i]))
    # A single outline cannot represent internal unknown islands. Do not fill one.
    if hierarchy[0][chosen][2] != -1:
        return None
    contour = cv2.approxPolyDP(contours[chosen], 1.2, True)[:,0,:]
    if not 3 <= len(contour) <= 40:
        return None
    points = [[round(X0+(x+.5)*STEP,4),round(Y1-(y+.5)*STEP,4)] for x,y in contour]
    render = polygons_raster([points],STEP)
    outside = np.count_nonzero(render & ~mask)
    if np.count_nonzero(render) * STEP**2 < MINIMUM_SURFACE or outside > np.count_nonzero(render) * .07:
        return None
    return points


def native_green_image(path, row, frame):
    image = cv2.imdecode(np.frombuffer(path.read_bytes(),np.uint8),cv2.IMREAD_COLOR)
    poly = np.asarray(row["imagePolygon"], np.int32)
    cv2.polylines(image,[poly],True,(90,200,255),2,cv2.LINE_AA)
    cv2.rectangle(image,(0,0),(895,26),(29,39,50),-1)
    cv2.putText(image,f'{row["camera"]} f{frame} | amber: Foundation photo patch | cyan: retained candidate',
                (8,18),cv2.FONT_HERSHEY_SIMPLEX,.46,(240,247,251),1)
    return image


def main():
    parser = argparse.ArgumentParser()
    for name in ("repo","handoff","recovery","out"):
        parser.add_argument(name,type=Path)
    args = parser.parse_args()
    sys.path.insert(0,str(args.repo))
    from packages.spatial_foundation.recovery_camera import Camera, SCALE

    cv2.setNumThreads(2)
    args.out.mkdir(parents=True,exist_ok=True)
    data = read(args.handoff/"inputs/manifest.json")
    if any(data[key] != value for key,value in SCOPE.items()):
        raise ValueError("Unexpected Site03 scope")
    contract_file = args.handoff/"geometry/site03-calibration-contract.json"
    if sha256(contract_file.read_bytes()).hexdigest() != data["calibrationSHA256"]:
        raise ValueError("Calibration pin differs from input manifest")
    contract = read(contract_file)
    frames = {(row["cameraId"],row["frame"]):row for row in data["views"] if row["sensorId"]=="sensor0"}
    cam = {key:Camera(contract,key) for key in contract["scene"]["payload"]["bcam-keys"]}
    views = {}
    for key in cam:
        row=frames[key,45]
        artifact=args.handoff/"learned/six"/f"{key}-sensor0-f000045.npz"
        with np.load(artifact, allow_pickle=False) as data:
            view={name:data[name] for name in ("depth_z","confidence","intrinsics","world_to_camera","world_points","calibration_mask","temporal_stable_mask","rectified_to_model")}
        if not np.allclose(view["world_to_camera"],row["worldToCamera"],atol=1e-5) or not np.allclose(view["rectified_to_model"] @ row["rectifiedK"],view["intrinsics"],atol=.002):
            raise ValueError("DA3 pose/grid mismatch")
        with np.load(args.handoff/"inputs"/row["pixelMap"],allow_pickle=False) as mp:
            map_hw=mp["valid"].shape
            yy,xx=np.mgrid[:view["depth_z"].shape[0],:view["depth_z"].shape[1]]
            pixels=np.stack((xx.ravel(),yy.ravel(),np.ones(xx.size)),axis=1) @ np.linalg.inv(view["rectified_to_model"]).T
            uv=np.rint(pixels[:,:2]/pixels[:,2,None]).astype(int)
            u,v=uv.T
            in_rect=(u>=0)&(v>=0)&(u<map_hw[1])&(v<map_hw[0])
            u=np.clip(u,0,map_hw[1]-1)
            v=np.clip(v,0,map_hw[0]-1)
            hull=(cam[key].model.calibration_hull/SCALE).astype(np.float32)
            native=np.column_stack((mp["native_u"][v,u],mp["native_v"][v,u]))
            exact=np.fromiter((cv2.pointPolygonTest(hull,tuple(map(float,q)),False)>=0 for q in native),bool,count=len(native))
        view["strict_mask"]=view["calibration_mask"] & (in_rect & exact).reshape(xx.shape)
        reliable=view["strict_mask"] & view["temporal_stable_mask"] & np.isfinite(view["confidence"])
        view["confidence_floor"]=float(np.quantile(view["confidence"][reliable],.30))
        views[key]=view
    source=read(args.handoff/"geometry/foundation-candidate-floor-patches.json")
    baseline=read(args.handoff/"geometry/spatial-model-baseline.json")
    xx, yy = grid(STEP)
    results=[]
    objects=[]
    for patch in source["candidateFloorPatches"]:
        key=patch["camera"]
        region=polygons_raster([patch["coordinates"]],STEP)
        ground = np.column_stack((xx[region],yy[region],np.zeros(region.sum())))
        checks = {view:world_grid_in_view(ground, value) for view,value in views.items()}
        primary, primary_delta, observed = checks[key]
        z=observed[:,2]
        sourcez=z[primary]
        median=float(np.median(sourcez)) if len(sourcez) else None
        noise=float(1.4826*np.median(np.abs(sourcez-median))) if len(sourcez) else None
        tolerance=float(np.clip(2.8*(noise or .05),.12,.23))
        z_consistent=primary & (np.abs(z)<=tolerance)
        close_votes=np.zeros(len(ground),np.uint8)
        occluded_votes=np.zeros(len(ground),np.uint8)
        by_camera={}
        for view,(valid,dz,world) in checks.items():
            if view == key:
                continue
            on_floor=valid & (np.abs(world[:,2])<=tolerance) & (np.abs(dz)<=2.2*tolerance)
            closer=valid & (dz < -2.2*tolerance)
            close_votes += on_floor
            occluded_votes += closer
            by_camera[view]={"stableHighConfidence":int(valid.sum()),"nearProxyFloor":int(on_floor.sum()),
                             "occlusionLikeCloserDepth":int(closer.sum())}
        # Each cell must have source-image and near-floor-depth support. A different view
        # can be occluded, so lack of confirmation is recorded and never used to grow the patch.
        use=z_consistent & ((close_votes>0) | (np.abs(z)<=tolerance*.65))
        evidence=np.zeros_like(region)
        evidence[region]=use
        candidates=candidate_cells(evidence)
        chosen=simplify_component(candidates[0]) if candidates else None
        record={"source":patch,"depthFrame":45,"regionGridCells":int(region.sum()),"sourceStableAndConfidentCells":int(primary.sum()),
                "sourceSignedZMetres":stats(sourcez),"sourceAxialDepthDifferenceMetres":stats(primary_delta[primary]),
                "robustSpreadMetres":noise,"nearPublisherPlaneToleranceMetres":tolerance,
                "sourceNearPlaneCells":int(z_consistent.sum()),"overlapWithSecondNearPlaneView":int(np.count_nonzero(use & (close_votes>0))),
                "cellsWithPossibleOcclusionInAnotherView":int(np.count_nonzero(occluded_votes>0)),
                "confidenceQuantileThreshold":views[key]["confidence_floor"],"byOtherCamera":by_camera,"qualification":"REJECTED"}
        if chosen:
            obj={"id":"surface-"+key[4:8],"type":"floor_surface","label":"Sàn quan sát · "+key[4:8],
                 "coordinates":chosen,"heightMetres":None,"geometryStatus":"RECONSTRUCTED","analysisQualified":False}
            record["qualification"]="OBSERVED_FLOOR_PREVIEW_ONLY"
            record["candidate"]=obj
            record["candidateAreaMetresSquaredAt1cm"]=float(polygons_raster([chosen],.01).sum())*.0001
            objects.append(obj)
        results.append(record)
        frame=patch["frame"]
        native=frames[key,frame]
        path=args.recovery/native["originalRef"]
        if sha256(path.read_bytes()).hexdigest()!=native["nativeSHA256"]:
            raise ValueError("Floor source image pin mismatch")
        image=native_green_image(path,patch,frame)
        if chosen:
            for a,b in zip(chosen,chosen[1:]+chosen[:1],strict=True):
                samples=[cam[key].project([*(np.array(a)*(1-t)+np.array(b)*t),0])[0] for t in np.linspace(0,1,13)]
                for first, last in zip(samples,samples[1:]):
                    if first and last:
                        cv2.line(image,tuple(np.rint(first).astype(int)),tuple(np.rint(last).astype(int)),(255,225,80),2,cv2.LINE_AA)
        success, encoded=cv2.imencode(".png",image)
        if not success:
            raise ValueError("Floor overlay encode failed")
        (args.out/f"{key}-f{frame:06}-floor-overlay.png").write_bytes(encoded.tobytes())
    base=[x["coordinates"] for x in baseline["objects"] if x["type"]=="walkable_region" and x["analysisQualified"]]
    candidates=[x["coordinates"] for x in objects]
    unions=[]
    for size in (.01,.005):
        a,b=polygons_raster(base,size),polygons_raster(candidates,size)
        unions.append({"gridMetres":size,"baselineUnionMetresSquared":float(a.sum()*size**2),"candidateUnionMetresSquared":float(b.sum()*size**2),
                       "overlapMetresSquared":float((a & b).sum()*size**2),"combinedUnionMetresSquared":float((a | b).sum()*size**2),
                       "candidateOutsideBaselineMetresSquared":float((b & ~a).sum()*size**2)})
    save(args.out/"floor-qualification.json",{"scope":SCOPE,"provenance":"reconstructed",
         "method":"Manual photo boundary, live-publisher lens hull, full frame45 per-view DA3 masks, near z=0 proxy and connected support. Each patch has an independent cross-view coverage account; missing or occluded votes do not add cells. Renders on proxy plane.",
         "limits":"No observed physical plane/true walkability or cross-camera synchronization claimed. No person tracks used.",
         "union":unions,"patches":results})
    save(args.out/"floor-objects.json",objects)
    print(json.dumps({"candidateIds":[o["id"] for o in objects],"union":unions,
                      "perPatch":[[r["source"]["camera"],r["sourceStableAndConfidentCells"],r["sourceNearPlaneCells"],r["qualification"]] for r in results]},indent=2))

if __name__=="__main__":
    main()
