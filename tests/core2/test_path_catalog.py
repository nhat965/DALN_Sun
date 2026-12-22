"""Q12. Từ chối dấu vết không đầy đủ và thời gian sai miền."""
from unittest import TestCase

from scripts.core2 import catalog, tabulate, path_replay


class PathCatalog(TestCase):
    def test_files(self):
        fields = dict(prediction="a",evidence="b",transitions="c",paths="d",counts={})
        tabulate.expected_files("K19",fields,"control")
        for key in fields:
            with self.assertRaises(ValueError):
                tabulate.expected_files("K19",{k:v for k,v in fields.items() if k!=key},"control")
        with self.assertRaises(ValueError):
            tabulate.expected_files("K19",dict(fields,audit={}),"consensus")
        self.assertIn("K19",catalog.registry())

    def test_latency(self):
        cfg = path_replay.config()
        info = dict(elapsed=dict(witness=.7))
        timing,live,hz = tabulate.latency("K19","witness",info,500,cfg,"seal")
        self.assertFalse(live)
        self.assertEqual(timing["seconds"],.7)
        self.assertIsNone(hz)
        info["elapsed"]["witness"] = float("nan")
        with self.assertRaises(ValueError):
            tabulate.latency("K19","witness",info,500,cfg,"seal")
