"""Inventory source bytes, bibliography and numerical geometry in the local P0 workspace."""
import ast
from hashlib import sha256
import json
from math import dist, isfinite
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "reports/generated/iga-p0"


def inventory():
    records = {}
    for folder in ("packages", "scripts", "tests", "frontend/src", "configs", "schemas"):
        for path in sorted((ROOT / folder).rglob("*")):
            if path.suffix.lower() not in {".py", ".js", ".mjs", ".jsx", ".ts", ".tsx", ".json", ".yaml", ".yml", ".toml"}:
                continue
            if set(path.parts) & {"node_modules", ".cache", ".venv", "dist", "__pycache__"} or not path.is_file():
                continue
            raw = path.read_bytes()
            item = dict(bytes=len(raw), sha256=sha256(raw).hexdigest())
            if path.suffix == ".py":
                try:
                    tree = ast.parse(raw)
                    item["definitions"] = sum(isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
                                              for n in ast.walk(tree))
                except (SyntaxError, ValueError) as exc:
                    item["parseError"] = str(exc)
            records[path.relative_to(ROOT).as_posix()] = item
    return records


def geometry():
    from scripts.mmptrack_market_transfer import read_source, CameraGeometry
    _, pins, calibration = read_source()
    stats = {}
    for camera in calibration.cameras:
        geo = CameraGeometry(camera)
        errors = []
        for u in range(20, 640, 40):
            for v in range(20, 360, 40):
                point = geo.intersect_plane((u,v), calibration.min_uvw[2])
                if point is not None:
                    errors.append(dist((u,v), geo.project(point)))
        if not errors or not all(isfinite(e) for e in errors) or max(errors) > 1e-6:
            raise ValueError("invalid projection round trip")
        stats[camera.camera_id] = dict(forward=len(errors), maxResidualPx=max(errors))
    if len(stats) != 6:
        raise ValueError("camera count")
    return dict(cameras=stats, calibration=pins["calibration"].sha256,
                planeMm=calibration.min_uvw[2], physicalAccuracyVerified=False)


def main():
    sys.path[:0] = [str(ROOT / ".tools" / x) for x in ("ss-cu121", "ss-box-test")]
    sources = inventory()
    papers = ROOT / "reports/generated/paper9408"
    refs = [papers / (name + ".txt") for name in
            "lmgp rest hybrid oc motion strong kim horn tracklet deepoc sushi motip byte hota".split()]
    refs.extend([papers / "paper.xml", ROOT / "reports/research/G04_IDENTITY_CONTINUITY.pdf",
                 Path("D:/SmartStore_IGA_Architecture_v1.md")])
    docs = {p.name: sha256(p.read_bytes()).hexdigest() for p in refs}
    report = dict(geometry=geometry(), documents=docs, sources=sources)
    print(len(sources), sum("definitions" in v for v in sources.values()),
          [k for k,v in sources.items() if "parseError" in v], report["geometry"])
    OUT.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(report, sort_keys=True, indent=2, allow_nan=False).encode()
    path = OUT / ("inventory-" + sha256(raw).hexdigest()[:12] + ".json")
    if not path.exists():
        with path.open("xb") as stream:
            stream.write(raw)
    if path.read_bytes() != raw:
        raise ValueError("inventory collision")
    print(path)


if __name__ == "__main__":
    main()
