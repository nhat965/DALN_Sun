"""Place bounded local aggregates from the Node study drivers under the shared writer lock."""
from __future__ import annotations

import json
import math
import os
import sys
import tempfile

from .inventory import reserve, require, study_root

REPORTS = {"weekly-capacity", "http-capacity",
           "http-inspections", "inspection-priority", "work-review", "rotation-study", "nhi-work", "nhi-reminders", "nhi-reminders-transfer",
           "simulation-review", "http-deliveries", "weekly-ledger", "http-weekly", "policy-calls", "metrics-set-a", "metrics-set-c",
           "metrics-set-d", "metrics-test-shop", "metrics-bhagwati", "cycle-study",
           "projection", "apparel-study", "decision-sensitivity", "vn2-study", "vn2-service", "simulation-study", "http-metrics", "http-metrics-serial"}
MEDIA = {"browser": 40_000_000, "record": 650_000_000}
LIMIT = 8_000_000


def require_measurement(path, identity, fields, *, nested=False):
    """A valid SQLite pointer alone cannot attest that the accompanying study finished."""
    require(not path.is_symlink() and not path.is_junction() and path.is_file() and
            path.stat().st_size <= 16_384, "Missing or invalid measurement")
    doc = json.loads(path.read_bytes())
    require(isinstance(doc, dict) and all(type(doc.get(k)) is type(v) and doc[k] == v
                                         for k, v in identity.items()), "Unrelated measurement")
    numbers = doc.get("timing") if nested else doc
    require(isinstance(numbers, dict) and all(type(numbers.get(k)) in (int, float) and
            0 <= numbers[k] < math.inf for k in fields), "Invalid measurement")
    return doc


def save(name, payload):
    allowed = name in REPORTS
    if name.startswith("nhi-work-"):
        from .inventory_nhi_transfer import plan
        allowed = name in {"nhi-work-"+s["date"] for s in plan()["dates"]}
    require(allowed and len(payload) <= LIMIT, "Unknown or oversized local report")
    require(isinstance(json.loads(payload), (dict, list)), "Invalid aggregate")
    reserve(len(payload))
    target = study_root()/(name+".json")
    require(not target.is_symlink() and not target.is_junction(), "Linked study output")
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix=".part", delete=False) as f:
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, target)


if __name__ == "__main__":
    require(len(sys.argv) == 2, "One report name required")
    command = sys.argv[1]
    if command in MEDIA:
        root = study_root()
        require(root.parent.name == "inventory-digital-twin-v1", "Use the dedicated inventory run root for captures")
        reserve(MEDIA[command])
        print("ready", flush=True)
        # EOF also releases the lease if the browser driver exits unexpectedly.
        sys.stdin.buffer.read(1)
    else:
        save(command, sys.stdin.buffer.read(LIMIT+1))
