"""Narrow JSON-only worker entry. Frames and GT use disjoint request modes."""
import json
import sqlite3
import subprocess
import sys

from .core import SourceError, normalize_ground_truth, run_frame_adapter, verify_runtime_binding


def main() -> None:
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise SourceError("SOURCE_REQUEST_LIMIT")
    request = json.loads(raw)
    if not isinstance(request, dict):
        raise SourceError("SOURCE_REQUEST_FIELDS_INVALID")
    if request.get("mode") == "FRAMES":
        result = run_frame_adapter(request)
    elif request.get("mode") == "GT":
        result = normalize_ground_truth(request)
    elif request.get("mode") == "RUNTIME":
        result = verify_runtime_binding(request)
    else:
        raise SourceError("SOURCE_ROLE_UNSUPPORTED")
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, RuntimeError, subprocess.SubprocessError, sqlite3.Error) as error:
        print(json.dumps({"code": getattr(error, "code", "SOURCE_WORKER_FAILED"), "message": str(error)}), file=sys.stderr)
        sys.exit(1)
