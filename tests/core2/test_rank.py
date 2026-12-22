"""Hồi quy K06. Không lấy hiệu quả mô phỏng thay kiểm chứng chéo phiên."""
from dataclasses import replace
from math import dist
from unittest import TestCase

from scripts.core2 import fit_rank, rank_labels as truth
from packages.core2 import intervals, ranking


def example(n=46):
    series, starts = [], []
    for t in range(n):
        series.append([dict(id=g, x=t*.02, y=.2*i, sources=[[1, g]]) for i, g in enumerate("ab")])
        starts.append({(1, g): 0 for g in "ab"})
    return series, intervals.collect(series, starts, 15, whole=True)


class RankTest(TestCase):
    def test_unknown_mixed_out_of_training(self):
        rows, whole = example(16)
        parts = ranking.split(whole, 15, 0)
        hits = [{0: 12, 1: 13} for _ in rows]
        votes = [{(1, "a"): 12, (1, "b"): 13} for _ in rows]
        self.assertEqual(truth.assess(parts, hits, votes)[0], {0: 12, 1: 13})
        votes[4][1, "a"] = 13
        self.assertEqual(truth.assess(parts, hits, votes)[0], {1: 13})
        hits[4][1] = 12
        self.assertFalse(truth.assess(parts, hits, votes)[0])
        self.assertFalse(truth.links({(0, 1): ()}, {1: 13}))

    def test_renaming_sources_does_not_change_features(self):
        _, whole = example()
        parts = ranking.split(whole, 15, 0)
        shifted = [replace(s, parent="z"+s.parent, points=tuple(replace(p, xy=(p.xy[0]+2, p.xy[1]-3),
                     tracks=frozenset((c+2, x+x, t) for c, x, t in p.tracks)) for p in s.points)) for s in parts]
        a = ranking.candidates(parts, 15)
        b = ranking.candidates(shifted, 15)
        self.assertEqual(set(a), set(b))
        for q, row in a.items():
            self.assertEqual(len(row), len(ranking.FEATURES)+1)
            self.assertLess(dist(row, b[q]), 1e-10)
        self.assertFalse(any(parts[i].last >= parts[j].first for i, j in a))

    def test_15_phases_conserve_samples(self):
        rows, whole = example()
        for k in range(15):
            parts = ranking.split(whole, 15, k)
            edges = ranking.candidates(parts, 15)
            model = ranking.Model("rank", -1., (0.,)*len(ranking.FEATURES))
            result, edits, stats, _ = ranking.predict(rows, parts, edges, model)
            self.assertFalse(edits)
            self.assertEqual(stats["selected"], 0)
            self.assertEqual([len(f) for f in result], [len(f) for f in rows])
        for k in (-1, 15, True):
            with self.assertRaises(ValueError):
                ranking.split(whole, 15, k)

    def test_synthetic_fit_and_ranking(self):
        rows, whole = example()
        parts = ranking.split(whole, 15, 0)
        edges = ranking.candidates(parts, 15)
        known = truth.links(edges, {i: v.parent for i, v in enumerate(parts)})
        self.assertTrue(list(truth.contrasts(known)))
        for mode in ranking.MODES:
            f = fit_rank.fit([(edges, known)], mode)
            model = ranking.Model(mode, f["intercept"], tuple(f["weights"]))
            self.assertGreater(model.value(edges[0, 2]), model.value(edges[0, 3]))
            _, changes, stats, _ = ranking.predict(rows, parts, edges, model)
            self.assertEqual(stats["new"], 2)
            self.assertFalse(changes)
            if mode != "rank_memory":
                self.assertEqual(model.value(edges[0, 2]), model.value((*edges[0, 2][:-1], 0)))

    def test_invalid_model_or_missing_negative(self):
        with self.assertRaises(ValueError):
            ranking.Model("rank", 0., ())
        with self.assertRaises(ValueError):
            fit_rank.fit([], "rank")
