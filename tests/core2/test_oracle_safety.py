"""R09. Hai ma trận cùng tổng không nhất thiết có cùng cận."""
from types import SimpleNamespace
from unittest import TestCase, mock

from scripts.core2 import ceilings, optimizer, path_oracle


class TestGuard(TestCase):
    def test_same_counts_wrong_graph(self):
        values = [[2, 1, 1], [0, 2, 0]]
        parts = [SimpleNamespace(parent=str(i), points=[]) for i in range(3)]
        a, b = [(0, 2)], [(0, 1)]
        x = path_oracle.bounds(values, a)
        y = path_oracle.bounds(values, b)
        self.assertEqual((x["relaxed"], y["relaxed"]), (5, 5))
        self.assertEqual((x["lower"], y["upper"]), (5, 4))
        record = {"graph": ceilings.fingerprint(parts, values, a)}
        for p, w, edges in ((parts, values, b), (parts[::-1], values, a), (parts, values[::-1], a)):
            with self.assertRaisesRegex(ValueError, "đồ thị"):
                ceilings.require_same(record, ceilings.fingerprint(p, w, edges))
        with self.assertRaises(ValueError):
            ceilings.require_same({}, record["graph"])

    def test_partial_witness_no_longer_counted_as_full(self):
        rows = [[dict(id=g, sources=[[1, "a"], [2, "b"]])] for g in ("old", "new")]
        result = [[dict(p[0], id="a")] for p in rows]
        t = {(1, "a"): 11, (2, "b"): 11}
        hits = [{0: 11}]*2
        report = ceilings.links(rows, result, hits, [t, {(1, "a"): 11}])
        self.assertEqual((report["sameVoted"], report["samePartial"]), (0, 1))
        self.assertEqual(report["rightPartial"], 1)
        self.assertEqual(ceilings.links(rows, result, hits, [t, t])["sameVoted"], 1)

    def test_solver_failure_not_a_certificate(self):
        failed = SimpleNamespace(success=False, status=4, message="lỗi", x=[])
        for name, fn in (("milp", optimizer.integral), ("linprog", optimizer.linear)):
            with mock.patch.object(optimizer, name, return_value=failed) as backend:
                with self.assertRaises(ArithmeticError):
                    fn([], None, None)
                self.assertEqual(backend.call_args.kwargs["options"]["threads"], 1)
