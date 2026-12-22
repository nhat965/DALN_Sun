"""Q01. Điều kiện đánh giá Core 2.0 trên các báo cáo đã chấm. Không điều khiển dịch vụ."""
from math import isclose

R0, R1, R3 = "retail0-c", "64am-retail_1", "63am-retail_3"
REFERENCES = {R0: "T50", R1: "T50", R3: "duel"}
DECISION = "BLOCKED_INDEPENDENT_VALIDATION"
WINDOW_FIELDS = ("same", "unpaired", "other", "missing")


def require(test, reason):
    if not test:
        raise ValueError(reason)


def consistent(report, fps=15, *, association=True):
    m, extra, people = report["metrics"], report["extra"], report["trajectories"]
    require(people and len({p["trajectory"] for p in people}) == len(people), "Lặp hoặc thiếu quỹ đạo")
    for q in people:
        require(0 <= q["idtp"] <= q.get("matches", 0) <= q["referenceTicks"]
                and q.get("longestRun", 0) <= q.get("matches", 0), "Sai số mốc trên quỹ đạo")
        require(all(0 <= q.get("known_"+k, 0) <= q.get(k, 0) for k in WINDOW_FIELDS)
                and sum(q.get(k, 0) for k in WINDOW_FIELDS) == q.get("starts", 0)*10*fps,
                "Sai số mốc theo người")
    den = extra["reference"]+extra["predicted"]
    require(den == extra["idDenominator"] and 0 < den and 0 <= m["idtp"] <= m["tp"], "Sai mẫu số IDTP")
    require(isclose(m["idf1"], 2*m["idtp"]/den, rel_tol=1e-10, abs_tol=1e-12), "Sai Spatial IDF1")
    require(sum(p["referenceTicks"] for p in people) == extra["reference"], "Sai số mốc tham chiếu")
    require(m["tp"] == extra["reference"]-m["fn"] == extra["predicted"]-m["fp"], "Sai TP FP FN")
    for a, b in (("tp", "matches"), ("started", "starts"), ("unknown", "unknown"),
                 *((k, k) for k in ("idtp", "switches", "changesAfterGap", "known", *WINDOW_FIELDS)),
                 *(("known_"+k, "known_"+k) for k in WINDOW_FIELDS)):
        require(sum(p.get(b, 0) for p in people) == m[a], "Không khớp tổng từng quỹ đạo "+a)
    require(sum(m[k] for k in WINDOW_FIELDS) == m["started"]*10*fps == m["known"]+m["unknown"]
            and sum(m["known_"+k] for k in WINDOW_FIELDS) == m["known"], "Sai mốc theo dõi hoặc tham chiếu")
    if not association:
        return
    a = report["association"]["after"]
    require(all(0 <= c["keptVoted"] <= c["voted"] <= c["projected"] and
                c["keptVoted"] <= c["kept"] <= c["projected"] for c in a["cameras"].values()),
            "Bất đẳng thức giữ nguồn theo camera sai")
    require(a["strictMixed"] == m["strictMixed"] and a["twoVotes"] == m["twoVotes"] and
            a["strictMixed"] <= a["twoVotes"] and a["groups"] == extra["predicted"], "Sai nhóm đã lọc")
    for out, key in (("sourceTotal", "projected"), ("sourceKept", "kept"), ("knownTotal", "voted"),
                     ("knownKept", "keptVoted")):
        require(sum(v.get(key, 0) for v in a["cameras"].values()) == a[out], "Thiếu nguồn theo camera")
    for rate, num, total in (("precision", "tp", a["tp"]+a["fp"]), ("recall", "tp", a["tp"]+a["fn"]),
                             ("mixedRate", "strictMixed", a["twoVotes"]), ("votedRetention", "knownKept", a["knownTotal"])):
        require(total > 0 and isclose(a[rate], a[num]/total, rel_tol=1e-10), "Sai tỷ lệ "+rate)


def phase_integrity(row, m, ref, hz=15):
    n = 10*hz
    common0, common1, all_rows = (row[k] for k in ("controlCommon", "candidateCommon", "allPhases"))
    require(len(common0) == len(common1) == len(all_rows) == n, "Thiếu pha")
    fields = set(WINDOW_FIELDS) | {"unknown"}
    for a, b, c in zip(common0, common1, all_rows, strict=True):
        require(set(a) == set(b) == set(c) == fields and sum(a.values()) == sum(b.values())
                and sum(a.values()) % n == 0, "Lệch mẫu số cùng pha")
        require(all(0 <= b[k] <= c[k] and a[k] >= 0 for k in fields), "Pha vượt tập khởi đầu")
    require(sum(map(lambda v: sum(v.values()), common1)) == row["common"]*n
            and sum(sum(v.values()) for v in all_rows) == (row["common"]+row["newStarts"])*n,
            "Sai tổng điểm chung")
    require(all(all_rows[0][k] == m["known_"+k] for k in WINDOW_FIELDS)
            and all_rows[0]["unknown"] == m["unknown"], "Sai pha 0")
    require(all(sum(c.values()) % n == 0 and a["unknown"] == b["unknown"]
                and all(type(v) is int for d in (a, b, c) for v in d.values())
                for a, b, c in zip(common0, common1, all_rows, strict=True)),
            "Sai trường chưa biết hoặc kiểu số mốc")
    require(all(type(row[k]) is int and row[k] >= 0 for k in ("common", "newStarts", "lostStarts", "anyWorse"))
            and row["common"] > 0, "Không có giao tập")
    for k in WINDOW_FIELDS:
        diff = [y[k]-x[k] for x, y in zip(common0, common1, strict=True)]
        require(row["assessed"][k] == dict(high=max(diff), low=min(diff), total=sum(diff),
                                            positive=sum(v > 0 for v in diff), negative=sum(v < 0 for v in diff)),
                "Sai chênh lệch các pha")
    require(all(common0[0][k] <= ref["known_"+k] for k in WINDOW_FIELDS), "Sai điểm bắt đầu đối chứng")
    require(sum(x["missing"] < y["missing"] or x["other"] < y["other"]
                for x, y in zip(common0, common1, strict=True)) == row["anyWorse"], "Sai pha xấu")
    require(row["recovery"].get("changedAfter", 0) == m["changesAfterGap"], "Sai phục hồi")


