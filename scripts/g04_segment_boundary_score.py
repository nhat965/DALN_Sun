"""ID6. Chấm sau tái lập dự đoán. Không ghi mã tham chiếu ra kết quả."""
from collections import Counter

from scripts import g04_duel_rejoin_score as s
from scripts.g04_duel_boundary_score import fixed_stats, follow_delta
from scripts.simulation.market_ai_release import require


def evidence(events, base, pairs, tags, hz):
    """Đếm cả phần xa biên và các phiếu trái chiều của hai nguồn neo."""
    details = []
    for e in events:
        t, old, new = e["t"], e["old"], e["new"]
        prior = Counter(pairs[j][i] for j in range(max(0, t-2*hz), t)
                        for i, p in enumerate(base[j]) if p["id"] == old and i in pairs[j])
        expected = None
        if prior:
            actor, n = prior.most_common(1)[0]
            if n >= hz and 4*n >= 3*sum(prior.values()):
                expected = actor
        counts = Counter(agree=0, other=0, unknown=0, unanimous=0, conflict=0, incomplete=0)
        refs = []
        for j, k in ((t-1, old), (t, new)):
            i, = [i for i, p in enumerate(base[j]) if p["id"] == k]
            refs.append(pairs[j].get(i))
        for j in range(t, e["last"]+1):
            for i, p in enumerate(base[j]):
                if p["id"] != new:
                    continue
                actor = pairs[j].get(i)
                counts["unknown" if actor is None or expected is None else
                       "agree" if actor == expected else "other"] += 1
                votes = {tags[j].get(tuple(z)) for z in p["sources"]}
                counts["conflict" if len((votes | {expected}) - {None}) > 1 else
                       "unanimous" if expected is not None and votes == {expected} else "incomplete"] += 1
        require(sum(counts[k] for k in ("agree", "other", "unknown")) == e["linked"], "Sai độ dài")
        details.append(dict(t=t, boundary="unknown" if None in refs else
                            "same" if refs[0] == refs[1] else "different", **counts))
    return details


def evaluate(meta, local, arms, changes):
    audit, run = s.audit, s.metrics.scoring.run
    truth, boxes = audit.references(meta["session"])
    tags = audit.votes(local, boxes)
    hz = meta["fps"]
    cutoff = min((e["first"] for e in changes["previous"]), default=None)
    results, matched = {}, {}
    for name, rows in arms.items():
        log = changes["arms"][name]
        parent = log["base"]
        base = arms[parent]
        pairs = [audit.matches(f, ref, t) for t, (f, ref) in enumerate(zip(rows, truth, strict=True))]
        if name == parent:
            matched[name] = pairs
        require(pairs == matched[parent], "Khớp sàn thay đổi sau đổi ID")
        stats = fixed_stats(rows, pairs, truth)
        m = run.source.baseline.scoring.metrics(rows, truth, hz)
        m.update(audit.diagnostics(rows, truth, tags))
        require(m["tp"] == sum(map(len, pairs)) and m["switches"] == stats["switches"]
                and m["changesAfterGap"] == stats["changesAfterGap"]
                and abs(m["idf1"] - stats["idf1"]) < 1e-10, "Bất nhất mẫu số hoặc phép ghép")
        m["fixed"] = stats["switches"]
        m["idtp"] = stats["idtp"]
        m["prefix"] = None if cutoff is None else fixed_stats(rows[:cutoff], pairs[:cutoff], truth[:cutoff])
        m["source"] = s.metrics.by_source(rows, tags)
        m["details"] = evidence(log["events"], base, pairs, tags, hz)
        m["lineage"], direct = s.trace(arms["duel"], rows, matched["duel"], pairs)
        actual = s.metrics.changes(rows, pairs)
        require(actual == direct and not any(m["lineage"][k] for k in
                ("lost", "gained", "collapsed", "splitMatched", "reassigned")), "Sai khớp cố định Duel")
        m["switchDelta"] = s.metrics.delta(s.metrics.changes(base, pairs), actual)
        m["vsDuel"] = s.metrics.delta(s.metrics.changes(arms["duel"], matched["duel"]), actual)
        m["followDelta"] = follow_delta(base, rows, pairs, 10*hz)
        reference = m if name == parent else results[parent]
        for k in ("same", "missing", "other", "unpaired"):
            transitions = m["followDelta"]["transitions"]
            require(sum(n for key,n in transitions.items() if key.startswith(k+">")) == reference[k]
                    and sum(n for key,n in transitions.items() if key.endswith(">"+k)) == m[k],
                    "Sai chuyển trạng thái bám")
        issues = set(s.metrics.scoring.failures(m, reference))
        if any(d["other"] or d["conflict"] or d["boundary"] != "same" for d in m["details"]):
            issues.add("linkReview")
        if any(d["introduced"] for d in m["switchDelta"].values()):
            issues.add("introduced")
        for k in ("missing", "other", "unpaired"):
            if m[k] > reference[k]:
                issues.add(k)
        for k in ("flips", "supportedFlips", "afterGap"):
            if m["source"][k] > reference["source"][k]:
                issues.add(k)
        m["issuesVsParent"] = sorted(issues) if name != parent else []
        m["status"] = "BLOCKED"
        results[name] = m
        print(meta["variant"], name, m["switches"], m["changesAfterGap"], m["idtp"],
              round(m["idf1"], 6), m["minorityRows"], m["fragments"], m["complete"], m["missing"], flush=True)
    return results
