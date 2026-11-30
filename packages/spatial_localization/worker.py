"""JSON stdin/stdout worker for the secure Node boundary."""

from __future__ import annotations

import json
import sys

from .verification import build_spatial_report


def main() -> int:
    try:
        json.dump(build_spatial_report(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
        return 0
    except Exception as error:  # noqa: BLE001
        json.dump({"code": "SPATIAL_WORKER_ERROR", "message": str(error)}, sys.stderr)
        sys.stderr.write("\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
