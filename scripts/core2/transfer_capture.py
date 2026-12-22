"""X01–02. Thu lại hộp người ở bản riêng, không mở tệp chú thích."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from unittest.mock import patch

from . import runtime
from scripts import abcd_capture as cap, caviar_check as cav, retail_batch as retail, real_citic_local as hall

EXTRA = {
    "ShopAssistant1front": ("fsa1gt", 1675, "eb7d3b83d1117df2a3c39d876171634b748c69dac5addc7e09ed60b3f559519e",
                            "eb7425e2c3f6a306031f14012208a93d730c7a5e5c396db843ca6df8bf7abaab"),
    "ThreePastShop2cor": ("c3ps2gt", 1521, "1fa7d41d113332c2dde21b49c6bfb0a19f01a9720637247338830384620115d6",
                          "50f2240dd4b32a749d516900b1a1239b11f144b2daa731457d046ec2cddc23a4"),
    "TwoEnterShop3front": ("f2es3gt", 1075, "096de48274f5843aea22d85ca335f478bf50cc0fc2584144206899c257db6daa",
                           "f8b75bc5b8f02f1ef3d5f1bf716993f7ceb6721f6d4354de55a5201f089cc986"),
    "TwoLeaveShop2cor": ("c2ls2gt", 600, "aa396f40f645e9e837d6ff41dae4530792f195abf17033131777d56def664ca4",
                         "8126339c3254517369ada3dbb55ac44654862def5fe13b58783aec8cff7a9b5b"),
}
EXTRA_DIR = retail.folder / "CAVIAR-holdout"
POLICY = runtime.ROOT / "reports/research/core2_20261222/EXTERNAL_PROTOCOL.md"
HALL_MANIFEST = "025bee0da1a7b3fccc5a7798c61824c260f7cda8f2df1ac84c83b8cdf77ae4df"


def inventory():
    """Tách camera, kiểm tên và đồng hồ trước khi chạy detector."""
    for key, (_, n, pin, _) in EXTRA.items():
        path = EXTRA_DIR / (key + ".mpg")
        info = cav.inspect(path)
        if runtime.pin(path) != pin or info != dict(n=n, missing=1, irregular=1):
            raise ValueError("Sai video hoặc đồng hồ " + key)
        yield key, path, n, "25/1", info
    if runtime.pin(hall.manifest) != HALL_MANIFEST:
        raise ValueError("Khác phiên CITIC")
    for name in hall.cams:
        yield name, hall.video(name), 4094, "25/1", dict(ticks=hall.ticks, physicalSync=False)
    assets = json.loads(cav.f.manifest.read_bytes())["assets"]
    for key, asset in zip(cav.f.clips, assets[::2], strict=True):
        path = cav.f.folder / (key + ".mpg")
        info = cav.inspect(path)
        if asset["file"] != path.name or runtime.pin(path) != asset["sha256"]:
            raise ValueError("Sai tệp CAVIAR")
        yield key, path, info["n"], "25/1", info
    for k in "1234":
        path = retail.folder / f"retail {k}.mp4"
        s = retail.probe(path)
        saved = json.loads((retail.out/f"retail-{k}-summary.json").read_bytes())
        if s != saved["stream"] or saved["name"] != path.name:
            raise ValueError("Sai đồng hồ video cửa hàng")
        yield f"retail-{k}", path, int(s["nb_frames"]), s["avg_frame_rate"], s


def code():
    return {mod.__name__: runtime.pin(Path(mod.__file__)) for mod in
            (runtime, cap, cap.ai, cap.ai.d, cap.y, cav, retail, hall)}


def run(out):
    if os.environ.get("SMARTSTORE_FORBID_MODEL_INFERENCE"):
        raise RuntimeError("Môi trường đang tắt suy luận")
    if not cap.torch.cuda.is_available():
        raise RuntimeError("Cần môi trường CUDA đã có của dự án")
    out.mkdir(exist_ok=False, parents=True)
    cap.torch.set_num_threads(1)
    cap.torch.manual_seed(22012)
    entries = {}
    def streams(_):
        for name, path, n, rate, info in inventory():
            if name in entries:
                raise ValueError("Trùng video")
            pin = runtime.pin(path)
            entries[name] = dict(rate=rate, frames=n, input=pin, clock=info, file=path.name)
            frames = cav.frames(path) if path.suffix == ".mpg" else cap.video(path)
            yield name, frames, n, pin
            if runtime.pin(path) != pin:
                raise ValueError("Thay video trong khi xử lý")

    cfg = dict(version="X01-X02", created=datetime.now(timezone.utc).isoformat(),
               driver=runtime.pin(Path(__file__)), code=code(), protocol=runtime.pin(POLICY),
               manifest=HALL_MANIFEST, seed=22012, detector=cap.y.PIN, release=False,
               torch=cap.torch.__version__, gpu=cap.torch.cuda.get_device_name())
    start = runtime.write(out/"config.json", cfg)
    with patch.object(cap, "out", out), patch.object(cap, "sources", streams):
        cap.main("y", ["transfer"])
    if len(entries) != 17 or cfg["code"] != code() or runtime.pin(Path(__file__)) != cfg["driver"]:
        raise ValueError("Thiếu luồng hoặc thay chương trình")
    for key, meta in entries.items():
        p = out / f"transfer-{key}-y.json"
        meta["data"] = runtime.pin(p)
        meta["receipt"] = runtime.pin(p.with_suffix(".seal"))
    print(runtime.write(out/"seal.json", dict(config=start, entries=entries,
          peakGPU=cap.torch.cuda.max_memory_allocated(), release=False)), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out", type=Path)
    run(**vars(p.parse_args()))
