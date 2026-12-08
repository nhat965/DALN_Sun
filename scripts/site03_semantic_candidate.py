"""Compose the selected evidence-backed, visualization-only Site03 floorplan."""
import argparse
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import sys

import cv2
import numpy as np


SCOPE = {"siteId":"site03", "sceneId":"site03_scene03", "sessionId":"007_site03_sparse_tracks",
         "coordinateFrame":"dataset_world", "unit":"metre"}
REVISION="site03-semantic-preview-v2"


def read(path):
    return json.loads(path.read_bytes())


def report(path, data):
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+"\n",encoding="utf-8")


def wireframe(image, camera, obj, colour, rectified=False):
    footprint = obj["coordinates"]
    if not footprint:
        return
    height = obj.get("heightMetres") or 0
    edges=[]
    for p,q in zip(footprint,footprint[1:]+footprint[:1],strict=True):
        edges.append(([*p,0],[*q,0]))
        if height:
            edges.extend((([*p,height],[*q,height]),([*p,0],[*p,height])))
    for start,end in edges:
        a,b=np.array(start),np.array(end)
        samples=[camera.project(a*(1-t)+b*t)[int(rectified)] for t in np.linspace(0,1,12)]
        for p,q in zip(samples,samples[1:]):
            if p is not None and q is not None:
                cv2.line(image,tuple(np.rint(p).astype(int)),tuple(np.rint(q).astype(int)),colour,2,cv2.LINE_AA)


def floorplan(path, before, after, count, overlap):
    categories={"walkable_region":"#b3cad4","floor_surface":"#54b5a6","rug":"#5e6c82","shelving":"#b0ad9e",
                "wall":"#8c959c","display_table":"#986b50","display_cluster":"#96735f","seating":"#466e69","armchair":"#d2b9a0"}

    def drawing(geometry, offset):
        out=[]
        for row in sorted(geometry,key=lambda obj: obj["type"] not in ("walkable_region","floor_surface")):
            pts=row["coordinates"]
            if not pts or len(pts)<3:
                continue
            poly=" ".join(f"{offset+float(x):.4f},{-float(y):.4f}" for x,y in pts)
            color=categories.get(row["type"],"#797d85")
            opacity=".37" if row["type"]=="walkable_region" else ".75"
            dash=' stroke-dasharray=".07 .04"' if not row["analysisQualified"] else ""
            out.append(f'<polygon points="{poly}" fill="{color}" fill-opacity="{opacity}" stroke="{color}" stroke-width=".035"{dash}>'
                       f'<title>{escape(row["id"]+" "+row["label"])}</title></polygon>')
            if row["type"]!="walkable_region":
                x,y=np.mean(np.asarray(pts),axis=0)
                text=row["id"].replace("surface-","")
                out.append(f'<text x="{offset+x:.4f}" y="{-y:.4f}" fill="#17293a" font-size=".15" '
                           f'font-weight="600" text-anchor="middle">{escape(text)}</text>')
        return "".join(out)
    drawing_markup=drawing(before,0)+drawing(after,10.4)
    svg=(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6.35 -11.4 20.1 15.7" role="img" '
         'aria-label="Site03 baseline and visualization-only candidate, metres">'
         '<rect x="-6.35" y="-11.4" width="20.1" height="15.7" fill="#f6f8fb"/>'
         '<g font-family="sans-serif" fill="#203345">'
         '<text x="-6" y="-10.7" font-size=".32" font-weight="600">Baseline</text>'
         '<text x="4.4" y="-10.7" font-size=".32" font-weight="600">Candidate · visualization only</text>'
         '<rect x="-6" y="-10" width="9" height="13" fill="none" stroke="#bac8d4" stroke-width=".03"/>'
         '<rect x="4.4" y="-10" width="9" height="13" fill="none" stroke="#bac8d4" stroke-width=".03"/>'
         +drawing_markup+
         f'<text x="-6" y="3.45" font-size=".20">Teal: retained visible-floor candidates. Untinted areas remain unknown.</text>'
         f'<text x="-6" y="3.85" font-size=".20">{count} floor patches; overlap with baseline: {overlap:.3f} m² in publisher proxy.</text>'
         '</g></svg>\n')
    path.write_text(svg,encoding="utf-8")


