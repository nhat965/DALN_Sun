"""Postmortem only. Each SKU-day episode is a run within [06,22)."""
from dataclasses import dataclass

import numpy as np

from packages.dataset_manifest.freshretail import require
from .allocation_check import COOL, EXHAUSTED, H, HELD, ISSUED, K, LOW

EXHAUST = tuple(f"exhaust{h:02}" for h in range(6, 19))
FIELDS = ("storeDays", "issued", "early", "near", "false", "incompleteWork", "allEpisodes",
          "reachable", "opening", "noOrigin", "notFirst", "incompleteEpisodes", "below", "cooldown",
          "exhausted", "deferred", "idleDays", "fullDays", "duplicates", "overBudget", "signals",
          "heldOrigins", "cooldownOrigins", "outOfBudgetOrigins", *EXHAUST)
PAIRED = ("both", "p2Only", "p0Only", "neither", "nearToEarly", "earlyToNear", "bothEarly", "bothNear")
SEGMENTS = ("issued", "early", "near", "false", "reachable", "warned", "budgetMiss")


@dataclass
class Episodes:
    daily: np.ndarray
    paired: np.ndarray
    lead_at_episode: np.ndarray
    reachable: np.ndarray
    miss: dict
    issue: np.ndarray
    lead: np.ndarray
    day_spend: np.ndarray

    def slices(self, group, n):
        """Group-keyed totals on the same SKU-days. Never re-run a smaller budget."""
        # group has shape [day, SKU]. False alerts are attributed at origin.
        require(group.shape == self.reachable[:, 0].shape, "Group shape mismatch")
        bucket = group.ravel()
        per_sku = np.stack([self.issue.sum(2), (self.lead_at_episode >= 2).sum(2),
                            (self.lead_at_episode == 1).sum(2), (self.issue & (self.lead == 0)).sum(2),
                            np.broadcast_to(self.reachable.sum(1), self.issue[:, :, 0].shape),
                            (self.lead_at_episode > 0).sum(2), self.miss["exhausted"].sum(2)], axis=-1)
        out = np.zeros((n, len(self.issue), len(SEGMENTS)), dtype=np.int64)
        np.add.at(out, bucket, per_sku.transpose(1, 2, 0, 3).reshape(-1, len(self.issue), len(SEGMENTS)))
        return out

    def examples(self, store, products, variants, wanted):
        hit = self.lead_at_episode
        found = {}
        conditions = {"saved": (hit[2] > 0) & (hit[0] == 0),
                      "lost": (hit[0] > 0) & (hit[2] == 0), "near": hit[2] == 1}
        for kind, condition in conditions.items():
            if kind not in wanted or not condition.any():
                continue
            day, slot, i = map(int, np.unravel_index(condition.argmax(), condition.shape))
            def explain(a):
                wait = int(hit[a, day, slot, i])
                if wait:
                    return {"reason": "EARLY" if wait >= 2 else "NEAR", "hour": slot + 6 - wait}
                return {"reason": next(k for k, m in self.miss.items() if m[a, day, slot, i]), "hour": None}

            found[kind] = {"store": store, "dayOffset": day, "onset": slot+6, "product": int(products[i]),
                           "policies": {arm: explain(a) for a, arm in enumerate(variants[:4])}}
        return found


