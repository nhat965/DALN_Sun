"""Kiểm thử âm theo phản biện R07."""
import gzip
from pathlib import Path
import tempfile
from unittest import TestCase, mock

from scripts.core2 import approvals, edge_model, edge_score, evidence, runtime, signed


class TestRecheck(TestCase):
    def test_verify_all_scores_before_reading_labels(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            index = {}
            for k in ("retail0-c", "64am-retail_1"):
                p = root/k/"scores.jsonl.gz"
                p.parent.mkdir()
                p.write_bytes(gzip.compress(b"[]\n"))
                index[k] = dict(trainedOn=edge_model.fold(k), scores=runtime.pin(p))
            snapshots = evidence.edges(root, index, edge_model.fold)
            p.write_bytes(gzip.compress(b"[1]\n"))
            self.assertEqual(list(evidence.records(snapshots[k])), [[]])
            cfg = dict(upstream=edge_model.canonical(), reference=approvals.CONTROL,
                       fit={key: min(approved) for key, approved in approvals.FIT.items()})
            sealed = dict(config=cfg, index=index)
            with mock.patch.object(edge_score.score, "validate", return_value=(sealed, {})), \
                    mock.patch.object(edge_score.score, "settings", return_value={}), \
                    mock.patch.object(edge_score.score.metric, "cohort") as cohort:
                with self.assertRaisesRegex(ValueError, "băm"):
                    edge_score.run(root, root, "mock", root/"invalid.json")
                cohort.assert_not_called()

    def test_signed_checks_the_compressed_bytes_first(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"scores.jsonl.gz"
            path.write_bytes(b"invalid")
            with self.assertRaisesRegex(ValueError, "băm"):
                signed.batch(path, None, None, {"scores": "bad"}, "retail0-c", {}, None, None, None, None)

    def test_reject_incomplete_and_new_unapproved_files(self):
        train = "retail0-c"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            payload = dict(train=train, input="source", release=False, recording="63am",
                           config=edge_model.canonical(), models={k: {} for k in edge_model.link.SETS},
                           eligible=5, voted=3, positive=2)
            pin = runtime.write(root/"fit.json", payload)
            with self.assertRaisesRegex(ValueError, "duyệt"):
                edge_model.read(root, pin, "64am-retail_1", {train: {"trace": "source"}})
            with self.assertRaisesRegex(ValueError, "nhãn"):
                edge_model.validate_fit(payload, train, "source")
            complete = dict(payload, trainer=approvals.TRAINER, label="D16-reconstructed", targets={"bad": 1}, l2=1.)
            with self.assertRaisesRegex(ValueError, "nhãn"):
                edge_model.validate_fit(complete, train, "source")
            with self.assertRaises(ValueError):
                edge_model.read(root, min(approvals.FIT["64am-retail_1"]), "64am-retail_1", {})
