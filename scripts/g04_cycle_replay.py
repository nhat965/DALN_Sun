"""D17 · Tái lập các dự đoán S12 sau sửa lỗi cắt dở đoạn. Không đọc nhãn."""
import argparse
from pathlib import Path

from packages.identity import cycle_segments as model
from scripts import g04_follow_stress as source
from scripts.g04_restart_sweep import read, save, digest

PINS = (
    "b58934a49457e2e0a776f3bcd32e86094adbb83c2720e6e504c9c7c6b73741fd",
    "9078b4e882135eae7abdad142892bcfc94e145fab5b74a40288f5b05d4bbfc6f",
    "25474e2898f86f7f2782bdf9f538fce3faf3f33adc474e2af29734ae2579b141",
    "a3a5a8f4392a4d835be0dceaec32b5c023edf7e692a6c631c4bb357eca4ae053",
)
require = source.require


def verified(root, index):
    folder = root/f"S12-{index}"
    pin = PINS[index]
    require(digest(folder/"seal.json") == pin, "Khác dấu S12")
    seal = read(folder/"seal.json")
    policy = seal["policy"]
    require(policy["study"] == "S12" and policy["block"] == index and not policy["release"]
            and policy["plan"] == source.PLAN and policy["source"] == digest(Path(source.__file__))
            and policy["parent"] == digest(root/"T46"/"seal.json"), "Sai giao thức S12")
    plan, _ = source.pins(root)
    cases = source.batch(index)
    inputs = source.locate(root/"S09", cases)
    for case, item in zip(cases, seal["cases"], strict=True):
        path = inputs[case]
        origin, marker = source.verified(path, case, plan)
        require(list(case) == item["case"] and marker == item["source"]
                and list(item["files"]) == plan["keys"], "Sai dữ liệu S12")
        label = source.upstream.protocol.joint.case_name(case)
        for key in plan["keys"]:
            target = folder/(label+"-"+key+".zlib")
            require(not target.is_symlink() and digest(target) == item["files"][key], "Sai dự đoán S12")
        yield label, item, path, origin


def changed_frames(before, after):
    return sum(a != b for a,b in zip(before, after, strict=True))


def replay(root, trial):
    marker = digest(Path(model.__file__))
    meta = read(root/trial/"seal.json")
    require(marker == meta["policy"]["cycles"] and not meta["policy"]["release"], "Khác mã T48")
    data = []
    for i in range(4):
        for label,item,path,origin in verified(root,i):
            changes = {}
            for key, pin in item["files"].items():
                base = source.unpack(path/(key+".zlib"), origin["files"][key])["arms"]["id5_gap"]
                old = source.unpack(root/f"S12-{i}"/(label+"-"+key+".zlib"), pin)
                fps = meta["index"][key]["meta"]["fps"]
                current,_ = model.refine(base, fps, mode="covered")
                changes[key] = changed_frames(old, current)
                if item["case"][0] == "control":
                    target = root/trial/key/"covered.json"
                    require(digest(target)==meta["index"][key]["files"]["covered"]
                            and current == read(target), "Lệch dự đoán T48")
            data.append(dict(case=item["case"], changes=changes))
        print(i, len(data), flush=True)
    require(marker == digest(Path(model.__file__)), "Thay mã")
    return dict(study="D17" if trial=="T48" else "D20", release=False, model=marker, driver=digest(Path(__file__)),
                parent=digest(root/trial/"seal.json"), reference=PINS, results=data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--trial", choices=("T48","T50"), default="T50")
    args = parser.parse_args()
    save(args.out, replay(args.root,args.trial))
