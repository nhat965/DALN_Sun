"""Rehash RA-01–08 evidence and verify the pinned RetailAction research snapshot."""

import argparse
import hashlib
import json
import stat
import subprocess
import time
from pathlib import Path

BASELINE = "43a85fb1fa841e27f6d247743d3ace619716b73e"
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
PRODUCT_SHA = "4ede5f07e0b299a9721483c47b1cbff0bfe2ade85a5b95a3c9eef8e120e9078c"
SEALS = (
    ("bb100be011592d55938f4891ed5a575ed7e2008955b0f8ddce3f928048a5b472", 156),
    ("e0da9d72c675356fa0a1c31b73f5e7bff479317d9a8086447bf7d90618b89b58", 214),
    ("6dabefaaff2be89df0d48527ababc881dc453c72cc025cb5be7c4c8dd39ca551", 497),
    ("8a764bb50d331ff92b86f9584cba8895b142e6a50f845440c6ea6efadbe648aa", 475),
    ("be26d847ed698fcc08b869eefa7a5bd38f7dd6f6af3bf0eddab9584c53e22175", 596),
    ("77a92f0de09b5ba925502ac3fd17767dd3f1e78a462798c083f521e62ac84a07", 254),
    ("c2f16c00923f373bd8e0acabd554b50836e21e88edff512e51f1237055d56162", 84),
    ("60a8107c43d204970d3730f45c87ebcf846d3af2f1f4ee9adc3235ca35e17b74", 104),
)
MODELS = {
    "model": "ra02-rgb-grid-mlp-1.0.0-masked_mean_pair",
    "candidate": "ra03-b-s1-s1702-masked-mean-pair",
    "candidate_ra04": "ra04-e2-s1702",
    "candidate_ra05": "ra05-l1-s1-s1702",
}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def git(root, *args):
    return subprocess.check_output(["git", "-c", f"safe.directory={root.as_posix()}", "-C", str(root), *args])


def checked_file(root, relative_name):
    relative = Path(relative_name)
    if relative.is_absolute() or relative.drive or ".." in relative.parts or not relative.parts:
        raise ValueError(f"Unsafe sealed entry: {relative_name}")
    path = root
    for part in relative.parts:
        path /= part
        info = path.lstat()
        if (stat.S_ISLNK(info.st_mode)
                or getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)):
            raise ValueError(f"Reparse point in sealed path: {relative_name}")
    if not stat.S_ISREG(info.st_mode):
        raise ValueError(f"Expected sealed file: {relative_name}")
    if path.name.casefold() == "test.tar":
        raise ValueError("The sealed test archive must not be opened")
    return path, info.st_size


def verify_seals(repo):
    verified = {}
    for number, (pin, count) in enumerate(SEALS, 1):
        name = f"ra-{number:02d}-retailaction" if number <= 6 else (
            "ra-07-product-oriented" if number == 7 else "ra-08-product-experience"
        )
        report = repo / "reports/generated" / name
        manifest, _ = checked_file(report.parent, f"{name}/EVIDENCE_MANIFEST.json")
        if digest(manifest) != pin:
            raise ValueError(f"Manifest SHA drift: {name}")
        if number > 1:
            sidecar, _ = checked_file(report, "EVIDENCE_MANIFEST.sha256")
            if sidecar.read_text(encoding="utf-8-sig").split() != [pin, manifest.name]:
                raise ValueError(f"Checksum sidecar drift: {name}")
        entries = read(manifest)["entries"]
        if len(entries) != count:
            raise ValueError(f"Seal entry count drift: {name}")
        seen = set()
        size = 0
        for item in entries:
            path, length = checked_file(report, item["path"])
            key = path.relative_to(report).as_posix().casefold()
            if key in seen or length != item["bytes"] or digest(path) != item["sha256"]:
                raise ValueError(f"Duplicate or changed sealed file: {name}/{item['path']}")
            seen.add(key)
            size += length
        verified[name] = {"sha256": pin, "entries_verified": count, "bytes_read": size}
        print(f"{name}: {count} verified", flush=True)
    return verified


def verify_product(repo, dataset):
    relative = "configs/retailaction/product-source-1.0.0.json"
    config_path = repo / relative
    if config_path.read_bytes() != git(repo, "show", f"{BASELINE}:{relative}"):
        raise ValueError("Product pin config differs from RA-08 baseline")
    config = read(config_path)
    product = config["product_root"]
    if (product != "reports/generated/ra-05-retailaction/product-v5" or config["manifest_sha256"] != PRODUCT_SHA
            or Path(config["media"]["data_root"]).resolve() != dataset):
        raise ValueError("Product source pin drift")
    manifest, _ = checked_file(repo, f"{product}/manifest.json")
    if digest(manifest) != PRODUCT_SHA:
        raise ValueError("Product manifest SHA drift")
    spec = read(manifest)
    expected_dataset = {"id": "RetailAction", "revision": REVISION, "split": "validation"}
    if spec["dataset"] != expected_dataset:
        raise ValueError("Product snapshot dataset drift")
    for name, entry in spec["assets"].items():
        path, length = checked_file(manifest.parent, name)
        if length != entry["bytes"] or digest(path) != entry["sha256"]:
            raise ValueError(f"Invalid product payload: {name}")
    overview = read(manifest.parent / "overview.json")
    actual = {key: overview[key]["revision"] for key in MODELS}
    if actual != MODELS or {key for key in overview if key.startswith("candidate")} != set(MODELS) - {"model"}:
        raise ValueError("Product revisions/default drift")
    return {"manifest_sha256": PRODUCT_SHA, "config_sha256": digest(config_path), "dataset": expected_dataset,
            "default": actual["model"], "opt_in": list(actual.values())[1:], "asset_count": len(spec["assets"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Use a fresh receipt")
    repo, data = args.repo.resolve(), args.dataset.resolve()
    start = time.perf_counter()
    head = git(repo, "rev-parse", "HEAD").decode().strip()
    branch = git(repo, "branch", "--show-current").decode().strip()
    git(repo, "merge-base", "--is-ancestor", BASELINE, head)
    revision = git(data, "rev-parse", "HEAD").decode().strip()
    archived = read(repo / "reports/generated/ra-01-retailaction/VERIFIED_ARCHIVE_MANIFEST.json")
    if (revision != REVISION or archived["revision"] != REVISION or not archived["verified"]
            or Path(archived["source_root"]).resolve() != data):
        raise ValueError("Dataset revision or archive-provenance drift")
    seals = verify_seals(repo)
    product = verify_product(repo, data)
    receipt = {"asset_class": "real", "status": "PASS", "repo_head": head, "branch": branch,
               "dataset_revision": revision, "dataset_source": str(data),
               "test_archive_opened": False, "raw_files_opened": False,
               "scope": "Historical artifact bytes and product snapshot only; no raw data or training.",
               "seals": seals, "entries_verified": sum(row["entries_verified"] for row in seals.values()),
               "product": product, "elapsed_s": time.perf_counter() - start}
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(receipt, stream, indent=2)
        stream.write("\n")
    print(f"Verified {receipt['entries_verified']} historical entries and {product['asset_count']} product assets.")


if __name__ == "__main__":
    main()
