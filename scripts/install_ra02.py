"""Copy reviewed RA-02 additions into canonical checkout; no Git staging/push."""

import hashlib
import json
import shutil
import sys
from pathlib import Path

STAGE = Path(__file__).resolve().parents[1]
DEST = Path("D:/Đồ án liên ngành")
REPORT = STAGE / "reports/generated/ra-02-retailaction"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    if STAGE.resolve() == DEST.resolve():
        raise RuntimeError("Run this staging transfer tool outside the canonical checkout")
    checkpoint = json.loads(
        (REPORT / "EVIDENCE/preparation_checkpoint.json").read_text(encoding="utf-8")
    )
    original = {row["path"]: row["sha256"] for row in checkpoint["tracked_hashes"]}
    last_receipt = REPORT / "EVIDENCE/install_receipt.json"
    installed = (
        {
            item["path"]: item["sha256"]
            for item in json.loads(last_receipt.read_text(encoding="utf-8"))["source_entries"]
        }
        if last_receipt.exists()
        else {}
    )
    candidates = []
    for directory in ("packages", "schemas", "configs", "scripts", "tests", "docs", "frontend"):
        for source in (STAGE / directory).rglob("*") if (STAGE / directory).exists() else []:
            if not source.is_file() or any(
                part in ("__pycache__", "node_modules", "dist", ".pytest_cache")
                for part in source.parts
            ):
                continue
            rel = source.relative_to(STAGE)
            if directory == "frontend" and not (
                str(rel).startswith("frontend\\src")
                or str(rel).startswith("frontend\\tests")
                or rel.as_posix() == "frontend/start.mjs"
            ):
                continue
            candidates.append((source, rel))
    changes = []
    for source, relative in candidates:
        target = DEST / relative
        assert target.resolve().is_relative_to(DEST.resolve())
        if target.exists() and sha(target) != sha(source):
            expected = original.get(relative.as_posix())
            if relative.as_posix() == "scripts/install_ra02.py":
                # Exact hash of our first, partially completed install; reviewed
                # diff only adds the verified runtime transfer source argument.
                expected = "b91f2400c07d5fb17499ff844654aec86ddf2a88eacc2b2057c5165bb1337f1f"
            assert sha(target) in {
                value
                for value in (expected, installed.get(relative.as_posix()))
                if value is not None
            }, f"Unreviewed user change: {target}"
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        assert sha(source) == sha(target)
        changes.append(
            {"path": relative.as_posix(), "sha256": sha(target), "bytes": target.stat().st_size}
        )
    # Keep runtime artifacts out of Git. Do not overwrite differing immutable runs.
    copied = 0
    runtime_source = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else REPORT
    for source in runtime_source.rglob("*"):
        if not source.is_file() or "__pycache__" in source.parts:
            continue
        relative = Path("reports/generated/ra-02-retailaction") / source.relative_to(runtime_source)
        if any(part.startswith("pytest-") for part in relative.parts):
            continue
        target = DEST / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            if sha(target) == sha(source):
                continue
            # Only live task reports/configuration logs can be refreshed by an explicit install.
            immutable = any(
                part in ("cpu-baseline-v1", "product-v1", "data") for part in relative.parts
            )
            assert not immutable, f"Immutable runtime artifact differs: {target}"
        shutil.copy2(source, target)
        copied += 1
    package = DEST / "package.json"
    value = json.loads(package.read_text(encoding="utf-8"))
    commands = {
        "retailaction:source": "node scripts/run_retailaction.mjs source",
        "retailaction:baseline": "node scripts/run_retailaction.mjs baseline",
        "retailaction:product:build": "node scripts/run_retailaction.mjs product",
        "test:retailaction": "node scripts/run_retailaction.mjs test",
        "test:historical-isolated": "node scripts/run_retailaction.mjs historical-isolated",
    }
    value["scripts"].update(commands)
    package.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    receipt = {
        "status": "COPIED",
        "asset_class": "real",
        "canonical_root": str(DEST),
        "source_entries": changes,
        "runtime_files_copied": copied,
        "package_scripts_added": commands,
        "raw_dataset_modified": False,
        "ra01_modified": False,
    }
    (REPORT / "EVIDENCE/install_receipt.json").write_text(
        json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    shutil.copy2(
        REPORT / "EVIDENCE/install_receipt.json",
        DEST / "reports/generated/ra-02-retailaction/EVIDENCE/install_receipt.json",
    )
    print(
        json.dumps(
            {
                "source_files": len(changes),
                "runtime_files": copied,
                "package_scripts": len(commands),
            }
        )
    )


if __name__ == "__main__":
    main()
