"""JSON worker boundary for the P1-08 association core."""

from __future__ import annotations

import json
import sys
import tracemalloc

from packages.multi_camera_association.core import associate


def main() -> None:
    tracemalloc.start()
    try:
        request = json.load(sys.stdin)
        result = associate(
            request["tracks"],
            request["spatial_records"],
            request["appearance_records"],
            request["embeddings"],
            request["config"],
            request["processing_run_id"],
        )
        _, peak = tracemalloc.get_traced_memory()
        result["performance"]["python_tracemalloc_peak_bytes"] = peak
        json.dump(result, sys.stdout, separators=(",", ":"), allow_nan=False)
    except Exception as error:
        json.dump(
            {
                "error_type": type(error).__name__,
                "code": getattr(error, "code", "ASSOCIATION_WORKER_FAILED"),
                "message": str(error),
            },
            sys.stderr,
            separators=(",", ":"),
        )
        raise SystemExit(1) from error
    finally:
        tracemalloc.stop()


if __name__ == "__main__":
    main()
