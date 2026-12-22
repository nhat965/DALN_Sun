"""Đăng ký đủ cả hai chế độ và phạm vi thời gian riêng K20."""
from unittest import TestCase

from scripts.core2 import catalog, tabulate


class ContextCatalog(TestCase):
    def test_ledgers(self):
        self.assertIn("K20", catalog.registry())
        base = dict(prediction="p", evidence="r", counts={})
        live = dict(base, audit=dict(decisions="d"), exchange="x")
        offline = dict(base, decisions="d", segments="s", transitions="t")
        tabulate.expected_files("K20", live, "joint_live")
        tabulate.expected_files("K20", offline, "joint_offline")
        for arm, fields in (("joint_live", dict(base, audit=live["audit"])),
                            ("joint_offline", dict(offline, exchange="x")),
                            ("joint_live", dict(live, position="y")),
                            ("joint", live)):
            with self.subTest(arm=arm), self.assertRaises(ValueError):
                tabulate.expected_files("K20", fields, arm)

    def test_wall_time_is_not_eligible_as_live_fps(self):
        modes = dict(joint_live=dict(online=True, wholeSession=False),
                     joint_offline=dict(online=False, wholeSession=True))
        cfg = dict(modes=modes, timingScope="shared_feature_time_once_per_arm_without_io")
        times = dict(joint_live=dict(fpsCompute=25, compute=dict(n=10, minimum=30, maximum=60,
                     p50=40, p95=55, totalMs=400)), joint_offline=dict(peer=1, lifted=2, arbitration=2, total=5))
        info = dict(modes=times, liveBatchWithReadAudit=3, allModesWallSeconds=9)
        live, now, hz = tabulate.latency("K20", "joint_live", info, 10, cfg, "seal")
        self.assertTrue(now)
        self.assertEqual(hz, 25)
        self.assertIn("trích chung", live["scope"])
        late, now, hz = tabulate.latency("K20", "joint_offline", info, 10, cfg, "seal")
        self.assertFalse(now)
        self.assertIsNone(hz)
        self.assertEqual(late["seconds"], 5)
        for data, spec in ((dict(info, allModesWallSeconds=2), cfg),
                           (dict(info, allModesWallSeconds=float("inf")), cfg),
                           (info, dict(cfg, timingScope="wrong"))):
            with self.assertRaises(ValueError):
                tabulate.latency("K20", "joint_live", data, 10, spec, "seal")
