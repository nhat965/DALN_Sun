"""JSON-stdin calibration worker; filesystem access is owned by Node."""

from __future__ import annotations

import json
import sys

from .verification import build_calibration_report


def main() -> int:
    try:
        report = build_calibration_report(json.load(sys.stdin))
        json.dump(report, sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
        return 0
    except Exception as error:  # noqa: BLE001
        json.dump({"code": "CALIBRATION_WORKER_ERROR", "message": str(error)}, sys.stderr)
        sys.stderr.write("\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
