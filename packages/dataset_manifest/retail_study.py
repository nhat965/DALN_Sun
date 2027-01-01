"""Public data and version checks shared by the rolling and transfer studies."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import ssl
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from .freshretail import MANIFEST, REPO, REV, TRAIN, digest, public_root, require, reserve, sha, verify_file

CONFIG = REPO / "configs/research/retail-alert-policy-v2.json"
LT_CONFIG = CONFIG.with_name("retail-alert-policy-v2-lt.json")
PROTOCOL = json.loads(CONFIG.read_bytes())
TRANSFER = json.loads(LT_CONFIG.read_bytes())
PROTOCOL_SHA = sha(CONFIG)
LT_SHA = sha(LT_CONFIG)
FOLDS = tuple(PROTOCOL["folds"]["development"] + PROTOCOL["folds"]["retrospective"])
SOURCE = PROTOCOL["source"]
DAY0 = dt.date.fromisoformat(SOURCE["day0"])
SCHEMA = "retail.allocation.index.v2"
BASELINE = "73572e00b2abd577b0b8a1e635c06999ea69b345"
require(PROTOCOL_SHA == "ef6b8bc4e696b8c187c34f38a7f85b092b5dc5f2d0e1de0c3af2df880cc7922b"
        and LT_SHA == "20bec0066c0460baf4927734df5e4fd46b338b88758ba20d04b4d00144dd49a2"
        and TRANSFER["protocolSha256"] == PROTOCOL_SHA, "Unknown study protocol")
require(PROTOCOL["base"] == BASELINE and SOURCE["revision"] == REV and SOURCE["trainSha256"] == TRAIN["sha256"]
        and sha(MANIFEST) == SOURCE["manifestSha256"]
        and sha(CONFIG.with_name("freshretailnet-risk-1.json")) == SOURCE["specSha256"], "Public input changed")


def guard():
    """A supervisor may shorten the runtime of a fold without changing its result."""
    limit = os.getenv("RETAIL_JOB_END")
    if limit and dt.datetime.now(dt.timezone.utc) >= dt.datetime.fromisoformat(limit) - dt.timedelta(seconds=5):
        raise TimeoutError("Stopped at batch boundary. Resume with the same command.")


def external(path, leaf):
    require(path.is_absolute() and path.name == leaf and path.resolve() == path and not path.is_relative_to(REPO),
            "Use a dedicated external directory")
    for p in [path, *path.parents]:
        require(not p.is_symlink() and not p.is_junction() and not (p / ".git").exists(), "Unsafe study root")
    path.mkdir(exist_ok=True, parents=True)
    return path


def study_root():
    root = external(Path(os.getenv("SMARTSTORE_POLICY_ROOT",
                                  "D:/SmartStore_Runs/retail-alert-policy-v2/replay/study")), "study")
    for parent in [public_root(), lt_root(create=False)]:
        require(not root.is_relative_to(parent) and not parent.is_relative_to(root), "Keep sources read-only")
    return root


def lt_root(create=True):
    path = Path(os.getenv("SMARTSTORE_PUBLIC_LT_ROOT", "D:/SmartStore_Datasets/FreshRetailNet-LT"))
    return external(path, "FreshRetailNet-LT") if create else path


def check_disk(root, extra):
    # Only the reserved external study directory. No discovery of unrelated data areas.
    reserve(root, extra)


def download(root, dataset, revision, item):
    """No replacement. A different release requires a different study."""
    name = item["split"] + ".parquet"
    url = f"https://huggingface.co/datasets/{dataset}/resolve/{revision}/data/{name}"
    path = root / name
    require(url == item["url"] and not path.is_symlink(), "Unpinned or linked input")
    if not path.exists():
        reserve(root, item["bytes"])
        with urllib.request.urlopen(url, timeout=90, context=ssl.create_default_context()) as response:
            require(urlsplit(response.url).scheme == "https", "Insecure redirect")
            with tempfile.NamedTemporaryFile(dir=root, delete=False, suffix=".part") as tmp:
                while chunk := response.read(1 << 20):
                    guard()
                    require(tmp.tell() + len(chunk) <= item["bytes"], "Unexpected source size")
                    tmp.write(chunk)
                incoming = Path(tmp.name)
        require(incoming.stat().st_size == item["bytes"] and sha(incoming) == item["sha256"],
                "File retained in quarantine. Check revision.")
        os.link(incoming, path)
        incoming.unlink()
    require(path.is_file() and path.stat().st_size == item["bytes"] and sha(path) == item["sha256"],
            "Public file mismatch. Refusing replacement.")
    return path


def prepare_train():
    root = public_root()
    path = download(root, SOURCE["id"], REV, TRAIN)
    verify_file(root, TRAIN)
    return {"revision": REV, "train": sha(path), "rows": TRAIN["rows"], "eval": "NOT_READ"}


def code_sha(*sources):
    return digest({str(Path(p).relative_to(REPO)): hashlib.sha256(
        Path(p).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for p in sources})


def file_ref(path):
    require(not path.is_symlink() and path.is_file(), "Not a local study artifact")
    return {"name": path.name, "bytes": path.stat().st_size, "sha256": sha(path)}


def read_locked(path, signature=None):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size < 16_000_000, "Missing study file")
    data = json.loads(path.read_bytes())
    if signature is not None:
        require(data.get("inputSha256") == signature, "Incompatible checkpoint. Use a separate study root.")
    return data


def read_fold(root, fold):
    """Verify the descriptor and both payloads before analysis or resume."""
    tag = "lt" if fold == "lt" else f"d{fold}"
    require(fold == "lt" or fold in FOLDS, "Unknown fold")
    path = root / (tag + ".json")
    meta = read_locked(path)
    body = {k: v for k, v in meta.items() if k != "foldSha256"}
    require(digest(body) == meta.get("foldSha256") and meta["schemaVersion"] == SCHEMA
            and meta["protocolSha256"] == PROTOCOL_SHA and meta["fold"] == fold
            and meta["policyVersion"] == PROTOCOL["policyVersion"], "Fold descriptor changed")
    if fold == "lt":
        require(meta["transferSha256"] == LT_SHA and meta["revision"] == TRANSFER["revision"]
                and meta["dataSha256"] == TRANSFER["files"][1]["sha256"], "Wrong LT source")
    else:
        require(meta["dataSha256"] == TRAIN["sha256"] and meta["revision"] == REV, "Wrong 50K source")
    for name, suffix in [("model", "-model.json"), ("index", ".sqlite")]:
        require(file_ref(root / (tag + suffix)) == meta[name], "Wrong " + name + " content")
    return meta
