"""R11. Dựng cây kiểm chứng trong cache từ Git và gói đã xác nhận. Chỉ chạy mô phỏng."""
import argparse
import io
from pathlib import Path
import subprocess
import sys
import zipfile

from . import preflight, runtime

LOCK = "47889d197965b15469a054d6032599d338ee8b48666d8a26fb6bfe5a57c63ccf"
ARCHIVE = "60338be4932a10b86894ddc8d91a963c496f0505b530c7bce9db099f72e0c7c2"
INPUTS = "acc5012e07f1f3ba029efcedb23ce346b2ec60209589a42c79ce442a88ad435b"
REFERENCES = "a5f8f3e2b607ac7b35127b72f9406213f3e18013a0fc6cf86e115fe49854c257"
PREDICTION = "bbee2754fcc7954dc5c2079ed7fa30f53d0c096261ccd8273c03b1bf1876659e"
SCORE = "27e924bc2b8f6b22098fab33bb54217783bb2d7514479d8c4156a12f157d12c7"
ROOTS = ("packages/core2/", "scripts/core2/", "tests/core2/")
MANIFEST = "reports/research/core2_20261222/DEPENDENCIES.json"
BOOT = """
import pathlib, runpy, sys
code, repo, target = pathlib.Path.cwd().resolve(), pathlib.Path(sys.argv[1]).resolve(), sys.argv[2]
def allowed(p):
    x=pathlib.Path(p).resolve()
    return x.is_relative_to(code) or x.is_relative_to(repo/'.tools') or not x.is_relative_to(repo)
sys.path[:] = [str(code), str(repo/'.tools/ss-cu121'),str(repo/'.tools/ss-box-test')]+[p for p in sys.path if allowed(p)]
sys.argv=sys.argv[2:]
try:
    runpy.run_module(target, run_name='__main__', alter_sys=True)
finally:
    for k,m in list(sys.modules.items()):
        f=getattr(m,'__file__',None)
        if f and not allowed(f):
            raise RuntimeError('Nhập nguồn từ cây chính '+k)
"""


def emit(tree, key, data):
    path = tree/key
    if not path.resolve().is_relative_to(tree) or path.is_symlink():
        raise ValueError("Đích ngoài thư mục riêng")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as out:
        out.write(data)


def materialize(out, archive):
    if not out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()) or out.exists():
        raise ValueError("Cần thư mục mới riêng trong .cache")
    record = runtime.verify(preflight.LOCK, LOCK)
    files = record["files"]
    blob = archive.read_bytes()
    import hashlib
    if hashlib.sha256(blob).hexdigest() != ARCHIVE:
        raise ValueError("Gói cục bộ chưa ghim")
    preflight.validate_archive(io.BytesIO(blob), files)
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, cwd=runtime.ROOT).strip()
    public = [k for k, v in files.items() if not v["externalWorktree"]]
    pack = subprocess.check_output(["git", "-c", "core.autocrlf=false", "archive", "--format=zip", commit, "--",
                                    *ROOTS, MANIFEST, *public], cwd=runtime.ROOT)
    tree = (out/"source").resolve()
    tree.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(pack)) as repo:
        for e in repo.infolist():
            name = e.filename
            if e.is_dir():
                continue
            if name not in files and name != MANIFEST:
                if not name.startswith(ROOTS) or not name.endswith((".py", ".mjs")):
                    raise ValueError("Ngoài danh sách nguồn cho phép "+name)
            emit(tree, name, repo.read(e))
    if runtime.pin(tree/MANIFEST) != LOCK:
        raise ValueError("Git không chứa bản kê đúng SHA")
    with zipfile.ZipFile(io.BytesIO(blob)) as extra:
        for k in extra.namelist():
            emit(tree, k, extra.read(k))
    if any(runtime.pin(tree/k) != v["sha256"] for k, v in files.items()):
        raise ValueError("Phụ thuộc bị đổi byte trong khi tách")
    return tree, commit


def isolated(tree, target, *args):
    cmd = [sys.executable, "-I", "-B", "-X", "utf8", "-c", BOOT, str(runtime.ROOT), target, *map(str, args)]
    subprocess.run(cmd, cwd=tree, timeout=600, check=True)


def run(base, out, suite=False):
    base, out = base.resolve(), out.resolve()
    tree, commit = materialize(out, base/"local-dependencies-R11.zip")
    print("Cây kiểm tra tại", commit, flush=True)
    isolated(tree, "scripts.core2.preflight", "--mode", "all")
    pred = out/"E01"
    inputs = base/"E01-input"
    isolated(tree, "scripts.core2.end_to_end", inputs/"inputs", INPUTS, pred)
    runtime.verify(pred/"seal.json", PREDICTION)
    isolated(tree, "scripts.core2.journey", pred, PREDICTION, inputs/"reference", REFERENCES, out/"E01-metrics.json")
    runtime.verify(out/"E01-metrics.json", SCORE)
    if suite:
        isolated(tree, "unittest", "discover", "-s", "tests/core2", "-p", "test_*.py", "-v")
    print(runtime.write(out/"check.json", dict(release=False, git=commit, archive=ARCHIVE, manifest=LOCK,
                                               endToEnd=PREDICTION, evaluation=SCORE, suite=suite)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--suite", action="store_true")
    run(**vars(p.parse_args()))