def adjudicate(stock, lead, trace):
    """An alert can consume only the first onset. Deferred rows are not misses."""
    arms = len(trace)
    days, width, n = stock.shape
    require(width == 16 and trace.shape == (arms, days, H, n, ), "Clock or catalog mismatch")
    reasons = trace % 8
    issue = reasons == ISSUED
    spend = issue.sum(3).cumsum(2)
    full = spend[:, :, -1] == K
    exhaust = (spend == K) & (np.diff(spend, axis=2, prepend=0) > 0)
    runs = stock == 1
    # A gap breaks continuity. A following 1 cannot establish an exact transition.
    onset = runs.copy()
    onset[:, 1:] &= ~runs[:, :-1]
    opening = np.zeros_like(onset)
    opening[:, 0] = onset[:, 0]
    unknown = np.zeros_like(onset)
    unknown[:, 1:] = (stock[:, :-1] > 1) & onset[:, 1:]
    any_origin = np.zeros_like(onset)
    reachable = np.zeros_like(onset)
    incomplete = np.zeros_like(onset)
    shape = (arms, *onset.shape)
    high = np.zeros_like(onset)
    matched = np.zeros(shape, dtype=np.uint8)
    hits = np.zeros(shape, dtype=np.uint8)
    held, spent, suppressed = [np.zeros(shape, dtype=bool) for _ in range(3)]
    origin = stock[:, :H] == 0
    for step in range(1, 4):
        target = slice(step, H+step)
        first = origin & (lead == step)
        reachable[:, target] |= first
        any_origin[:, target] |= origin
        incomplete[:, target] |= origin & (lead < 0)
        high[:, target] |= first & (reasons[0] > LOW)
        for dst, code in [(held, HELD), (spent, EXHAUSTED), (suppressed, COOL)]:
            dst[:, :, target] |= first & (reasons == code)
        credited = first & issue
        matched[:, :, target] = np.where(credited, step, matched[:, :, target])
        hits[:, :, target] += credited
    require(not (reachable & ~onset).any(), "Matched an ongoing outage")
    incomplete = onset & ~opening & ~reachable & (incomplete | unknown)
    no_origin = onset & ~opening & ~incomplete & ~any_origin
    not_first = onset & ~opening & ~incomplete & any_origin & ~reachable
    missed = reachable & (matched == 0)
    miss = {"below": missed & ~high,
            "cooldown": missed & high & suppressed & ~held & ~spent,
            "exhausted": missed & high & spent & ~held,
            "deferred": missed & high & held}
    require(np.array_equal(sum(m.astype(int) for m in miss.values()), missed.astype(int)), "Incomplete attribution")
    require(np.array_equal(reachable.astype(int) + no_origin + not_first + incomplete + opening,
                           onset.astype(int)), "Incomplete onset accounting")

    def count(x):
        return x.sum(axis=(-1, -2))

    def shared(x):
        return np.broadcast_to(count(x), (arms, days))

    arrays = [np.ones((arms, days), dtype=int), count(issue), count(matched >= 2), count(matched == 1),
              count(issue & (lead == 0)), count(issue & (lead < 0)), shared(onset), shared(reachable),
              shared(opening), shared(no_origin), shared(not_first), shared(incomplete),
              *(count(m) for m in miss.values()), spend[:, :, -1] == 0, full, count(hits > 1),
              spend[:, :, -1] > K, count(reasons > LOW), count(reasons == HELD),
              count(reasons == COOL), count(reasons == EXHAUSTED), *exhaust.transpose(2, 0, 1)]
    daily = np.stack(arrays, axis=-1)
    require(daily.shape == (arms, days, len(FIELDS)), "Daily dimensions")
    require((daily[:, :, 1] == daily[:, :, 2:6].sum(2)).all() and not (hits > 1).any(), "Duplicate or lost work")
    require((spend <= K).all(), "Over daily budget")
    p0, p2 = matched[0], matched[2]
    paired = np.stack([count(x) for x in [(p0 > 0) & (p2 > 0), (p2 > 0) & (p0 == 0),
                       (p0 > 0) & (p2 == 0), reachable & (p0 == 0) & (p2 == 0),
                       (p0 == 1) & (p2 >= 2), (p0 >= 2) & (p2 == 1),
                       (p0 >= 2) & (p2 >= 2), (p0 == 1) & (p2 == 1)]], axis=-1)
    require((paired[:, :4].sum(1) == count(reachable)).all(), "Unpaired episode")
    return Episodes(daily, paired, matched, reachable, miss, issue, lead, spend)
