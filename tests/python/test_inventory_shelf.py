"""Offline safety checks with small synthetic responses. No media or network required."""
import hashlib
import io
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipInfo

from packages.dataset_manifest import inventory as source, inventory_shelf as shelf
from packages.dataset_validation.inventory_shelf import contract, parse_name, parse_points


class ShelfTransfer(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.dest = self.root / "archive.zip"
        self.partial = self.root / "quarantine-12345678.part"
        self.partial.write_bytes(b"ab")
        self.resume = (self.partial.name, source.sha(self.partial))
        self.spec = dict(bytes=5, sha256=hashlib.sha256(b"abcde").hexdigest())
        self.url = "https://example.org/fixture.zip"
        self.enterContext(patch.object(source.time, "sleep"))
        self.reserved = self.enterContext(patch.object(source, "reserve"))

    def transfer(self):
        source._download_fixed(self.dest, self.spec, self.url, chunked=True, resume=self.resume)

    def response(self, header, data):
        stream = io.BytesIO(data)
        stream.url, stream.status, stream.headers = self.url, 206, {"Content-Range": header}
        return stream

    def test_bad_range_and_truncation_before_verified_publication(self):
        with patch.object(source.urllib.request, "urlopen", side_effect=[
            self.response("bytes 0-4/5", b"abcde"), self.response("bytes 2-4/5", b"c"),
            self.response("bytes 3-4/5", b"de")
        ]) as http:
            self.transfer()
        self.assertEqual([call.args[0].get_header("Range") for call in http.call_args_list],
                         ["bytes=2-4", "bytes=2-4", "bytes=3-4"])
        self.reserved.assert_any_call(3, raw=True)
        self.assertEqual(self.dest.read_bytes(), b"abcde")
        self.assertFalse(self.partial.exists())

    def test_wrong_prefix_and_wrong_final_digest_remain_isolated(self):
        for name, sig in (("../"+self.partial.name, self.resume[1]), (self.partial.name, "wrong")):
            with self.assertRaises(ValueError):
                source._prefix(self.dest, self.spec, name, sig)
        with patch.object(source.urllib.request, "urlopen", return_value=self.response("bytes 2-4/5", b"def")):
            with self.assertRaisesRegex(ValueError, "quarantine"):
                self.transfer()
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.partial.read_bytes(), b"abdef")

    def test_valid_transfer_cannot_replace_existing_archive(self):
        self.dest.write_bytes(b"other")
        with patch.object(source.urllib.request, "urlopen", return_value=self.response("bytes 2-4/5", b"cde")):
            with self.assertRaises(ValueError):
                self.transfer()
        self.assertEqual(self.dest.read_bytes(), b"other")
        self.assertEqual(self.partial.read_bytes(), b"abcde")

    def test_pairing_is_scoped_and_never_repairs_labels_or_uses_marked_images(self):
        self.assertEqual(contract()["configuration"]["binding"], "UNBOUND")
        frame = "AgriShelf /Labeled/IntelSense/Apple/A.png"
        marked = "AgriShelf /Labeled/IntelSense/Apple Centroids/A_centroids_with_boxes.jpg"
        label = "AgriShelf /Labeled/IntelSense/Apple Centroids/A_centroids.txt"
        group, role = parse_name(frame)
        self.assertEqual(role, "frame")
        self.assertEqual(parse_name(marked), (group, "overlay"))
        self.assertEqual(parse_name(label), (group, "text"))
        self.assertNotEqual(parse_name(label.replace("Apple", "Orange"))[0], group)
        self.assertNotEqual(parse_name(label.replace("IntelSense", "Smartphone"))[0], group)
        self.assertEqual(parse_points(b"0, 127\n2, 3\n"), ([(0,127), (2,3)], None))
        for raw, reason in [(b"11, 0\n11, 0", "repeated"), (b"20, 1\n43, ", "malformed"),
                            (b"", "empty"), (b"128, 96", "outside")]:
            self.assertEqual(parse_points(raw), (None, reason))

    def test_directory_bombs_and_unsafe_paths(self):
        self.assertEqual(source.sha(shelf.MANIFEST), shelf.PIN)
        self.assertEqual(shelf.validate_directory([ZipInfo("set/a.txt")])["extractedBytes"], 0)
        link = ZipInfo("link")
        link.external_attr = stat.S_IFLNK << 16
        large = ZipInfo("huge.txt")
        large.file_size = 65537
        for entries in ([ZipInfo("../danger")], [ZipInfo("/absolute")], [ZipInfo("c:x")],
                        [link], [large], [ZipInfo("duplicate")]*2, [ZipInfo("a\\bad")]):
            with self.assertRaises(ValueError):
                shelf.validate_directory(entries)
