"""Chấm T04/T05. Chỉ đọc nhãn khi các dự đoán của phiên đã khóa."""
from collections import Counter
from hashlib import sha256

from scripts import g04_duel_continuity_score as scoring
from scripts.core30_oracle import identity
from scripts.g04_restart_study import blob, restore, run, reset_prefix
from scripts.simulation.market_ai_release import require


def violations(metrics, off, introduced):
    # Tập điểm và nhóm giữ nguyên. Giữ riêng cảnh báo của cổng gốc.
    failures = set(scoring.scoring.failures(metrics,off))
    if metrics["duplicateTicks"] == off["duplicateTicks"]:
        failures.discard("duplicateTicks")
    for k in ("missing","other","unpaired"):
        if metrics[k] > off[k]:
            failures.add(k)
    for k in ("flips","afterGap","supportedFlips"):
        if metrics["source"][k] > off["source"][k]:
            failures.add(k)
    if metrics["fixed"]["idtp"] < off["fixed"]["idtp"]:
        failures.add("fixedIDTP")
    if metrics["pairLoss"]:
        failures.add("pairLoss")
    if any(v["introduced"] for v in introduced.values()):
        failures.add("introduced")
    return sorted(failures)


def evaluate(meta, rows, local, batch):
    truth, boxes = scoring.audit.references(meta["session"])
    tags = scoring.audit.votes(local,boxes)
    hz = meta["fps"]
    pairs = [scoring.audit.matches(f,r,t) for t,(f,r) in enumerate(zip(rows,truth,strict=True))]
    denominator = sum(map(len,rows))+sum(map(len,truth))
    cache = {}
    prefix = reset_prefix(rows, local)

    def stats(ids):
        stamp = sha256(blob(ids)).hexdigest()
        if stamp in cache:
            return cache[stamp]
        pred = restore(rows,ids)
        mapped, rematched = [], []
        for t,(r,f,p) in enumerate(zip(truth,pred,pairs,strict=True)):
            run.model.check_frame(f)
            rematched.append(scoring.audit.matches(f,r,t))
            mapped.append({ref:f[i]["id"] for i,ref in p.items()})
        fixed = identity(mapped,denominator)
        live = identity([{ref:f[i]["id"] for i,ref in p.items()}
                         for f,p in zip(pred,rematched,strict=True)],denominator)
        m = run.source.baseline.scoring.metrics(pred,truth,hz)
        require(m["switches"]==live["switches"] and m["changesAfterGap"]==live["changesAfterGap"]
                and abs(m["idf1"]-live["idf1"])<1e-10 and m["tp"]==sum(map(len,rematched)),
                "Sai số đo")
        m.update(scoring.audit.diagnostics(pred,truth,tags))
        # So với khóa cục bộ thật trước can thiệp ở mọi nhánh.
        m.update(scoring.pair_changes(pairs,rematched))
        m.update(idtp=live["idtp"], fixed=fixed, source=scoring.by_source(pred,tags), idsSHA256=stamp)
        changes = scoring.changes(pred,pairs)
        cache[stamp]=m,changes
        return m,changes

    natural, original = stats([[p["id"] for p in row] for row in rows])
    output = []
    for trial in batch:
        result = {}
        off, before = stats(trial["results"]["off"]["ids"])
        for name,data in trial["results"].items():
            metrics, changes = stats(data["ids"])
            introduced = scoring.delta(before,changes)
            failures = violations(metrics,off,introduced)
            notes = Counter(sameKey=0, differentKey=0, unknown=0)
            for event in data["events"]:
                t, c = event["t"], event["camera"]
                # Tách gián đoạn giả lập khỏi đổi mã tự nhiên.
                # Một khóa liên tục không xác nhận danh tính thực.
                def key(k):
                    return k.removeprefix(prefix) if c in trial["cameras"] else k
                a,b = key(event["old"]), key(event["new"])
                if a==b:
                    notes["sameKey"]+=1
                elif c in trial["cameras"] and t==trial["t"]:
                    notes["differentKey"]+=1
                else:
                    notes["unknown"]+=1
            result[name]=dict(metrics,vsOriginal=scoring.delta(original,changes),
                              vsOff=introduced,actions=dict(notes),repairSeconds=data["repairSeconds"],
                              gateOriginal=scoring.scoring.failures(metrics,off),
                              issues=failures if name!="off" else [])
        output.append(dict(t=trial["t"], cameras=trial["cameras"], arms=result))
    print(meta["variant"], "unique", len(cache), "switches",
          {k:sum(case["arms"][k]["switches"] for case in output) for k in result},flush=True)
    return dict(natural=natural,trials=output)
