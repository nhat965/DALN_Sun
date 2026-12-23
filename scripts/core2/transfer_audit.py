"""Kiểm báo cáo EXT bằng thư viện chuẩn Python, không cần video, detector, GPU hoặc cache."""
import argparse
from collections import Counter
import csv
from hashlib import sha256
import io
import json
from math import isclose
from pathlib import Path


def check(ok, message):
    if not ok:
        raise ValueError(message)


def read(path, digest):
    data = path.read_bytes()
    check(sha256(data).hexdigest() == digest, "Khác dấu băm " + path.name)
    return data.decode("utf8")


def load(folder, digest):
    proof = json.loads(read(folder / "EXTERNAL_EVIDENCE.json", digest))
    check(proof["release"] is False and proof["researchChampion"] is None and
          proof["production"] == "Core 1.0" and not proof["eligibleForReview"], "Khác quyết định EXT")
    tables = {}
    for name, meta in proof["tables"].items():
        check(name.isascii() and name.isidentifier(), "Tên bảng không hợp lệ")
        data = read(folder / (name + ".csv"), meta["sha256"])
        rows = list(csv.DictReader(io.StringIO(data, newline="")))
        check(len(rows) == meta["rows"] and rows and all(None not in r and None not in r.values() for r in rows),
              "Lỗi cột hoặc dòng " + name)
        tables[name] = rows
    return tables


def only(rows, **keys):
    result, = [r for r in rows if all(r[k] == v for k, v in keys.items())]
    return result


def integer(row, names):
    return [int(row[n]) for n in names.split()]


def match(row, field, expected):
    check(isclose(float(row[field]), expected, abs_tol=1e-12, rel_tol=1e-12), "Không khớp " + field)


def identity(rows):
    for r in rows:
        if r["metric"] == "chưa có nhãn":
            check(r["session"] in {"retail-"+k for k in "1234"} and
                  not any(r[k] for k in ("IDF1","IDSW","spatialIDF1","switches","MOTA","scoredFrames","reference")),
                  "Tính điểm cho video chưa có nhãn")
            continue
        spatial = r["metric"] == "Spatial IDF1"
        check(spatial or r["metric"] == "IDF1 hộp", "Thước đo không hợp lệ")
        n, tp, fp, fn = integer(r, "reference tp fp fn")
        m = int(r["predicted"] if spatial else r["active"])
        key = "spatial" if spatial else ""
        it, ip, inn = [int(r[key + k]) for k in ("IDTP", "IDFP", "IDFN")]
        check(n == tp + fn == it + inn and m == tp + fp == it + ip and m+n > 0, "Lệch mẫu số ID")
        match(r, key + "IDF1", 2*it/(m+n))
        if spatial:
            check(int(r["switches"]) == sum(integer(r, "vsDuel_appeared vsDuel_both vsDuel_afterOnlyChanges")),
                  "Số lần đổi khác số đếm cặp")
        else:
            check(int(r["frames"]) == int(r["scoredFrames"]) + int(r["unlabelled"]), "Sai đuôi CAVIAR")


def caviar(rows, groups, scenes, evaluation):
    films = [r for r in rows if r["metric"] == "IDF1 hộp"]
    extra = {"ThreePastShop2cor", "TwoEnterShop3front", "TwoLeaveShop2cor"}
    for arm in ("duel", "K01R", "K14R", "K19", "duel_K19"):
        data = [r for r in films if r["arm"] == arm]
        check(len(data) == 11 == len({r["session"] for r in data}), "Sai số clip có nhãn")
        for group, key in (("toàn bộ", "all"), ("bổ sung", "extra")):
            part = [r for r in data if key == "all" or r["session"] in extra]
            summary = only(groups, arm=arm, group=group)
            control = only(evaluation, dataset="CAVIAR", scope="groups", session=key, arm=arm)
            for name in ("IDTP", "IDFP", "IDFN", "IDSW", "Frag", "reference", "active"):
                total = sum(int(r[name]) for r in part)
                check(total == int(summary[name]), "Khác tổng CAVIAR " + name)
                if name in ("IDTP", "IDFP", "IDFN"):
                    check(total == int(control[name]), "Khác TrackEval " + name)
            if arm == "K01R":
                continue
            for r in [v for v in scenes if v["arm"] == arm and v["group"] == key]:
                remain = [v for v in part if v["session"] not in {r["omitted"] + end for end in ("","cor","front")}]
                check(len(remain) == int(r["clips"]) < len(part), "Sai nhóm góc khi bỏ cảnh")
                total = sum(sum(integer(v, "active reference")) for v in remain)
                match(r, "IDF1", 2*sum(int(v["IDTP"]) for v in remain)/total)
                match(r, "macroIDF1", sum(float(v["IDF1"]) for v in remain)/len(remain))


