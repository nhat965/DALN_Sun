"""Private JSON-stdin worker used by the secure Node decoding orchestrator."""

from __future__ import annotations

import json
import sys

from .core import DecodingError, run_decoding_contract


def main() -> int:
    try:
        report = run_decoding_contract(json.load(sys.stdin))
        json.dump(report, sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
        return 0 if report["completion"]["failed_videos"] == 0 else 1
    except Exception as error:  # noqa: BLE001
        payload = error.as_dict() if isinstance(error, DecodingError) else {
            "code": "DECODING_WORKER_ERROR", "message": str(error), "details": None
        }
        json.dump(payload, sys.stderr, separators=(",", ":"))
        sys.stderr.write("\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
