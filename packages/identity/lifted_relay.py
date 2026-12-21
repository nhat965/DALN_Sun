"""T30 · Ghép hai đoạn theo khóa cục bộ ở cả bên trong và ngoài vùng tranh chấp."""
from collections import Counter, defaultdict
from math import isclose

from . import paired_relay as pair

MODES = ("distance", "covered", "both")


def _anchors(tracks, names, lo, hi, cuts, hz):
    """Neo ở hai phía độc lập. Tránh phiếu từ khóa bị ngắt trong vùng kiểm tra."""
    votes = defaultdict(Counter)
    for name in names:
        for t in range(lo, hi):
            if t not in tracks[name]:
                continue
            for token in tracks[name][t][0]:
                if not cuts.get(token):
                    votes[token][name] += 1
    result = {}
    for source, counts in votes.items():
        owner, n = counts.most_common(1)[0]
        if n >= max(2, round(.4*hz)) and 3*n >= 2*counts.total():
            result[source] = owner
    return result


def _penalty(tokens, name, anchors, permutation):
    votes = [permutation[anchors[z]] != name for z in sorted(tokens) if z in anchors]
    return sum(votes)/max(1, len(votes))


def _solve(event, tracks, cuts, hz, mode, ledger):
    t = event["t"]
    a, b = names = (event["old"], event["new"])
    left, right = t-2*hz, t+2*hz
    normal, reverse = {a:a,b:b}, {a:b,b:a}
    prior = _anchors(tracks, names, left-2*hz, left, cuts, hz)
    future = _anchors(tracks, names, right, right+2*hz, cuts, hz)
    timeline = sorted(set(tracks[a]) | set(tracks[b]))
    previous, initial = {}, []
    end = right
    for label in names:
        last = None
        for j in sorted(tracks[label]):
            previous[j,label], last = last, (j,label)
        initial.append(max(((j,label) for j in tracks[label] if j < left), default=None))
        end = max(end, min((j+1 for j in tracks[label] if j >= right), default=right))

    def cost(p, owner, transfer):
        if mode == "covered" or p[0] >= right:
            return 0.
        tokens = tracks[p[1]][p[0]][0]
        return (_penalty(tokens, owner, prior, normal)
                + _penalty(tokens, owner, future, reverse if transfer else normal))

    states = {tuple(initial): (0., (), (), False)}
    reference = 0.
    for j in timeline:
        if not left <= j < end:
            continue
        points = [(j, k) for k in names if j in tracks[k]]
        for p in points:
            reference += cost(p, p[1], False)
            if previous[p] is not None:
                reference += pair._transition(previous[p], p, tracks, previous, cuts, hz, ledger)[0]
        choices = (True,) if j >= right else (False, True)
        if j < right and mode in ("covered", "both") and len(points) == 1:
            # Không chuyển điểm duy nhất sang nhánh phụ để tạo một cạnh bắc qua.
            choices = (points[0][1] == b,)
        updated = {}
        for swap in choices:
            for state, (score, path, edges, tied) in states.items():
                last = list(state)
                value = score
                added = ()
                for p in points:
                    owner = (reverse if swap else normal)[p[1]]
                    idx = names.index(owner)
                    value += cost(p, owner, True)
                    if last[idx] is not None:
                        step = pair._transition(last[idx], p, tracks, previous, cuts, hz, ledger)
                        if step is None:
                            break
                        value += step[0]
                        if step[1]:
                            added += (dict(step[1],owner=owner),)
                    last[idx] = p
                else:
                    key = tuple(last)
                    previous_best = updated.get(key)
                    if previous_best and isclose(value, previous_best[0], abs_tol=1e-9):
                        updated[key] = (*previous_best[:3], True)
                    elif previous_best is None or value < previous_best[0]:
                        updated[key] = value, path+((j,swap),), edges+added, tied
        states = updated
        if not states:
            return None
    ranked = sorted(states.values(), key=lambda v:v[0])
    score, path, edges, tied = ranked[0]
    if (tied or score >= reference-1e-9
            or (len(ranked)>1 and isclose(ranked[1][0],score,abs_tol=1e-9))
            or not any(e["before"][1] == a and e["after"][1] == b and e["owner"] == a for e in edges)):
        return None
    swaps = {j for j, swapped in path if swapped and j < right}
    log = dict(t=t, old=a, new=b, score=score, control=reference, edges=list(edges),
               beforeTail=sorted(swaps), tailFrom=right, pastVotes=len(prior), futureVotes=len(future))
    swaps.update(j for j in timeline if j >= right)
    return swaps, log


def refine(frames, hz, warnings=(), *, mode="off", protected=()):
    if mode == "off":
        return frames, []
    if mode not in MODES:
        raise ValueError("Sai chế độ kiểm neo")
    warnings = tuple(warnings)
    _, proposals = pair.anchor_relay.refine(frames, hz, warnings, mode="long", protected=protected)
    if not proposals:
        return frames, []
    ledger, tracks = pair.boundary._ledger(frames)
    cuts = defaultdict(list)
    for warning in warnings:
        cuts[tuple(warning["source"])].append(warning["t"])
    changes, used, logs = {}, set(), []
    for event in proposals:
        a, b = event["old"], event["new"]
        if used.intersection((a,b)):
            raise ValueError("Hai lần dùng cùng một mã")
        used.update((a,b))
        result = _solve(event, tracks, cuts, hz, mode, ledger)
        if result is not None:
            swaps, log = result
            for tick in swaps:
                changes[tick,a], changes[tick,b] = b, a
            logs.append(log)
    output = [[dict(p, id=changes.get((t,p["id"]), p["id"])) for p in row]
              for t, row in enumerate(frames)]
    pair.boundary._ledger(output)
    return output, logs