def wild(tables):
    for r in tables["WILD_SIMULTANEOUS"]:
        tp, fp, fn = integer(r, "tp fp fn")
        for field, den in (("precision",tp+fp),("recall",tp+fn)):
            if den:
                match(r,field,tp/den)
            else:
                check(not r[field], "Thiếu mẫu số đồng thời")
        ref = only(tables["WILD_SIMULTANEOUS"],rule=r["rule"],arm="duel")
        check(integer(r,"hits multi actorTicks") == integer(ref,"hits multi actorTicks")
              and tp+fn==sum(integer(ref,"tp fn")), "Khác tập cặp đồng thời")
    for r in tables["TRACKEVAL"]:
        if r["scope"] != "globalIDs":
            continue
        check(not (r["MOTA"] or r["IDSW"] or r["Frag"]), "CLEAR trộn góc")
        m = only(tables["MULTIVIEW"], arm=r["arm"], camera="all")
        check(integer(r,"IDTP IDFP IDFN") == integer(m,"IDTP IDFP IDFN"), "Sai ánh xạ đa góc")
        match(r, "IDF1", float(m["IDF1"]))
    for before in tables["WILD_GAPS"]:
        if before["axis"] != "bridge" or before["kind"] != "gap" or before["value"] != "1":
            continue
        rows = [r for r in tables["WILD_BRIDGE"] if r["contrast"] == before["contrast"]
                and r["rule"] == before["rule"]]
        counts = Counter()
        for row in rows:
            flags = (row["switchedBefore"],row["switchedAfter"])
            counts[flags] += int(row["count"])
        check(counts["True","True"] == int(before["both"]) and
              counts["True","False"] == int(before["stopped"]) and
              counts["False","True"] == int(before["appeared"]) and
              counts["False","False"] == int(before["neither"]), "Sai phân bổ D7-D10")
    for item in tables["WILD_HANDOVER"]:
        n = int(item["opportunities"])
        check(n == sum(integer(item,"consistent contaminated split disconnected")), "Mất cơ hội D11")
        ref = only(tables["WILD_HANDOVER"], rule=item["rule"],group=item["group"],arm="duel")
        check(n == int(ref["opportunities"]) and
              int(item["consistent"]) - int(ref["consistent"]) == int(item["gained"]) - int(item["lost"]),
              "Sai đối chứng D11")
        if n:
            match(item,"rate",int(item["consistent"])/n)
        else:
            check(not item["rate"], "Không đủ mẫu số D11")


def citic(tables):
    for r in tables["CITIC_STRESS"]:
        members = [s for s in tables["CITIC_TRAJECTORIES"]
                   if r["arm"] == s["arm"] and r["scenario"] == s["scenario"]]
        check(len(members) == 2 and {s["trajectory"] for s in members} == {"A","B"}, "Lệch phiên CITIC")
        for k in ("reference","tp","fn","switches","changesAfterGap"):
            check(sum(int(s[k]) for s in members) == int(r[k]), "Lệch tổng hai người")
        check(sum(int(s["minIDTP"]) for s in members) <= int(r["idtp"]) <=
              sum(int(s["maxIDTP"]) for s in members), "Sai đóng góp IDTP")
        match(r,"idf1",2*int(r["idtp"])/sum(integer(r,"reference predicted")))
        if r["scenario"] in ("Y9","YX"):
            main = only(tables["EXTERNAL_RESULTS"],session="CITIC-"+r["scenario"],arm=r["arm"])
            match(main,"spatialIDF1",float(r["idf1"]))


def gate(rows, extra, control):
    expected = {"K01R","K07","K14R","K19","fixed","duel_K19","R1_live","R0_live","R1_offline","R0_offline"}
    check(len(control) == 2 * len(expected), "Thiếu kết luận đối chứng")
    for dataset in ("full","CITIC-Y9"):
        base = only(rows,session=dataset,arm="duel")
        for arm in expected:
            r = only(extra if arm.startswith("R") else rows,session=dataset,arm=arm)
            entry = only(control,dataset=dataset,arm=arm)
            a,b = map(int, (r["switches"],base["switches"]))
            score = float(r["spatialIDF1"]) - float(base["spatialIDF1"])
            ok = (score >= .01 and b>0 and 10*a <= 9*b and int(r["vsDuel_improved"])>=2 and
                  int(r["vsDuel_appeared"]) < int(r["vsDuel_stopped"]) and
                  all(int(r[k]) <= int(base[k]) for k in ("fn","minorityRows","changesAfterGap")) and
                  int(r["complete"]) >= int(base["complete"]))
            match(entry,"deltaSpatialIDF1",score)
            check(not ok and str(ok)==entry["meetsAll"] and entry["failures"], "Lệch điều kiện nghiệm thu")


def audit(folder, digest):
    tables = load(folder, digest)
    required = {"EXTERNAL_RESULTS","CAVIAR_GROUPS","TRACKEVAL","CAVIAR_SCENES","RUNS","MULTIVIEW",
                "WILD_GAPS","WILD_BRIDGE","WILD_HANDOVER","WILD_SIMULTANEOUS","CITIC_STRESS",
                "CITIC_TRAJECTORIES","FACTORS","EXTERNAL_GATE"}
    check(len(tables) == 25 and required <= tables.keys(), "Bản kê thiếu bảng EXT")
    rows = tables["EXTERNAL_RESULTS"]
    check(len(rows) == 173, "Thiếu dữ liệu EXT")
    check({r["run"] for r in tables["RUNS"] if int(r["exit"])} == {"X03b","X03c"},
          "Lỗi ngoài hai lượt loại")
    check(len({r["session"] for r in rows if r["run"] == "X01"}) == 15, "Thiếu video")
    identity(rows + tables["FACTORS"])
    caviar(rows, tables["CAVIAR_GROUPS"], tables["CAVIAR_SCENES"], tables["TRACKEVAL"])
    wild(tables)
    citic(tables)
    gate(rows,tables["FACTORS"],tables["EXTERNAL_GATE"])
    print("Khớp",len(tables),"bảng,",len(rows),"dòng chính. Không có đề cử thay Core 1.0.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("digest", help="SHA-256 bản kê EXTERNAL_EVIDENCE.json đã lưu trong báo cáo")
    audit(**vars(parser.parse_args()))
