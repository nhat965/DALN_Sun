"""R11. Dựng cây kiểm chứng trong cache từ Git và gói đã xác nhận. Chỉ chạy mô phỏng."""
import argparse
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import zipfile

from . import preflight, runtime, catalog

LOCK = "47889d197965b15469a054d6032599d338ee8b48666d8a26fb6bfe5a57c63ccf"
ARCHIVE = "60338be4932a10b86894ddc8d91a963c496f0505b530c7bce9db099f72e0c7c2"
INPUTS = "acc5012e07f1f3ba029efcedb23ce346b2ec60209589a42c79ce442a88ad435b"
REFERENCES = "a5f8f3e2b607ac7b35127b72f9406213f3e18013a0fc6cf86e115fe49854c257"
PREDICTION = "bbee2754fcc7954dc5c2079ed7fa30f53d0c096261ccd8273c03b1bf1876659e"
SCORE = "27e924bc2b8f6b22098fab33bb54217783bb2d7514479d8c4156a12f157d12c7"
ROOTS = ("packages/core2/", "scripts/core2/", "tests/core2/")
REGISTRY = "scripts/core2/registry.json"
MANIFEST = "reports/research/core2_20261222/DEPENDENCIES.json"
TEST_INPUTS = "reports/research/core2_20261222/TEST_INPUTS.json"
BOOT = """
import pathlib, runpy, sys
code, repo, target = pathlib.Path.cwd().resolve(), pathlib.Path(sys.argv[1]).resolve(), sys.argv[2]
def allowed(p):
    x=pathlib.Path(p).resolve()
    return (x.is_relative_to(code) or x.is_relative_to(repo/'.tools') or not x.is_relative_to(repo)
            or any(x.is_relative_to(y) for y in libs))
libs=[repo/'reports/generated'/n/'lib' for n in ('omni51','yolo_trackers')] if target=='unittest' else []
sys.path[:] = [str(code), str(repo/'.tools/ss-cu121'),str(repo/'.tools/ss-box-test'),*map(str,libs)]+[p for p in sys.path if allowed(p)]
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


def verify_registry(tree):
    # Chỉ thêm tệp mục lục đã được mã kiểm chứng ghim, không mở cho JSON bất kỳ.
    if runtime.pin(tree/"scripts/core2/catalog.py")!=runtime.pin(Path(catalog.__file__)):
        raise ValueError("Mã kiểm danh mục chưa trùng Git")
    if runtime.verify(tree/REGISTRY,catalog.REGISTRY_SHA)!=catalog.registry():
        raise ValueError("Danh mục khác cây chính")


def materialize(out, archive):
    if not out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()) or out.exists():
        raise ValueError("Cần thư mục mới riêng trong .cache")
    record = runtime.verify(preflight.LOCK, LOCK)
    files = record["files"]
    blob = archive.read_bytes()
    if hashlib.sha256(blob).hexdigest() != ARCHIVE:
        raise ValueError("Gói cục bộ chưa ghim")
    preflight.validate_archive(io.BytesIO(blob), files)
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, cwd=runtime.ROOT).strip()
    public = [k for k, v in files.items() if not v["externalWorktree"]]
    pack = subprocess.check_output(["git", "-c", "core.autocrlf=false", "archive", "--format=zip", commit, "--",
                                    *ROOTS, MANIFEST, TEST_INPUTS, *public], cwd=runtime.ROOT)
    tree = (out/"source").resolve()
    tree.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(pack)) as repo:
        for e in repo.infolist():
            name = e.filename
            if e.is_dir():
                continue
            if name not in files and name not in (MANIFEST, TEST_INPUTS, REGISTRY):
                if not name.startswith(ROOTS) or not name.endswith((".py", ".mjs")):
                    raise ValueError("Ngoài danh sách nguồn cho phép "+name)
            emit(tree, name, repo.read(e))
    verify_registry(tree)
    if runtime.pin(tree/MANIFEST) != LOCK or runtime.pin(tree/TEST_INPUTS) != SUITE:
        raise ValueError("Git không chứa bản kê đúng SHA")
    with zipfile.ZipFile(io.BytesIO(blob)) as extra:
        for k in extra.namelist():
            emit(tree, k, extra.read(k))
    if any(runtime.pin(tree/k) != v["sha256"] for k, v in files.items()):
        raise ValueError("Phụ thuộc bị đổi byte trong khi tách")
    return tree, commit


SUITE = "d99378d2707be64a9e14487d2aac1cb6ec55c9c95a78cf49c4d21ed1ace37370"


def suite_data(tree):
    """Thư viện đã cài dùng chung. Giao thức, bản ghi fit và mã OmniTrack dùng bản sao tại máy."""
    record = runtime.verify(tree/TEST_INPUTS, SUITE)
    if record["release"] is not False:
        raise ValueError("Không phải đầu vào kiểm thử")
    for key, pin in record["files"].items():
        path = runtime.ROOT/key
        if path.is_dir():
            if key not in ("reports/generated/omni51/lib", "reports/generated/yolo_trackers/lib"):
                raise ValueError("Thư viện chưa duyệt")
            names = [(p.relative_to(path).as_posix(), runtime.pin(p)) for p in sorted(path.rglob("*"))
                     if p.is_file() and p.suffix in (".py", ".pyd", ".dll", ".yaml")]
            if runtime.digest(names) != pin:
                raise ValueError("Thư viện đã bị thay "+key)
            continue
        model = key in {"reports/generated/core50/combined.pt", "reports/generated/omni51/ft.pt",
                        "reports/generated/retail640-support-ft/full-best.pt",
                        "reports/generated/retail640-residual/best.pt"}
        if not (model or key.endswith(".json")) or not path.resolve().is_relative_to(runtime.ROOT):
            raise ValueError("Đường dẫn không đúng tập kiểm thử")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != pin:
            raise ValueError("Khác đầu vào kiểm thử "+key)
        emit(tree, key, data)
    location = "reports/generated/omni51/upstream"
    rev = "f84694e3832ced08f03aa838c2dc9ac4c7d283e1"
    license_pin = "8650fc22665fdb4f3110275f2ce7da28dfcb1d2cb933ecf58a04c2ed8bf14972"
    current = runtime.ROOT/location
    commit = subprocess.check_output(["git", "-C", str(current), "rev-parse", "HEAD"], text=True).strip()
    if commit != rev or current.is_symlink() or runtime.pin(current/"LICENSE") != license_pin:
        raise ValueError("Khác bản OmniTrack đã duyệt")
    dest = tree/location
    if dest.exists() or not dest.resolve().is_relative_to(tree):
        raise ValueError("Đích phải mới")
    subprocess.run(["git", "clone", "--local", "--quiet", "--no-hardlinks", "--no-checkout",
                    str(current), str(dest)], check=True, timeout=90)
    subprocess.run(["git", "-C", str(dest), "checkout", "--quiet", "--detach", rev], check=True, timeout=90)
    if runtime.pin(dest/"LICENSE") != license_pin:
        raise ValueError("Sai bản sao OmniTrack")


def isolated(tree, target, *args):
    cmd = [sys.executable, "-I", "-B", "-X", "utf8", "-c", BOOT, str(runtime.ROOT), target, *map(str, args)]
    subprocess.run(cmd, cwd=tree, timeout=600, check=True)


def run(base, out, suite=False):
    base, out = base.resolve(), out.resolve()
    tree, commit = materialize(out, base/"local-dependencies-R11.zip")
    driver = runtime.pin(Path(__file__))
    if runtime.pin(tree/"scripts/core2/isolate.py") != driver:
        raise ValueError("Công cụ chạy chưa được ghi nhận trong Git")
    print("Cây kiểm tra tại", commit, flush=True)
    isolated(tree, "scripts.core2.preflight", "--mode", "all")
    pred = out/"E01"
    inputs = base/"E01-input"
    isolated(tree, "scripts.core2.end_to_end", inputs/"inputs", INPUTS, pred)
    runtime.verify(pred/"seal.json", PREDICTION)
    isolated(tree, "scripts.core2.journey", pred, PREDICTION, inputs/"reference", REFERENCES, out/"E01-metrics.json")
    runtime.verify(out/"E01-metrics.json", SCORE)
    if suite:
        suite_data(tree)
        isolated(tree, "unittest", "discover", "-s", "tests/core2", "-p", "test_*.py", "-v")
    print(runtime.write(out/"check.json", dict(release=False, git=commit, archive=ARCHIVE, manifest=LOCK, driver=driver,
                                               endToEnd=PREDICTION, evaluation=SCORE, suite=suite, suiteData=SUITE if suite else None)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--suite", action="store_true")
    run(**vars(p.parse_args()))
