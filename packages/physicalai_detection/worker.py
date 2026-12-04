"""JSON-only worker. Importing the worker never constructs or warms a model."""

import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys

from .authority import Bundle, parse_json, plain_path, require, strict

MAX_REQUEST = 32768
MAX_RESPONSE = 1024 * 1024
PREDICTION_REQUEST_FIELDS = (
    "mode", "bundle_directory", "temp_directory", "authorization", "manifest_sha256"
)


def sha256_string(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def invocation_scratch(request):
    scratch = plain_path(request["temp_directory"])
    require(
        scratch.is_dir()
        and scratch.name.startswith(".physicalai-scratch-")
        and str(scratch) == os.environ.get("SQLITE_TMPDIR"),
        "INVOCATION_SCRATCH",
    )
    return scratch


def open_bundle(request):
    strict(request, PREDICTION_REQUEST_FIELDS)
    require(sha256_string(request["manifest_sha256"]), "RUN_MANIFEST_BINDING")
    return Bundle(
        request["bundle_directory"],
        invocation_scratch(request),
        request["authorization"],
        manifest_sha256=request["manifest_sha256"],
    )


def run(request):
    require(isinstance(request, dict), "WORKER_REQUEST_OBJECT")
    mode = request.get("mode")
    if mode == "VALIDATE":
        with open_bundle(request) as bundle:
            return {
                "status": "VALIDATED",
                "manifest_sha256": bundle.manifest_sha256,
                "images": len(bundle.keys),
                "records": bundle.db.execute("select count(*) from predictions").fetchone()[0],
            }
    if mode == "PRODUCE":
        strict(
            request,
            ("mode", "source_request", "output_directory", "selection_kind", "authorization", "temp_directory"),
        )
        from .producer import produce_real

        return produce_real(
            request["source_request"],
            request["output_directory"],
            request["selection_kind"],
            request["authorization"],
            invocation_scratch(request),
        )
    raise ValueError("WORKER_ROLE_FORBIDDEN")


def receive():
    data = sys.stdin.buffer.readline(MAX_REQUEST + 1)
    require(0 < len(data) <= MAX_REQUEST and data.endswith(b"\n"), "WORKER_REQUEST_FRAME")
    request = parse_json(data)
    require(isinstance(request, dict), "WORKER_REQUEST_OBJECT")
    return request


def send(result):
    data = (json.dumps(result, allow_nan=False) + "\n").encode("utf-8")
    require(len(data) <= MAX_RESPONSE, "WORKER_RESPONSE_BOUND")
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def evaluate_session(request):
    with open_bundle(request) as bundle:
        require(
            not bundle.actual or bundle.manifest["selection"]["kind"] == "FULL",
            "SMOKE_SCORING_FORBIDDEN",
        )
        challenge = secrets.token_hex(16)
        send({
            "status": "PREDICTIONS_ADMITTED",
            "manifest_sha256": bundle.manifest_sha256,
            "dataset_scope": bundle.manifest["dataset_scope"],
            "challenge": challenge,
        })
        continuation = receive()
        strict(
            continuation,
            (
                "mode",
                "manifest_sha256",
                "challenge",
                "gt_path",
                "gt_sha256",
                "availability_path",
                "availability_sha256",
                "output_directory",
            ),
        )
        require(
            continuation["mode"] == "EVALUATE_ADMITTED"
            and continuation["manifest_sha256"] == bundle.manifest_sha256
            and continuation["challenge"] == challenge
            and isinstance(continuation["gt_path"], str)
            and isinstance(continuation["output_directory"], str)
            and sha256_string(continuation["gt_sha256"]),
            "WORKER_CONTINUATION_BINDING",
        )
        av_path, av_hash = continuation["availability_path"], continuation["availability_sha256"]
        require(
            (isinstance(av_path, str) and sha256_string(av_hash))
            if bundle.actual else (av_path is None and av_hash is None),
            "WORKER_AVAILABILITY_BINDING",
        )
        require(not sys.stdin.buffer.read(1), "EXTRA_WORKER_REQUEST")
        from .evaluator import write_admitted_evaluation

        return write_admitted_evaluation(
            bundle,
            continuation["gt_path"],
            continuation["output_directory"],
            av_path,
            request["authorization"],
            expected=(continuation["gt_sha256"], av_hash),
        )


def main():
    try:
        request = receive()
        if request.get("mode") == "ADMIT_PREDICTIONS":
            result = evaluate_session(request)
        else:
            require(not sys.stdin.buffer.read(1), "EXTRA_WORKER_REQUEST")
            result = run(request)
        send(result)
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