def main():
    parser=argparse.ArgumentParser()
    for key in ("repo","handoff","recovery","run","out"):
        parser.add_argument(key,type=Path)
    args=parser.parse_args()
    sys.path.insert(0,str(args.repo))
    from packages.spatial_foundation.recovery_camera import Camera, rectify
    cv2.setNumThreads(2)
    args.out.mkdir(parents=True,exist_ok=True)
    geometry=args.handoff/"geometry"
    baseline=read(geometry/"spatial-model-baseline.json")
    prev=read(geometry/"multiview-diagnostic.json")
    if prev["scope"] != SCOPE or prev["baseGeometryRevision"] != baseline["geometryRevision"]:
        raise ValueError("Site03 baseline or diagnostic mismatch")
    structure=read(args.run/"structure/candidate-structural-objects.json")
    if structure["scope"]!=SCOPE:
        raise ValueError("Structural evidence scope mismatch")
    floor_stats=read(args.run/"floor/floor-qualification.json")
    floor=read(args.run/"floor/floor-objects.json")
    chair=read(args.run/"chair/armchair-objects.json")
    rejected_table=next(row for row in structure["objects"] if row["id"]=="D03")
    objects = floor + chair + prev["objects"]
    if not chair or len({row["id"] for row in objects})!=len(objects) or any(row["analysisQualified"] for row in objects):
        raise ValueError("Unqualified geometry change cannot be promoted")
    canonical_objects={row["id"]:row for row in baseline["objects"]}
    candidates={**canonical_objects,**{row["id"]:row for row in objects}}
    # Scope-preserving metadata is kept in the file-level model and case receipts.
    # App transfer uses the existing validated bounded artifact contract.
    fields = ("id","label","type","coordinates","heightMetres","geometryStatus","analysisQualified")
    result={**prev,"revision":REVISION,"objects":[{k:r[k] for k in fields} for r in objects]}
    report(args.out/"multiview-diagnostic.json",result)
    report(args.out/"spatial-model-baseline.json",baseline)
    report(args.out/"spatial-model-semantic-candidate.json",{**baseline,"geometryRevision":REVISION,
           "baseGeometryRevision":baseline["geometryRevision"],"objects":list(candidates.values()),
           "scope":SCOPE,"candidateOnly":True,"physicalAccuracy":"NOT_EVALUATED"})
    floorplan(args.out/"floorplan-comparison.svg",baseline["objects"],list(candidates.values()),len(floor),
              floor_stats["union"][0]["overlapMetresSquared"])

    contract=read(geometry/"site03-calibration-contract.json")
    manifest=read(args.handoff/"inputs/manifest.json")
    input_frames={(row["cameraId"],row["frame"]):row for row in manifest["views"] if row["sensorId"]=="sensor0"}
    cases={
        "D03":[("C0001055_v4",400),("C0001056_v2",400)],
        "A01":[("C0001055_v4",400),("C0001056_v2",400)],
        "R01":[("C0001055_v4",400),("C0001029_v2",45)],
        "S01":[("C0001056_v2",400),("C0001025_v1",400)],
    }
    source_overlays=[]
    for target,frames in cases.items():
        for key,frame in frames:
            row=input_frames[key,frame]
            original=(args.recovery/row["originalRef"]).read_bytes()
            if sha256(original).hexdigest()!=row["nativeSHA256"]:
                raise ValueError("Native evidence hash mismatch")
            raw=cv2.imdecode(np.frombuffer(original,np.uint8),cv2.IMREAD_COLOR)
            old=raw.copy(); new=raw.copy()
            camera=Camera(contract,key)
            if target in canonical_objects:
                wireframe(old,camera,canonical_objects[target],(230,178,57))
            comparison=rejected_table if target=="D03" else candidates[target]
            wireframe(new,camera,comparison,(37,151,248))
            rect,_=rectify(raw,camera.model)
            wireframe(rect,camera,comparison,(37,151,248),rectified=True)
            tiles=[]
            label="Rejected fit" if target=="D03" else "Candidate"
            for name,image in (("Source",raw),("Baseline",old),(label,new),(label+" rectified",rect)):
                stamped=cv2.resize(image,(448,336),interpolation=cv2.INTER_AREA)
                cv2.rectangle(stamped,(0,0),(447,22),(28,39,50),-1)
                cv2.putText(stamped,f"{name} | {target} | {key}, frame {frame}",(6,16),0,.43,(239,243,250),1)
                tiles.append(stamped)
            mosaic=np.vstack([np.hstack(tiles[:2]),np.hstack(tiles[2:])])
            filename=f"{target}-{key}-f{frame:06}-comparison.png"
            okay,payload=cv2.imencode(".png",mosaic)
            if not okay:
                raise ValueError("Object comparison export failed")
            (args.out/filename).write_bytes(payload.tobytes())
            source_overlays.append({"object":target,"camera":key,"frame":frame,"nativeSHA256":row["nativeSHA256"],
                                    "image":filename,"baselineExists":target in canonical_objects,"fitSelected":target!="D03",
                                    "provenance":"reconstructed"})
    report(args.out/"object-selection.json",{"scope":SCOPE,"provenance":"reconstructed","revision":REVISION,
          "admittedObjectIds":[x["id"] for x in objects],
          "unchangedSelectedObjectNotes":{"S01":"Previous footprint and height retained. Three structural line segments remain diagnostic.",
              "D05":"Long dark foreground table kept at prior geometry; DA3 produced unstable height.",
              "F01":"Dark sofa kept as existing approximation. Armchair A01 is separately visible in 1055.",
              "W01":"Wall section retained. The vertical-plane fit does not establish the visible wall boundary."},
          "withheldObjectNotes":{"R02":"Single-view interior study, cross-rig corner hypotheses failed. Excluded from application.",
              "D03":"Rejected: the independent tabletop lip lies farther from the proposed top edge (14.55/19.74 px) than baseline (6.25/6.61 px). Both miss its full length."},
          "admittedLimits":{"A01":"Approximate stereo envelope; DA3 depth at the silhouette disagrees. No verified feet or floor contacts."},
          "sourceOverlays":source_overlays})
    print(json.dumps({"objects":[x["id"] for x in objects],"overlays":len(source_overlays),"points":len(result["points"]),
                      "lines":len(result["lines"])},indent=2))

if __name__=="__main__":
    main()