def control_integrity(row, reference, metrics, hz=15, *, proof=None):
    """Không cho đối chứng trên cùng mốc vượt số đã niêm phong của bất kỳ pha nào."""
    require(reference is not None, "Thiếu đối chứng đủ pha")
    phase_integrity(reference, metrics, metrics, hz)
    if proof is not None or row["lostStarts"] or row["newStarts"]:
        from .exact_phases import validate
        validate(proof, row, reference)
    require(reference["newStarts"] == reference["lostStarts"] == 0
            and reference["controlCommon"] == reference["candidateCommon"] == reference["allPhases"]
            and row["common"]+row["lostStarts"] == reference["common"], "Sai tổng mốc đối chứng")
    for subset, full in zip(row["controlCommon"], reference["allPhases"], strict=True):
        require(set(subset) == set(full) and all(0 <= subset[k] <= v for k, v in full.items())
                and (row["lostStarts"] != 0 or subset == full), "Sai đối chứng theo pha")


def influence(report, control):
    people = {x["trajectory"]: x for x in control["trajectories"]}
    effects = {}
    for q in report["trajectories"]:
        name = q["trajectory"]
        base = people[name]
        require(name not in effects and q["referenceTicks"] == base["referenceTicks"], "Khác tập người")
        effects[name] = dict(saved=base.get("switches", 0)-q.get("switches", 0), idtp=q["idtp"]-base["idtp"])
    require(set(effects) == set(people), "Thiếu người")
    saved = sum(v["saved"] for v in effects.values())
    delta = sum(v["idtp"] for v in effects.values())
    return {name: dict(**v, remaining=saved-v["saved"], remainingIDTP=delta-v["idtp"])
            for name, v in effects.items()}


def assess(key, report, reference, phases, *, reference_phases=None, proof=None, online=False, fps=None):
    if key not in REFERENCES:
        raise ValueError("Không được so khác đầu vào")
    x, y = report["metrics"], reference["metrics"]
    a, b = report["association"]["after"], reference["association"]["after"]
    require(a["sourceTotal"] == b["sourceTotal"] and a["knownTotal"] == b["knownTotal"]
            and a["tp"]+a["fn"] == b["tp"]+b["fn"] and a["cameras"].keys() == b["cameras"].keys(),
            "Khác tập nguồn, phiếu hoặc mẫu số cặp")
    require(all(a["cameras"][cam][v] == b["cameras"][cam][v] for cam in a["cameras"]
                for v in ("projected", "voted")), "Khác thành phần theo camera")
    effect = influence(report, reference)
    failures = []
    def check(ok, reason):
        if not ok:
            failures.append(reason)
    primary = key == R1
    check(x["idf1"] >= y["idf1"]+(.01 if primary else 0.), "idf1")
    check(10*x["switches"] <= (9 if primary else 10)*y["switches"], "switches")
    for k in ("other", "missing"):
        field = "known_"+k if key == R3 else k
        check(x[field] <= y[field], field)
    check(a["mixedRate"] <= b["mixedRate"], "mixedRate")
    if primary:
        check(sum(v["saved"] > 0 for v in effect.values()) >= 2, "coveragePeople")
        check(min(v["remaining"] for v in effect.values()) > 0, "onePerson")
        check(x["changesAfterGap"] <= y["changesAfterGap"], "changesAfterGap")
        check(report["extra"]["countMAE"] <= reference["extra"]["countMAE"], "countMAE")
    check(a["knownKept"]*100 >= b["knownKept"]*98, "knownKept")
    for k in ("precision", "recall"):
        check(a[k] >= b[k]-.02, "pair"+k.title())
    if phases is None:
        check(False, "noPhaseEvidence")
    else:
        phase_integrity(phases, x, y)
        control_integrity(phases, reference_phases, y, proof=proof)
        check(phases["anyWorse"] == 0, "phase")
    if online:
        check(fps is not None and fps >= 15., "speedNotVerified" if fps is None else "speed")
    return failures, effect
