"""Kiểm lại WILDTRACK sau lỗi CRC. Giữ nguyên scorer, dữ liệu và mọi điều kiện chặn."""
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import argparse
import zlib
from unittest.mock import patch

from scripts import wildtrack_fetch as wt
from . import runtime, transfer_wild as driver


def valid(data, meta):
    return len(data) == meta[4] and zlib.crc32(data) == meta[2]


def read_checked(path, stream, item, retries, expected=None):
    """Một lần đọc lỗi không được đưa vào detector. Phải có hai lần mở riêng trùng nhau."""
    def read(file):
        data = wt.payload(file, *item)
        if not valid(data, item[2]):
            raise ValueError("Sai CRC hoặc độ dài")
        if expected is not None and sha256(data).hexdigest() != expected:
            raise ValueError("Dữ liệu khác lượt kiểm trước")
        return data
    try:
        return read(stream)
    except (OSError, ValueError, zlib.error) as exc:
        retries.append(dict(member=item[0], exception=type(exc).__name__))
        print("Đọc lại sau lỗi",item[0],type(exc).__name__,flush=True)
    with path.open("rb") as a, path.open("rb") as b:
        left, right = read(a), read(b)
    if left != right or not valid(left, item[2]):
        raise ValueError("Hai lần kiểm độc lập không cùng dữ liệu")
    return left


def index(path):
    if path.stat().st_size != wt.N or runtime.pin(path) != wt.PIN:
        raise ValueError("Sai SHA-256 toàn bộ ZIP")
    with path.open("rb") as stream:
        items = list(wt.directory(stream))
    entries = {e[0]:e for e in items}
    if len(entries) != len(items):
        raise ValueError("Trùng tên")
    return entries


def verify(path, out):
    """Quét trước ảnh và hiệu chuẩn. Không đọc tệp nhãn trước lúc niêm phong."""
    entries = index(path)
    out.mkdir(parents=True,exist_ok=False)
    digests, retries = {}, []
    with path.open("rb") as src:
        for key, item in entries.items():
            if not key.startswith(("Wildtrack_dataset/Image_subsets/","Wildtrack_dataset/calibrations/")):
                continue
            if key.endswith("/") or key.endswith("00002000.png"):
                continue
            digests[key] = sha256(read_checked(path,src,item,retries)).hexdigest()
            if len(digests)%400 == 0:
                print("Đã xác minh",len(digests),flush=True)
    required = {f"Wildtrack_dataset/Image_subsets/C{c}/{t:08d}.png" for c in range(1,8) for t in range(0,2000,5)}
    if not required <= digests.keys() or entries != index(path):
        raise ValueError("Thiếu ảnh hoặc danh mục thay đổi")
    stamp = runtime.write(out/"index.json",digests)
    print(runtime.write(out/"seal.json",dict(images=len(required),archive=wt.PIN,index=stamp,
          code=runtime.pin(Path(__file__)),loader=runtime.pin(Path(wt.__file__)),retries=retries,release=False)))


@contextmanager
def verified(path, proof, sha):
    config = runtime.verify(proof/"seal.json",sha)
    if (config["archive"] != wt.PIN or config["code"] != runtime.pin(Path(__file__))
            or config["loader"] != runtime.pin(Path(wt.__file__)) or config["images"] != 2800):
        raise ValueError("Sai biên nhận ảnh WILDTRACK")
    digests = runtime.verify(proof/"index.json",config["index"])
    checks, retries = set(), []
    @contextmanager
    def reader(archive, loader):
        if archive != path or loader is not wt:
            raise ValueError("Đổi nguồn WILDTRACK")
        entries = index(archive)
        with archive.open("rb") as stream:
            def read(name):
                key = "Wildtrack_dataset/"+name
                label = name.startswith("annotations_positions/")
                if not label and key not in digests:
                    raise ValueError("Không có băm ảnh hoặc hiệu chuẩn")
                data = read_checked(archive,stream,entries[key],retries,digests.get(key))
                checks.add(key)
                return data
            yield read
        if entries != index(archive):
            raise ValueError("Tệp thay đổi khi đọc")
    with patch.object(driver,"reader",reader):
        yield dict(preflight=sha,release=False,retries=retries)
    if (sum("/Image_subsets/" in k for k in checks)!=2800 or
            sum("/annotations_positions/" in k for k in checks)!=400):
        raise ValueError("Thiếu mục đã đọc")


def run(path, proof, sha, out):
    with verified(path,proof,sha) as audit:
        driver.run(out,path)
    audit["metrics"] = runtime.pin(out/"metrics.json")
    print(runtime.write(out/"integrity.json",audit))


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("out",type=Path)
    p.add_argument("--archive",type=Path,default=wt.ZIP)
    p.add_argument("--proof",type=Path)
    p.add_argument("--sha")
    a=p.parse_args()
    if a.proof is None and a.sha is None:
        verify(a.archive,a.out)
    elif a.proof is not None and a.sha:
        run(a.archive,a.proof,a.sha,a.out)
    else:
        p.error("Cần cả thư mục và SHA của lần quét trước")
