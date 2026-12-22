"""QA-R19. Hai người khác nhau có đúng cùng tổng ở 150 pha."""
from unittest import TestCase
from scripts.core2 import exact_phases as m, windows, tabulate, catalog


class TestBinding(TestCase):
    def test_disjoint_cohorts_with_identical_totals(self):
        n, h = 300, 150
        truth = [[dict(id="a"), dict(id="b")] for _ in range(n)]

        def cohort(who):
            rows = [[dict(id="x"+k) for k in who] for _ in range(n)]
            pairs = [dict(enumerate(who)) for _ in range(n)]
            return m.bank(truth, rows, pairs, h, "test"), windows.tables(rows, truth, pairs)

        left, control = cohort("ab")
        a, first = cohort("a")
        b, second = cohort("b")
        p, q = m.compare(left, a), m.compare(left, b)
        self.assertEqual((p.common, q.common), (150, 150))
        self.assertNotEqual(p.intersection, q.intersection)
        self.assertEqual(p.control, q.control)
        self.assertEqual(p.candidate, q.candidate)
        self.assertEqual(p.all_points, q.all_points)
        common = (control[1] >= 0) & (first[1] >= 0)
        row = dict(common=150, lostStarts=150, newStarts=0, allPhases=windows.sweep(first, h),
                   controlCommon=windows.sweep(control, h, common), candidateCommon=windows.sweep(first, h, common))
        ref = dict(allPhases=windows.sweep(control, h))
        one = m.swept("test", h, control, first)
        two = m.swept("test", h, control, second)
        data, proof = m.bind(row, p, one)
        m.validate(proof, data, ref)
        with self.assertRaises(ValueError):
            m.validate(q, data, ref)
        with self.assertRaises(ValueError):
            m.bind(row, p, two)
        with self.assertRaises(ValueError):
            m.bind(data, q, two)
        with self.assertRaises(ValueError):
            m.bind(row, p, m.swept("different", h, control, first))

    def test_projection_artifacts(self):
        self.assertIn("K16R", catalog.registry())
        shared = dict(prediction="p", evidence="q", counts={})
        live = dict(shared, audit={"decisions": "a"})
        offline = dict(shared, decisions="d", transitions="t", segments="s")
        tabulate.expected_files("K16R", dict(live, position="pos"), "views_live")
        tabulate.expected_files("K16R", offline, "views_offline")
        for name, item in (("views_live", live), ("views_offline", dict(offline, position="x")),
                           ("views", dict(live, position="x"))):
            with self.assertRaises(ValueError):
                tabulate.expected_files("K16R", item, name)

    def test_offline_not_in_live_timing(self):
        params = {"modes": {"views_live": {"online": True, "wholeSession": False},
                            "views_offline": {"online": False, "wholeSession": True}}}
        data = dict(modes={"views_live": dict(fpsCompute=20,compute=dict(n=5,minimum=20,p50=45,p95=67,
                    maximum=90,totalMs=250)), "views_offline": dict(peer=2, lifted=3, arbitration=4, total=9)})
        _, online, fps = tabulate.latency("K16R", "views_live", data, 5, params, "seal")
        self.assertTrue(online)
        self.assertEqual(fps, 20)
        t, online, fps = tabulate.latency("K16R", "views_offline", data, 5, params, "seal")
        self.assertFalse(online)
        self.assertIsNone(fps)
        self.assertEqual(t["seconds"], 9)
