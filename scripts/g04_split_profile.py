"""D05 · Phân rã tách nguồn trên dự đoán khóa của T20, chỉ xuất số tổng hợp."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from math import ceil, dist
from pathlib import Path
from statistics import median
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from packages.identity import view_hypotheses as views
from scripts import g04_source_diagnostics as votes
from scripts.simulation.market_ai_release import require, sha


def summary(values):
    if not values:
        return dict(n=0, median=None, p95=None)
    return dict(n=len(values), median=median(values), p95=sorted(values)[ceil(.95*len(values))-1])


class Profile:
    def __init__(self):
        self.counts = Counter(same=0, split=0, sharedCamera=0, mixed=0, uncertain=0,
                              clean=0, cleanFar=0, cleanNear=0, cleanFew=0)
        self.runs = []
        self.distances = defaultdict(list)

    def report(self, hz):
        c = self.counts
        require(sum(self.runs) == c["split"] == c["mixed"] + c["uncertain"] + c["clean"],
                "Sai số cặp bị tách")
        return dict(counts=dict(c), runs=summary(self.runs), longest=max(self.runs, default=0),
                    ticksAtLeastSecond=sum(n for n in self.runs if n >= hz),
                    **{field:summary(self.distances[field]) for field in
                       ("feetTogether", "feetSplit", "groups", "cleanGroups")})


def profile(rows, tags, feet, cameras, hz):
    """Đếm một lần cho từng cặp góc và tham chiếu cùng khung có hai phiếu duy nhất."""
    stats = {pair:Profile() for pair in combinations(sorted(cameras), 2)}
    active = {}
    for frame, labels, rays in zip(rows, tags, feet, strict=True):
        repeated = Counter((cam, k) for (cam, _), k in labels.items())
        people = defaultdict(dict)
        for p in frame:
            for z in views.keys(p):
                if z in labels and repeated[z[0], labels[z]] == 1:
                    people[labels[z]][z[0]] = (p, z)
        continuing = {}
        for k, available in people.items():
            for pair in combinations(sorted(available), 2):
                (left, a), (right, b) = (available[c] for c in pair)
                s = stats[pair]
                split = left["id"] != right["id"]
                if a in rays and b in rays:
                    s.distances["feetSplit" if split else "feetTogether"].append(dist(rays[a], rays[b]))
                if not split:
                    s.counts["same"] += 1
                    continue
                continuing[pair,k] = active.pop((pair,k), 0) + 1
                s.counts["split"] += 1
                coords = dist(views.xy(left), views.xy(right))
                s.distances["groups"].append(coords)
                sources = views.keys(left) | views.keys(right)
                shared = len({z[0] for z in sources}) < len(sources)
                s.counts["sharedCamera"] += int(shared)
                if any(z in labels and labels[z] != k and repeated[z[0],labels[z]]==1
                       for z in sources):
                    s.counts["mixed"] += 1
                elif shared or any(z not in labels or repeated[z[0],labels[z]] != 1 for z in sources):
                    s.counts["uncertain"] += 1
                else:
                    s.counts["clean"] += 1
                    s.counts["cleanFar" if coords > .82 else "cleanNear"] += 1
                    s.counts["cleanFew"] += int(len(sources) <= 3)
                    s.distances["cleanGroups"].append(coords)
        for (pair, _), n in active.items():
            stats[pair].runs.append(n)
        active = continuing
    for (pair, _), n in active.items():
        stats[pair].runs.append(n)
    return {f"{a}-{b}":value.report(hz) for (a,b),value in stats.items()}


def feet_by_tick(local, rig, count):
    for t in range(count):
        rays = {}
        for c, stream in local.items():
            for box in stream[t]:
                sample = views.rays(rig[c], box, (640,360), heights=())
                if 0. in sample:
                    rays[c,box[0]] = sample[0.]
        yield rays


def run(folder, report, report_sha, out):
    read = votes.study.run.source.read
    pin = votes.T20_SEAL
    checks = read(report, report_sha)
    require(checks["seal"] == pin and not checks["release"]
            and checks["script"] == sha(Path(votes.__file__))
            and checks["scorer"] == sha(Path(votes.audit.__file__)), "Sai D04")
    policy, packets = votes.verified(folder, pin)
    doc = read(folder/"seal.json", pin)
    results = {}
    for key,(session, local, _) in packets.items():
        _, rig, _, meta = votes.study.run.inputs(key)
        item = doc["index"][key]
        require(meta == item["meta"] and set(rig) == set(local), "Sai camera")
        _, boxes = votes.audit.references(session)
        tags = votes.audit.votes(local, boxes)
        feet = list(feet_by_tick(local, rig, len(tags)))
        results[key] = {}
        for mode in ("id5", "id5_gap_flank"):
            rows = read(folder/key/(mode+".json"), item["files"][mode])
            result = profile(rows, tags, feet, local.keys(), meta["fps"])
            for pair,data in result.items():
                ref = checks["results"][key]["crossCamera"][pair][votes.SPLIT]
                c = data["counts"]
                require(c["split"] == ref["counts"][mode] and
                        c["split"] + c["same"] == ref["opportunities"], "Sai mẫu số D04")
            results[key][mode] = result
    require(policy == votes.study.policy(), "Đã đổi cấu hình")
    return votes.study.run.publish(out, dict(study="D05b", seal=pin, d04=report_sha,
        script=sha(Path(__file__)), results=results, fps=15, unit="m", input="real",
        reference="reconstructed", physicalSyncVerified=False, release=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("report_sha")
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    print(run(args.trial, args.report, args.report_sha, args.out))
