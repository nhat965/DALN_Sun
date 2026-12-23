"""Kiểm bộ EXT bằng cây Git mới và các phụ thuộc ngoài Git có băm cố định."""
import argparse
from hashlib import sha256
from pathlib import Path
import subprocess
import zipfile

from . import runtime,isolate,transfer_check as qa,transfer_hota as te

# Phần mở rộng của R11. Không tự gom thư mục hoặc thêm dữ liệu vào Git.
EXTRA = {
    "scripts/caviar_check.py":"e40dc373a69648e465acc8ca0eb8e193a67ef70ccc3aa48177770bf1be1ff94d",
    "scripts/caviar_fetch.py":"eb58e7d1877bfe58f0ce928c8a7286c2bf87aa61395ebabe5d3228f1259aaf53",
    "scripts/g04_real.py":"636bde8407de43156f04e6ec6d1a281074beb28059c962aae89b26ad21b086d3",
    "scripts/g04_wild.py":"8ee49ac47e9975d40cea705c408b5a3e6357ea509da7641cdfad43b9a0156054",
    "scripts/retail_batch.py":"d8a812eb3e266bf7f342dc7c4889affe28a013cf40af3ebad45d2c5b066008b2",
    "scripts/wildtrack_fetch.py":"238198d5fd7a4e3b0c96318c7721358f69717e31fc40a8f6a2b0ca993dfa7a3b",
    "scripts/wildtrack_target.py":"a6a2b0b6f2dd193f38e0711ddcc02e0bcc80323b9c21f19bee776a962a50b6d0",
    "configs/evaluation/wildtrack-public-subset-source.proposal.json":"2b1e43c1d96a14934ea2d1ee8643385691c245c368f2b1e840de4a00f06ca748",
}
TE = ".cache/multicamera-qualification-closure/trackeval/"
TESTS = "tests/test_core2_external_*.py"


def save(folder):
    archive = folder/"extra.zip"
    with zipfile.ZipFile(archive,"x") as target:
        for key,pin in EXTRA.items():
            path = runtime.ROOT/key
            qa.check(path.resolve()==path and runtime.pin(path)==pin,"Sai mã ngoài Git "+key)
            target.writestr(zipfile.ZipInfo(key),path.read_bytes())
    return archive


def add_local(archive,tree):
    with zipfile.ZipFile(archive) as a:
        qa.check(sorted(a.namelist())==sorted(EXTRA),"Lệch danh sách phụ thuộc EXT")
        for name,pin in EXTRA.items():
            qa.check(a.getinfo(name).file_size<150000,"Tệp quá lớn")
            value = a.read(name)
            qa.check(sha256(value).hexdigest()==pin,"Sai băm phụ thuộc EXT")
            isolate.emit(tree,name,value)


def evaluator(tree):
    # Chỉ các tệp MIT đã ghi trong source-pin, không đưa nguồn ngoài vào Git.
    cache = runtime.ROOT/TE
    spec = runtime.verify(cache/"source-v1/source-pin.json",te.SOURCE)
    qa.check(spec["commit"]==te.REV and spec["license"]=="MIT","Khác bản TrackEval")
    files = {"fixture-v1.json":te.FIXTURE,"source-v1/source-pin.json":te.SOURCE}
    for stem in ("LICENSE","trackeval/_timing.py","trackeval/utils.py","trackeval/datasets/_base_dataset.py",
                 "trackeval/datasets/mot_challenge_2d_box.py","trackeval/metrics/_base_metric.py",
                 "trackeval/metrics/hota.py","trackeval/metrics/clear.py","trackeval/metrics/identity.py"):
        files["source-v1/upstream/"+stem] = spec["files"][stem]["sha256"]
    for name,pin in files.items():
        path = cache/name
        qa.check(path.resolve()==path and runtime.pin(path)==pin,"Sai tệp TrackEval")
        isolate.emit(tree,TE+name,path.read_bytes())


def run(root,out,archive=None):
    tree,commit = isolate.materialize(out,root/"local-dependencies-R11.zip")
    print("Kiểm cây tách",commit,flush=True)
    if archive is None:
        archive = save(out)
    add_local(archive,tree)
    isolate.suite_data(tree)
    evaluator(tree)
    files = subprocess.check_output(["git","ls-tree","-r","--name-only",commit,"tests/"],
                                    cwd=runtime.ROOT,text=True,encoding="utf-8").splitlines()
    names = [k for k in files if Path(k).match(TESTS)]
    if not names or not all(n.startswith("tests/test_core2_external_") for n in names):
        raise ValueError("Thiếu bộ kiểm tra EXT")
    for key in names:
        data = subprocess.check_output(["git","show",commit+":"+key],cwd=runtime.ROOT)
        isolate.emit(tree,key,data)
    for path in (tree/"scripts/core2").glob("transfer_*.py"):
        qa.check(runtime.pin(path)==runtime.pin(runtime.ROOT/path.relative_to(tree)),"Khác nguồn thực nghiệm")
    isolate.isolated(tree,"unittest","discover","-s","tests","-p",Path(TESTS).name,"-v")
    print(runtime.write(out/"verification.json",dict(commit=commit,archive=runtime.pin(archive),suite=names,
                                                    trackeval=te.SOURCE,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--archive",type=Path)
    run(**vars(parser.parse_args()))
