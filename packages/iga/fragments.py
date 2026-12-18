"""Atomic image fragments. Never import tracker IDs, post-hoc labels or floor identities."""
from collections import defaultdict
from itertools import groupby
from math import hypot, log
from statistics import median


def shape(o):
    l, t, r, b = o.box
    return (l+r)/2, t, r-l, b-t


def overlap(a, b):
    x, y, u, v = a.box
    l, t, r, d = b.box
    common = max(0, min(u,r)-max(x,l))*max(0, min(v,d)-max(y,t))
    return common / ((u-x)*(v-y)+(r-l)*(d-t)-common)


def fragments(rows, audit):
    """One view, sorted capture times, bounded block. Branch at risky boundaries."""
    paths, previous = [], []
    for _, group in groupby(rows, key=lambda p:p.t):
        current = list(group)
        incoming, outgoing = defaultdict(list), defaultdict(list)
        for i in previous:
            a = paths[i][-1]
            for j,b in enumerate(current):
                if b.t-a.t > .2 or min(a.confidence,b.confidence) < .15:
                    continue
                affinity = overlap(a,b)
                if affinity > .2:
                    incoming[j].append((affinity,i))
                    outgoing[i].append((affinity,j))
        next_ids = []
        for j,b in enumerate(current):
            choices = sorted(incoming[j], reverse=True)
            if choices:
                score,i = choices[0]
                reverse = sorted(outgoing[i], reverse=True)
                runner = max(choices[1][0] if len(choices)>1 else 0,
                             reverse[1][0] if len(reverse)>1 else 0)
                if reverse[0][1] == j and score >= .5 and score-runner >= .12:
                    paths[i].append(b)
                    next_ids.append(i)
                    continue
                audit.append(dict(action="split", uid=b.uid, reason="weak_or_competing_overlap",
                                  best=score, runner=runner))
            next_ids.append(len(paths))
            paths.append([b])
        previous = next_ids
    return [tuple(path) for path in paths]


def evidence(left, right, horizon):
    """Image-space only. Evaluate motion in units of track height, never metres."""
    a,b = left[-1],right[0]
    dt = b.t-a.t
    if not 0 < dt <= horizon or (a.session,a.camera,a.epoch)!=(b.session,b.camera,b.epoch):
        return None
    x,y,w,h = shape(a)
    u,v,r,s = shape(b)
    scale = (h+s)/2
    size = abs(log(s/h)) + .5*abs(log(r/w))
    displacement = hypot(u-x,v-y)/scale
    if displacement > .35+2*dt or size > 1.2:
        return None
    def velocity(path):
        speeds = [((shape(q)[0]-shape(p)[0])/(q.t-p.t),
                   (shape(q)[1]-shape(p)[1])/(q.t-p.t))
                  for p,q in zip(path,path[1:])]
        if speeds:
            return tuple(median(z) for z in zip(*speeds))
    residuals = []
    for speed in (velocity(left[-6:]),velocity(right[:6])):
        if speed:
            dx,dy = speed
            residuals.append(hypot(u-x-dx*min(.3,dt),v-y-dy*min(.3,dt))/scale)
    quality = min(a.confidence,b.confidence)
    values = dict(position=displacement/(.18+min(dt,1)), size=size,
                  overlap=1-overlap(a,b), motion=sum(residuals)/len(residuals) if residuals else None)
    weights = dict(position=.35, size=.2, overlap=.25 if dt<=.2 else 0.,
                   motion=.2 if residuals else 0.)
    total = sum(weights.values())
    weights = {k:v/total for k,v in weights.items()}
    cost = sum(weights[k]*v for k,v in values.items() if v is not None)
    cost += .15*(1-quality)+.12*log(1+dt)+(.08 if not residuals else 0.)
    return dict(cost=cost, features=values, weights=weights, quality=quality, dt=dt,
                supported=quality>=.25 and (dt<=.2 or (len(left)>=3 and len(right)>=3)))
