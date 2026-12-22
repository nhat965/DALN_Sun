"""R11. Không chấp nhận tệp danh mục lệch với mã ghim."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from scripts.core2 import isolate


class TestExtraRegistry(TestCase):
    def test_reject_modified_registry_and_drift(self):
        with TemporaryDirectory() as d:
            tree = Path(d)
            cat = tree/"scripts/core2/catalog.py"
            cat.parent.mkdir(parents=True)
            reg = tree/isolate.REGISTRY
            cat.write_bytes(Path(isolate.catalog.__file__).read_bytes())
            reg.write_bytes(isolate.catalog.REGISTRY.read_bytes())
            isolate.verify_registry(tree)
            reg.write_bytes(b"{}")
            with self.assertRaisesRegex(ValueError,"băm"):
                isolate.verify_registry(tree)
            cat.write_bytes(b"")
            with self.assertRaisesRegex(ValueError,"trùng Git"):
                isolate.verify_registry(tree)
