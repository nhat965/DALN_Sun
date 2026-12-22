"""Q05. Khóa tệp quyết định và phân biệt đối chứng đã tính sẵn với thời gian chạy."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import catalog, tabulate, runtime


class TestCrossingCatalog(TestCase):
    def test_auxiliary_files_required(self):
        entries = catalog.registry()
        for name, kinds in (("K12", ("crossing",)), *((k, ("segments", "transitions")) for k in ("K13", "K14", "K14R"))):
            self.assertEqual(entries[name]["locked"], "seal")
            with TemporaryDirectory() as d:
                folder = Path(d)/name/"retail0-c"
                folder.mkdir(parents=True)
                files = {"counts": {}}
                for k, suffix in [("prediction", ".json"), ("evidence", ".jsonl.gz"),
                                  *((s, "-"+s+".json") for s in kinds)]:
                    f = folder/("owner"+suffix)
                    f.write_bytes(k.encode())
                    files[k] = runtime.pin(f)
                def verify():
                    tabulate.verify_files(Path(d), name, "retail0-c", "owner", files)
                verify()
                for k in kinds:
                    content = files.pop(k)
                    with self.assertRaisesRegex(ValueError, "Thiếu"):
                        verify()
                    files[k] = "0"*64
                    with self.assertRaisesRegex(ValueError, "Sai tệp"):
                        verify()
                    files[k] = content

    def test_read_only_control(self):
        data = {"elapsed": {"owner": .23}}
        params = {"modes": {"owner": {"online": False}}}
        for name, expected in (("K12", .23), ("K13", None), ("K14", .23), ("K14R", .23)):
            timing, online, fps = tabulate.latency(name, "owner", data, 8, params, "seal")
            self.assertEqual(timing["seconds"], expected)
            self.assertFalse(online)
            self.assertIsNone(fps)
