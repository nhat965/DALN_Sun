"""JSON-only worker. Importing the worker never constructs or warms a model."""

import json
import sqlite3
import subprocess
import sys

from .authority import Bundle, require, strict


def run(request):
    mode = request.get("mode")
    if mode == "VALIDATE":
        strict(request, ("mode", "bundle_directory", "temp_directory", "authorization"))
        with Bundle(
            request["bundle_directory"], request["temp_directory"], request["authorization"]
        ) as bundle:
            return {
                "status": "VALIDATED",
                "images": len(bundle.keys),
                "records": bundle.db.execute("select count(*) from predictions").fetchone()[0],
            }
    if mode == "PRODUCE":
        strict(
            request,
            ("mode", "source_request", "output_directory", "selection_kind", "authorization"),
        )
        from .producer import produce_real

        manifest = produce_real(
            request["source_request"],
            request["output_directory"],
            request["selection_kind"],
            request["authorization"],
        )
        return {
            "status": "COMPLETE",
            "images": manifest["coverage"]["integrity"]["record_count"],
            "shards": len(manifest["shards"]),
        }
    if mode == "EVALUATE":
        strict(
            request,
            (
                "mode",
                "bundle_directory",
                "gt_path",
                "availability_path",
                "output_directory",
                "temp_directory",
                "authorization",
            ),
        )
        from .evaluator import write_evaluation

        return write_evaluation(
            request["bundle_directory"],
            request["gt_path"],
            request["output_directory"],
            request["temp_directory"],
            request["availability_path"],
            request["authorization"],
        )
    raise ValueError("WORKER_ROLE_FORBIDDEN")


def main():
    try:
        data = sys.stdin.buffer.read(32769)
        require(len(data) <= 32768, "WORKER_REQUEST_BOUND")
        result = run(json.loads(data))
        print(json.dumps(result, allow_nan=False))
        return 0
    except (
        ValueError,
        KeyError,
        OSError,
        RuntimeError,
        TypeError,
        sqlite3.Error,
        StopIteration,
        subprocess.SubprocessError,
    ) as error:
        print(json.dumps({"status": "FAILED", "reason": str(error)[:1000]}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
