"""Repeat the historical synthetic PhysicalAI regression in an isolated checkout snapshot."""

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import uuid
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

WORKSPACE = Path(__file__).resolve().parents[1]
NODE_TEST = "tests/physicalai_detection.test.mjs"
PYTHON_TEST = "tests/python/test_physicalai_detection.py"
EXCLUDED = (
    ".git",
    ".tools",
    ".venv",
    "datasets/raw",
    "models",
    "node_modules",
    "reports/generated",
    "outputs",
)
COPY_BUDGET = 128 << 20


def insist(condition, message):
    if not condition:
        raise ValueError(message)


def utc_now():
    return datetime.now(UTC).isoformat()


def sha_file(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def git(root, *args):
    return subprocess.check_output(
        ["git", "-c", f"safe.directory={root.as_posix()}", "-C", str(root), *args]
    )


def check_checkpoint(root, revision):
    insist(git(root, "rev-parse", "HEAD").decode().strip() == revision, "Canonical HEAD moved")
    insist(not git(root, "diff", "--name-only", revision, "--"), "Canonical tracked source differs from HEAD")


def regular(path):
    info = path.lstat()
    return stat.S_ISREG(info.st_mode) and not getattr(info, "st_reparse_tag", 0) & 0x20000000


def safe_source(base, relative):
    path = PurePosixPath(relative)
    insist(not path.is_absolute() and not {"..", "."}.intersection(path.parts), f"Unsafe path {relative}")
    candidate = base.joinpath(*path.parts)
    insist(candidate.is_relative_to(base) and candidate.resolve() == candidate, f"Linked path {relative}")
    insist(regular(candidate), f"Expected a regular file: {relative}")
    return candidate


def copy_entry(canonical, isolated, relative, kind, entries, *, git_blob=None):
    source = safe_source(canonical, relative)
    size = source.stat().st_size
    insist(entries["bytes"] + size <= COPY_BUDGET, "Snapshot exceeds copy budget")
    destination = isolated / relative
    destination.parent.mkdir(parents=True, exist_ok=True)
    before = sha_file(source)
    with source.open("rb") as reader, destination.open("xb") as writer:
        shutil.copyfileobj(reader, writer)
    insist(
        sha_file(destination) == sha_file(source) == before,
        f"Snapshot byte verification failed: {relative}",
    )
    entries["items"].append({
        "path": relative,
        "bytes": size,
        "sha256": before,
        "kind": kind,
        "asset_class": "synthetic",
        "git_blob": git_blob,
    })
    entries["bytes"] += size


def copy_tracked(canonical, isolated, revision, entries):
    for entry in git(canonical, "ls-tree", "-r", "-z", revision).split(b"\0"):
        if not entry:
            continue
        info, relative = entry.decode("utf-8").split("\t", 1)
        mode, entry_type, git_blob = info.split()
        if any(relative == excluded or relative.startswith(excluded + "/") for excluded in EXCLUDED):
            continue
        insist(mode in ("100644", "100755") and entry_type == "blob", f"Non-file entry: {relative}")
        copy_entry(canonical, isolated, relative, "tracked_checkout_file", entries, git_blob=git_blob)


def copy_node_dependencies(canonical, isolated, entries):
    with (isolated / "package-lock.json").open(encoding="utf-8") as file:
        packages = json.load(file)["packages"]
    dependencies = sorted(set(packages) - {""})
    expected = ["ajv", "fast-deep-equal", "fast-uri", "json-schema-traverse", "require-from-string"]
    insist(dependencies == [f"node_modules/{name}" for name in expected], "Unexpected Node dependency closure")
    for prefix in dependencies:
        package_root = canonical / prefix
        insist(package_root.resolve() == package_root and package_root.is_dir(), f"Invalid {prefix}")
        with (package_root / "package.json").open(encoding="utf-8") as file:
            insist(json.load(file)["version"] == packages[prefix]["version"], f"Version drift: {prefix}")
        for directory, subdirs, files in os.walk(package_root, followlinks=False):
            parent = Path(directory)
            for name in subdirs:
                candidate = parent / name
                insist(candidate.resolve() == candidate, f"Linked dependency directory: {candidate}")
            for name in sorted(files):
                relative = (parent / name).relative_to(canonical).as_posix()
                copy_entry(canonical, isolated, relative, "locked_node_dependency", entries)


def copy_embedded_host(canonical, isolated, entries):
    name = ".tools/python-embed"
    host = canonical / name
    site_packages = host / "Lib/site-packages"
    pth_relative = f"{name}/python312._pth"
    source_pth = safe_source(canonical, pth_relative)
    insist(site_packages.is_dir(), "Canonical portable Python dependencies are missing")
    for file in sorted(host.iterdir()):
        if file.suffix in (".exe", ".dll", ".pyd", ".zip") or file.name == "LICENSE.txt":
            copy_entry(canonical, isolated, f"{name}/{file.name}", "portable_python_component", entries)
    # The unchanged Node fixture launches 'python -m packages...'. The original embedded
    # configuration would import canonical source even when its process cwd is isolated.
    pth = isolated / pth_relative
    pth.write_text(f"python312.zip\n.\n..\\..\n{site_packages}\nimport site\n", encoding="utf-8")
    return isolated / name / "python.exe", {
        "canonical_pth_sha256": sha_file(source_pth),
        "isolated_pth": pth_relative,
        "isolated_pth_sha256": sha_file(pth),
        "canonical_read_only_site_packages": str(site_packages),
        "canonical_site_packages_copied": False,
    }


def test_env(python, isolated):
    env = os.environ.copy()
    for key in ("NODE_PATH", "NODE_OPTIONS", "PYTHONPATH", "PYTEST_ADDOPTS", "PYTEST_PLUGINS"):
        env.pop(key, None)
    env.update(
        SMARTSTORE_PYTHON=str(python),
        PYTHONUTF8="1",
        # Embed isolation ignores PYTHON* variables. Explicit -B controls each Python invocation.
        SMARTSTORE_REGRESSION_ISOLATED_ROOT=str(isolated),
    )
    return env


def run_command(name, args, cwd, env, evidence, timeout):
    log = evidence / f"{name}.log"
    start = utc_now()
    exit_code = None
    timed_out = False
    with log.open("xb") as output:
        try:
            result = subprocess.run(
                [str(arg) for arg in args], cwd=cwd, env=env, stdout=output,
                stderr=subprocess.STDOUT, check=False, timeout=timeout,
            )
            exit_code = result.returncode
        except subprocess.TimeoutExpired:
            output.write(b"\nCommand exceeded timeout.\n")
            timed_out = True
    return {
        "name": name,
        "args": [str(arg) for arg in args],
        "cwd": str(cwd),
        "exit_code": exit_code,
        "timed_out": timed_out,
        "started_utc": start,
        "finished_utc": utc_now(),
        "log_file": log.name,
        "log_sha256": sha_file(log),
    }


def node_counts(log):
    names = {"tests", "pass", "fail", "skipped", "cancelled", "todo"}
    counts = {
        match[1]: int(match[2])
        for match in re.finditer(r"^# (\w+) (\d+)\s*$", log, re.MULTILINE)
        if match[1] in names
    }
    return counts if counts.keys() == names else None


def python_counts(path):
    if not path.is_file():
        return None
    suites = ET.parse(path).getroot().findall("testsuite")
    if not suites:
        return None
    totals = {
        key: sum(int(suite.attrib[key]) for suite in suites)
        for key in ("tests", "failures", "errors", "skipped")
    }
    return {
        "tests": totals["tests"],
        "pass": totals["tests"] - totals["failures"] - totals["errors"] - totals["skipped"],
        "fail": totals["failures"] + totals["errors"],
        "skipped": totals["skipped"],
    }


def write_json(path, payload):
    with path.open("x", encoding="utf-8", newline="\n") as file:
        json.dump(payload, file, indent=2, ensure_ascii=True)
        file.write("\n")


def verify_snapshot(canonical, isolated, entries, embedding):
    for entry in entries["items"]:
        relative = entry["path"]
        insist(
            sha_file(safe_source(canonical, relative))
            == sha_file(safe_source(isolated, relative))
            == entry["sha256"],
            f"Source bytes changed: {relative}",
        )
    insist(
        sha_file(isolated / embedding["isolated_pth"]) == embedding["isolated_pth_sha256"],
        "Isolated import configuration changed during tests",
    )


def execute(canonical, revision, isolated, evidence, result):
    check_checkpoint(canonical, revision)
    node = shutil.which("node")
    insist(node, "Node executable unavailable")
    entries = {"bytes": 0, "items": []}
    copy_tracked(canonical, isolated, revision, entries)
    copy_node_dependencies(canonical, isolated, entries)
    python, embedding = copy_embedded_host(canonical, isolated, entries)
    copy_manifest = {
        "status": "COPIED_AND_VERIFIED",
        "asset_class": "real",
        "canonical": str(canonical),
        "canonical_head": revision,
        "isolated_root": str(isolated),
        "excluded_prefixes": EXCLUDED,
        "environment": embedding,
        "bytes": entries["bytes"],
        "files": entries["items"],
    }
    write_json(evidence / "snapshot-manifest.json", copy_manifest)
    generated = isolated / "reports/generated"
    generated.mkdir(parents=True)
    basetemp = generated / f"pytest-{uuid.uuid4().hex[:8]}"
    result["pytest_basetemp"] = str(basetemp)
    result["pytest_basetemp_initially_absent"] = not basetemp.exists()
    result["canonical_raw_data_copied"] = False
    env = test_env(python, isolated)
    attest = (
        "import json,pathlib,sys,pytest,numpy;"
        "from packages.physicalai_detection import authority;"
        "root=pathlib.Path.cwd();"
        "assert authority.ROOT==root,(str(authority.ROOT),str(root));"
        "print(json.dumps({'python':sys.version,'root':str(root),'source':authority.__file__,"
        "'pytest_version':pytest.__version__,'pytest_module':pytest.__file__,"
        "'numpy_version':numpy.__version__,'numpy_module':numpy.__file__}))"
    )
    commands = result["commands"]
    commands.append(run_command("import-attestation", [python, "-B", "-c", attest], isolated, env, evidence, 30))
    insist(commands[-1]["exit_code"] == 0, "Isolated module origin attestation failed")
    node_result = run_command("node", [node, "--test", "--test-reporter=tap", NODE_TEST], isolated, env, evidence, 180)
    node_result["counts"] = node_counts((evidence / "node.log").read_text(encoding="utf-8", errors="replace"))
    commands.append(node_result)
    junit = evidence / "pytest.xml"
    py_result = run_command(
        "pytest",
        [python, "-B", "-m", "pytest", "-q", "-ra", "--basetemp", basetemp, "--junitxml", junit, PYTHON_TEST],
        isolated, env, evidence, 180,
    )
    py_result["counts"] = python_counts(junit)
    commands.append(py_result)
    if junit.is_file():
        py_result["junit_sha256"] = sha_file(junit)
    check_checkpoint(canonical, revision)
    verify_snapshot(canonical, isolated, entries, embedding)
    result["copy_reverified_after_tests"] = True
    result["snapshot_manifest_sha256"] = sha_file(evidence / "snapshot-manifest.json")
    return (
        node_result["exit_code"] == 0 and py_result["exit_code"] == 0
        and node_result["counts"] == {"tests": 6, "pass": 6, "fail": 0, "skipped": 0, "cancelled": 0, "todo": 0}
        and py_result["counts"] == {"tests": 76, "pass": 76, "fail": 0, "skipped": 0}
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    insist(re.fullmatch(r"[0-9a-f]{40}", args.revision), "Expected an explicit Git commit ID")
    canonical = args.canonical.resolve(strict=True)
    run = uuid.uuid4().hex
    isolated = WORKSPACE / "reports/generated/regression-isolation" / run
    evidence = WORKSPACE / "reports/generated/ra-02-retailaction/EVIDENCE" / f"regression-isolated-{run}"
    isolated.mkdir(parents=True)
    evidence.mkdir(parents=True)
    report = {
        "asset_class": "real",
        "fixture_classification": "synthetic",
        "scope": "historical_synthetic_physicalai_detection_82_case_subset",
        "status": "FAIL",
        "canonical_head": args.revision,
        "isolated_root": str(isolated),
        "commands": [],
    }
    try:
        if execute(canonical, args.revision, isolated, evidence, report):
            report["status"] = "PASS"
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        report["error"] = str(error)
    write_json(evidence / "results.json", report)
    print(json.dumps({"status": report["status"], "evidence": str(evidence)}, ensure_ascii=True))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
