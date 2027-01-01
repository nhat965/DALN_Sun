"""Place bounded local aggregates from the Node study drivers under the shared writer lock."""
from __future__ import annotations

import json
import os
import sys
import tempfile

from .inventory import reserve, require, study_root

REPORTS = {"metrics-set-a", "metrics-set-c", "metrics-set-d", "metrics-test-shop", "metrics-bhagwati", "cycle-study",
           "projection", "vn2-study", "vn2-service", "simulation-study", "http-metrics"}
MEDIA = {"browser": 40_000_000, "record": 650_000_000}
LIMIT = 8_000_000


def save(name, payload):
    require(name in REPORTS and len(payload) <= LIMIT, "Unknown or oversized local report")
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
