"""RA-02 preservation checkpoint; authored code is synthetic, logs are real execution."""

import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path("D:/Đồ án liên ngành")
RA1 = ROOT / "reports/generated/ra-01-retailaction"
OUT = Path(__file__).resolve().parents[1] / "reports/generated/ra-02-retailaction"


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def git(*args):
    p = subprocess.run(
        ["git", "-c", "safe.directory=" + str(ROOT), "-C", str(ROOT), *args],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if p.returncode:
        raise RuntimeError(p.stderr)
    return p.stdout


def main():
    (OUT / "EVIDENCE").mkdir(parents=True, exist_ok=True)
    manifest = json.loads((RA1 / "EVIDENCE_MANIFEST.json").read_text(encoding="utf-8"))
    for item in manifest["entries"]:
        path = RA1 / item["path"]
        assert path.stat().st_size == item["bytes"] and sha(path) == item["sha256"], item["path"]
    baseline = {
        "head": git("rev-parse", "HEAD").strip(),
        "branch": git("branch", "--show-current").strip(),
        "status": git("status", "--short"),
        "ra01_manifest_sha256": sha(RA1 / "EVIDENCE_MANIFEST.json"),
        "ra01_entries_verified": len(manifest["entries"]),
        "archives": [],
        "tracked_hashes": [],
    }
    for name in git("ls-files").splitlines():
        path = ROOT / name
        if path.is_file():
            baseline["tracked_hashes"].append(
                {"path": name, "sha256": sha(path), "bytes": path.stat().st_size}
            )
    verified = json.loads((RA1 / "VERIFIED_ARCHIVE_MANIFEST.json").read_text(encoding="utf-8"))
    for item in verified["archives"]:
        path = Path(item["path"])
        stat = path.stat()
        assert stat.st_size == item["bytes"]
        baseline["archives"].append(
            {
                "path": str(path),
                "expected_sha256": item["sha256"],
                "bytes": stat.st_size,
                "mtime_ns": stat.st_mtime_ns,
                "identity_check": "RA01 pinned digest + current size/Git status; per-member hashes required on new reads",
            }
        )
    dataset_status = subprocess.check_output(
        [
            "git",
            "-c",
            "safe.directory=D:/RetailAction",
            "-C",
            "D:/RetailAction",
            "status",
            "--short",
        ],
        text=True,
    )
    assert not dataset_status.strip()
    checkpoint = ROOT / "docs/RA01_CHECKPOINT.md"
    assert not checkpoint.exists(), "Checkpoint already exists; do not overwrite"
    checkpoint.write_text(
        f"""# RA-01 preservation checkpoint before RA-02

Date: 2026-12-06 (Asia/Bangkok). Authored record: synthetic; referenced dataset and executed evidence: real.

Canonical parent HEAD: `{baseline["head"]}`. All {len(manifest["entries"])} RA-01 evidence entries were independently rehashed before RA-02 source changes. Bundle remains at `reports/generated/ra-01-retailaction/`, ignored by Git. Seal SHA-256: `{baseline["ra01_manifest_sha256"]}`. No raw video, feature cache, weights or large generated index is added to Git.

This local checkpoint records the two RA-01 progress/decision updates and this pointer only; pre-existing untracked user files are excluded. The RA-01 conditional action/event GO, spatial NO-GO, absent model metrics and 558/603 historical regression result are retained. RA-02 is separately authorized by the current user request to implement foundation, event contracts/evaluator, bounded baseline experiments and product integration. No remote push is authorized.
""",
        encoding="utf-8",
    )
    branch = "codex/ra02-retailaction"
    git("switch", "-c", branch)
    git("add", "--", "docs/PROGRESS.md", "docs/DECISIONS.md", "docs/RA01_CHECKPOINT.md")
    staged = git("diff", "--cached", "--name-only").splitlines()
    assert set(staged) == {"docs/PROGRESS.md", "docs/DECISIONS.md", "docs/RA01_CHECKPOINT.md"}, (
        staged
    )
    git("diff", "--cached", "--check")
    git("commit", "-m", "docs: preserve RA-01 RetailAction evidence checkpoint")
    baseline["checkpoint_commit"] = git("rev-parse", "HEAD").strip()
    baseline["branch_after"] = git("branch", "--show-current").strip()
    baseline["status_after_checkpoint"] = git("status", "--short")
    (OUT / "EVIDENCE/preparation_checkpoint.json").write_text(
        json.dumps(baseline, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        json.dumps(
            {k: v for k, v in baseline.items() if k not in ("tracked_hashes", "archives")},
            ensure_ascii=True,
        )
    )


if __name__ == "__main__":
    main()
