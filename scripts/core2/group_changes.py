"""Phân tích độc lập cạnh mới kể cả khi hai nhóm đổi thứ tự hoặc tách thành nhiều điểm."""
import argparse
from collections import Counter
from math import dist
from pathlib import Path

from . import score, rewire_score, runtime


def positions(rows):
    identities = {}
    index = {}
    edges = {}
    for t, frame in enumerate(rows):
        used = set()
        for i, item in enumerate(frame):
            key = item["id"]
            if key in used:
                raise ValueError("Mã xuất hiện hai lần")
            used.add(key)
            members = tuple(sorted(map(tuple,item["sources"])))
            node = (t, members)
            if not members or node in index:
                raise ValueError("Nút không hợp lệ")
            index[node] = t,i
            if key in identities:
                edges[identities[key],node] = key
            identities[key] = node
    return index,edges


def transitions(rows, origin, mapping, hz, cfg, status):
    found = []
    for (left,right), gid in sorted(origin.items()):
        a,b = (rows[t][i] for t,i in (mapping[left], mapping[right]))
        elapsed = (right[0]-left[0])/hz
        if a["id"] != gid or b["id"] != gid or elapsed <= 0:
            raise ValueError("Sai nội dung cạnh")
        length = dist((a["x"],a["y"]), (b["x"],b["y"]))
        valid = elapsed <= cfg["horizon"] and length <= cfg["slack"]+elapsed*cfg["speed"]
        if not valid and status == "added":
            raise ValueError("Có cạnh mới không hợp lệ")
        found.append(dict(left=left[0],right=right[0],sources=[[list(z) for z in x[1]] for x in (left,right)],
                          owner=gid,withinGate=valid))
    return found


def audit(before,after,delta,hz,cfg):
    """K14 không đổi tâm của nút giữ nguyên. Chỉ so trên cùng hệ nguồn."""
    bi,be = positions(before)
    ai,ae = positions(after)
    for key in ai.keys() & bi.keys():
        t,j = bi[key]
        k,i = ai[key]
        if dict(before[t][j],id=after[k][i]["id"]) != after[k][i]:
            raise ValueError("Đổi tâm trên cùng nhóm")
    for first,last in zip(before,after,strict=True):
        def sources(row):
            return Counter(tuple(z) for p in row for z in p["sources"])
        origins = sources(first)
        if any(n!=1 for n in origins.values()) or origins!=sources(last):
            raise ValueError("Mất, lặp hoặc thêm nguồn")
    result = {}
    for kind,rows,index,edges,old in (("added",after,ai,ae,be), ("removed",before,bi,be,ae)):
        diff = {k:v for k,v in edges.items() if k not in old}
        if transitions(rows,diff,index,hz,cfg,kind) != delta[kind]:
            raise ValueError("Không khớp tập cạnh")
        result[kind] = {(index[a],index[b]) for a,b in diff}
    return result


def run(a01, folder, pin, out):
    trial = score.validate(a01,folder,pin,"core2")[0]
    metric = score.settings()
    table = {}
    for key,record in trial["index"].items():
        files = record["files"]
        ref = runtime.verify(folder/key/"control.json",files["control"]["prediction"])
        meta,truth,_,votes = score.metric.cohort(key)
        if meta != record["meta"]:
            raise ValueError("Sai dữ liệu tham chiếu")
        def matches(rows):
            return [score.metric.audit.matches(f,r,t)
                    for t,(f,r) in enumerate(zip(rows,truth,strict=True))]
        old = matches(ref)
        session = table[key] = {}
        for arm,data in files.items():
            prefix = folder/key
            rows = runtime.verify(prefix/(arm+".json"),data["prediction"])
            delta = runtime.verify(prefix/(arm+"-transitions.json"),data["transitions"])
            edges = audit(ref,rows,delta,meta["fps"],trial["config"]["solver"])
            new = matches(rows)
            session[arm] = dict(removed=rewire_score.quality(edges["removed"],old,votes,ref),
                                added=rewire_score.quality(edges["added"],new,votes,rows))
            print(key,arm,session[arm]["added"],flush=True)
    if trial != score.validate(a01,folder,pin,"core2")[0] or metric != score.settings():
        raise ValueError("Đổi bộ chấm")
    print(runtime.write(out,dict(results=table,seal=pin,score=metric,release=False,
                                 driver=runtime.pin(Path(__file__)),quality=runtime.pin(Path(rewire_score.__file__)))))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("a01","folder","pin","out"):
        p.add_argument(key,type=str if key=="pin" else Path)
    run(**vars(p.parse_args()))
