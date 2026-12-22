"""E01. Sinh hộp không có ID khách và bộ đáp án riêng từ hai bản dựng giả lập đã ghim."""
import argparse
from collections import Counter
import json
from math import cos, pi
from pathlib import Path
from random import Random

from scripts.core2 import runtime


SCENES = {"simulation-1": "a8e3e4e9ffeca66393c827254110f22f15309eb87f784912ab5632739f4b0932",
          "simulation-2": "93fe24ae77c31ae8407651136851f262e924333fe974853a632cf8a87f72bb6a"}
CASES = ("clean", "shelves", "camera_out", "gap", "dense")
SEED = 22122026
FPS = 15
LENGTH = 180


def source(folder, name):
    raw = runtime.verify(folder/(name+".json"), SCENES[name])
    # Chỉ chuyển định nghĩa bản đồ, không dùng quỹ đạo cấp sẵn trong hồ sơ gốc.
    ref = raw["session"]["scope"]
    scene = json.loads(raw["sceneText"])
    if (ref["provenance"] != "synthetic" or scene["asset_type"] != "synthetic"
            or scene["synthetic_fixture"] is not True or ref["store_id"] != raw["store"]):
        raise ValueError("Từ chối bản đồ không phải fixture tổng hợp")
    return {"store": raw["store"], "sceneText": raw["sceneText"], "scope": ref}


def aisles(scene):
    """Các dải ngang trống hoàn toàn. Không áp dụng như bộ phân đoạn mặt bằng thực."""
    cuts = sorted((v["rect"][1], v["rect"][3]) for v in scene["objects"])
    lower = 0.
    free = []
    for y, top in cuts + [(scene["depth"], scene["depth"])]:
        if y-lower >= 1.:
            free.append((lower, y))
        lower = max(top, lower)
    return sorted(free, key=lambda pair: (pair[0]-pair[1], pair[0]))


def paths(scene, people, length):
    free = aisles(scene)
    if not free or people not in (2, 6) or length < 2:
        raise ValueError("Thiếu lối đi hoặc cấu hình mô phỏng")
    if people > 2 and len(free) < 2:
        raise ValueError("Không đủ lối để tạo ca đông")
    # Các cặp di chuyển ngược chiều, đi sát, đổi tốc độ nhưng không xuyên kệ.
    n = min(people//2, len(free))
    for frame in range(length):
        row = []
        for p in range(people):
            pair, direction = divmod(p, 2)
            lo, hi = free[pair % n]
            count = 1 + (people//2-1-pair % n)//n
            y = lo + (hi-lo)*((pair//n + (.32 if not direction else .68))/count)
            progress = (1-cos(pi*frame/(length-1)))*.5
            if direction:
                progress = 1-progress
            x = scene["width"]*(.12+.76*progress)
            row.append([x, y])
        yield row


def blocked(center, foot, furniture):
    """Kiểm tra đoạn từ camera tới chân có cắt thể tích vật cản."""
    for obj in furniture:
        x, y, X, Y = obj["rect"]
        left, right = 0., 1.
        for a, b, lo, hi in zip(center, (*foot, 0.), (x, y, 0.), (X, Y, obj["height"]), strict=True):
            if abs(a-b) < 1e-12:
                if not lo < a < hi:
                    right = left
                    break
            else:
                u, v = sorted(((lo-a)/(b-a), (hi-a)/(b-a)))
                left, right = max(left, u), min(right, v)
        if right-left > 1e-10:
            return True
    return False


def floor_pixel(camera, xy):
    u, v, z = (a*xy[0]+b*xy[1]+c for a, b, c in camera["floor_to_pixel"])
    return (u/z, v/z) if z > 1e-8 else None


def scenario(scene, case):
    if case not in CASES or scene["asset_type"] != "synthetic":
        raise ValueError("Kịch bản mô phỏng không hợp lệ")
    rng = Random(SEED)
    observations, answer, summary = [], [], Counter()
    cams = scene["cameras"]
    for t, row in enumerate(paths(scene, 6 if case == "dense" else 2, LENGTH)):
        detections, sources = {}, {}
        for i, camera in enumerate(cams):
            key = camera["id"]
            w, h = camera["resolutions"][0]
            batch = []
            for p, xy in enumerate(row):
                # Sinh nhiễu, mất và thứ tự độc lập với giá trị mã.
                noise = rng.gauss(0, .6), rng.gauss(0, .6)
                miss, order = rng.random(), rng.random()
                if case == "camera_out" and i == 0:
                    summary["cameraOut"] += 1
                    continue
                if case == "gap" and (miss < .1 or (p == 0 and 4*FPS <= t < 5*FPS)):
                    summary["drop"] += 1
                    continue
                if case != "clean" and blocked(camera["camera_xyz"], xy, scene["objects"]):
                    summary["obstructed"] += 1
                    continue
                uv = floor_pixel(camera, xy)
                if uv is None:
                    summary["behind"] += 1
                    continue
                u, v = uv
                if case != "clean":
                    u, v = u+noise[0], v+noise[1]
                if not (6 <= u < w-6 and 28 <= v < h):
                    summary["clipped"] += 1
                    continue
                batch.append((order, [u-6, v-28, u+6, v], p))
            batch.sort(key=lambda k: k[0])
            # Hộp không mang mã cá thể.
            detections[key] = [dict(box=box, score=.95) for _, box, _ in batch]
            sources[key] = [p for _, _, p in batch]
            summary["detections"] += len(batch)
        observations.append(detections)
        answer.append(dict(points=row, people=sources))
    return observations, answer, dict(summary)


def make(folder, output):
    output.mkdir(exist_ok=False)
    data, truth = output/"inputs", output/"reference"
    data.mkdir()
    truth.mkdir()
    index, labels = {}, {}
    for layout in SCENES:
        src = source(folder, layout)
        scene = json.loads(src["sceneText"])
        for case in CASES:
            key = f"{layout}-{case}"
            obs, expected, counts = scenario(scene, case)
            envelope = dict(**src, fps=FPS, session_id=key, clock="frame_index", start=0,
                            provenance="synthetic", frames=obs)
            index[key] = runtime.write(data/(key+".json"), envelope)
            labels[key] = runtime.write(truth/(key+".json"), dict(session_id=key, source=index[key],
                                                                     frames=expected, counts=counts))
            print(key, counts)
    seal = runtime.write(data/"seal.json", dict(scenes=SCENES, seed=SEED, inputs=index, release=False,
                                                generator=runtime.pin(Path(__file__))))
    print("inputs", seal)
    print("reference", runtime.write(truth/"seal.json", dict(inputs=seal, files=labels, release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    make(args.folder, args.out)
