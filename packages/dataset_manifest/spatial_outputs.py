"""Small immutable artifacts inside the existing Inventory storage meter."""
import json
import os
from pathlib import Path
import re

from .inventory import measure, reserve, study_root
from .freshretail import require, sha
from .retail_study import external
from hashlib import sha256


def output_root():
    study = study_root()
    base = study.parent if study.parent.name == "inventory-digital-twin-v1" else study
    default = base / "spatial-intelligence-v1"
    requested = Path(os.getenv("SMARTSTORE_SPATIAL_RUNS", str(default)))
    require(requested == default, "Spatial outputs must share the metered Inventory root")
    return external(default, default.name)


def encode_json(value, *, pretty=False):
    return (json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, indent=2 if pretty else None,
                       separators=None if pretty else (",", ":")) + "\n").encode("utf8")


def publish(payloads):
    """Reserve before writing. Never replace a previous experiment or follow a link."""
    require(0 < len(payloads) <= 32, "Spatial payload count")
    total = sum(map(len, payloads.values()))
    require(0 < total <= 64_000_000, "Spatial payload budget")
    reserve(total)
    root = output_root()
    require(measure(root)+total <= 1_000_000_000, "Spatial task artifact limit")
    refs = {}
    for name, content in payloads.items():
        require(re.fullmatch("[a-z0-9_-]{1,72}[.](json|svg|gltf)", name), "Artifact name")
        pin = sha256(content).hexdigest()
        path = root / f"{pin}-{name}"
        if not path.exists():
            with path.open("xb") as stream:
                stream.write(content)
        require(path.is_file() and not path.is_symlink() and not path.is_junction()
                and path.stat().st_size == len(content) and sha(path) == pin, "Artifact integrity")
        refs[name] = dict(sha256=pin, bytes=len(content))
    return refs
