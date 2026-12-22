"""Kiểm phụ thuộc nguồn cục bộ đã ghim. Không cài, không nhập module ngoài, không tự giải nén."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import zipfile

from scripts.core2 import runtime


LOCK = runtime.ROOT/"reports/research/core2_20261222/DEPENDENCIES.json"


def within(key):
    path = PurePosixPath(key)
    if (not key.isascii() or not key.startswith(("packages/", "scripts/")) or not key.endswith((".py", ".mjs"))
            or any(not p.replace("_", "").replace(".", "").isalnum() or p in (".", "..") for p in path.parts)
            or path.as_posix() != key or path.is_absolute()):
        raise ValueError("Đường dẫn phụ thuộc không hợp lệ")
    dest = runtime.ROOT/key
    if not dest.resolve().is_relative_to(runtime.ROOT) or dest.is_symlink():
        raise ValueError("Tệp ngoài dự án")
    return dest


def validate_archive(path, index):
    expected = {k: v for k, v in index.items() if v["externalWorktree"]}
    with zipfile.ZipFile(path) as source:
        if sorted(source.namelist()) != sorted(expected):
            raise ValueError("Thiếu hoặc trùng phụ thuộc trong gói")
        for name, spec in expected.items():
            within(name)
            if (source.getinfo(name).file_size != spec["bytes"] or spec["bytes"] > 500000
                    or hashlib.sha256(source.read(name)).hexdigest() != spec["sha256"]):
                raise ValueError("Mã nguồn trong gói khác bản đã ghim "+name)
    return len(expected)


def run(mode, path=None, archive=None, create=None):
    record = json.loads(LOCK.read_bytes())
    index = record["files"]
    if record["release"] is not False or not index:
        raise ValueError("Sai hợp đồng phụ thuộc")
    if create or archive:
        if mode != "all":
            raise ValueError("Phải kiểm đủ tập phụ thuộc khi kiểm gói")
    wanted = list(index) if mode == "all" else record["groups"][mode]
    if not wanted or len(set(wanted)) != len(wanted):
        raise ValueError("Sai tập kiểm")
    if archive:
        print("Nội dung gói đã xác minh", validate_archive(archive, index), runtime.pin(archive))
    invalid = []
    for name in wanted:
        leaf = within(name)
        if not leaf.is_file() or runtime.pin(leaf) != index[name]["sha256"]:
            invalid.append(name)
    if invalid:
        raise ValueError("Thiếu hoặc khác bản ghim "+", ".join(invalid))
    print("Khớp nguồn cục bộ", mode, len(wanted))
    if create:
        if create.suffix != ".zip" or not create.resolve().is_relative_to((runtime.ROOT/".cache").resolve()):
            raise ValueError("Gói phụ thuộc riêng chỉ được lưu ở thư mục cache tại máy")
        with zipfile.ZipFile(create, "x") as target:
            for name in wanted:
                if index[name]["externalWorktree"]:
                    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                    info.create_system = 0
                    target.writestr(info, within(name).read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
        print("Đã kiểm gói mới", validate_archive(create, index), runtime.pin(create))
    if path:
        print(runtime.write(path, dict(checked=len(wanted), group=mode, manifest=runtime.pin(LOCK),
                                       archive=runtime.pin(create or archive) if create or archive else None,
                                       release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--mode", choices=("synthetic", "all"), default="all")
    p.add_argument("--out", type=Path)
    g = p.add_mutually_exclusive_group()
    g.add_argument("--create", type=Path)
    g.add_argument("--archive", type=Path)
    args = p.parse_args()
    run(args.mode, args.out, args.archive, args.create)
