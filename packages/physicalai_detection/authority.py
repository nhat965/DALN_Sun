"""Bounded artifact authority. Same-account immutability is required, not OS sandboxing."""

import hashlib
import json
import math
import os
import re
import shutil
import sqlite3
from pathlib import Path

from .metrics import box

ROOT = Path(__file__).resolve().parents[2]
FIXTURE_SCOPE = {
    "dataset_id": "synthetic-d1-detection-fixture",
    "dataset_revision": "1.0.0",
    "site_id": "synthetic-d1-site",
    "scene_id": "synthetic-d1-scene",
    "session_id": "synthetic-d1-session",
}
EMPTY = hashlib.sha256(b"").hexdigest()
MAX_BYTES = 64 * 1024 * 1024
MAX_LINE = 16384
MAX_OUTPUT = 2500000000
STATES = ("PROCESSED_DETECTIONS", "PROCESSED_EMPTY", "UNPROCESSED", "FAILED")


def require(ok, code):
    if not ok:
        raise ValueError(code)


def strict(value, keys):
    require(isinstance(value, dict) and set(value) == set(keys), "UNEXPECTED_FIELDS")


def file_hash(path, expected_size=None):
    h = hashlib.sha256()
    size = 0
    with Path(path).open("rb") as f:
        for data in iter(lambda: f.read(1048576), b""):
            size += len(data)
            require(expected_size is None or size <= expected_size, "ARTIFACT_SIZE")
            h.update(data)
    require(expected_size is None or size == expected_size, "ARTIFACT_SIZE")
    return h.hexdigest()


def disk_budget(reserve=0):
    total = 0
    for base in (ROOT / "reports/generated", ROOT / "datasets/raw/physicalai-smartspaces"):
        for directory, dirs, files in os.walk(base, followlinks=False):
            dirs[:] = [
                n
                for n in dirs
                if not (Path(directory) / n).is_symlink()
                and not (Path(directory) / n).is_junction()
            ]
            for name in files:
                p = Path(directory) / name
                if not p.is_symlink():
                    try:
                        total += p.stat().st_size
                    except FileNotFoundError:
                        pass
    free = shutil.disk_usage(ROOT).free
    require(total + reserve <= 12000000000 and free >= reserve + 1000000000, "DATASET_DISK_BUDGET")
    return {
        "conservative_bytes": total,
        "reserve_bytes": reserve,
        "free_bytes": free,
        "maximum_bytes": 12000000000,
    }


def frozen():
    paths = [
        ("protocol", "configs/evaluation/physicalai-detection-1.0.0.json"),
        ("producer", "configs/detection/physicalai-yolox-tiny-1.0.0.json"),
        ("source_policy", "configs/sources/physicalai-scene041-1.0.0.json"),
        ("manifest", "datasets/manifests/physicalai-smartspaces-scene041.json"),
        ("model_config", "configs/models/yolox-tiny-0.1.1rc0.json"),
    ]
    return {name: read_pinned_json(rel, name) for name, rel in paths}


def source_policy():
    return read_pinned_json("configs/sources/physicalai-scene041-1.0.0.json", "source_policy")


def __getattr__(name):
    # The existing synthetic fixture imports SOURCE directly.
    if name == "SOURCE":
        return source_policy()
    raise AttributeError(name)


def execution_gate(token):
    require(
        token == "AUTHORIZED_STAGE_D2"
        and os.environ.get("SMARTSTORE_NVIDIA_DETECTION_EXECUTION") == "AUTHORIZED_STAGE_D2",
        "NVIDIA_EXECUTION_REQUIRES_SEPARATE_STAGE_D2_AUTHORIZATION",
    )


def plain_path(path, *, exists=True):
    p = Path(path).absolute()
    require(".." not in Path(path).parts, "TRAVERSAL")
    for ancestor in [p, *p.parents]:
        if ancestor.exists() or ancestor.is_symlink():
            require(not ancestor.is_symlink() and not ancestor.is_junction(), "LINK_FORBIDDEN")
    if exists:
        require(p.is_file() or p.is_dir(), "PATH_MISSING")
    require(p.resolve() == p, "CANONICAL_PATH_REQUIRED")
    return p


def child(root, rel):
    require(
        isinstance(rel, str)
        and re.fullmatch(r"[A-Za-z0-9_./-]{1,180}", rel)
        and "\\" not in rel
        and ":" not in rel
        and not rel.startswith("/")
        and all(p not in ("", ".", "..") for p in rel.split("/")),
        "UNSAFE_RELATIVE_PATH",
    )
    p = plain_path(Path(root) / rel)
    require(p.is_relative_to(root) and p.is_file(), "FILE_OUTSIDE_ROOT")
    return p


def no_duplicate_keys(items):
    d = {}
    for k, v in items:
        require(k not in d, "DUPLICATE_JSON_KEY")
        d[k] = v
    return d


def parse_json(data):
    def reject_constant(_):
        raise ValueError("NON_FINITE")

    def finite_float(text):
        value = float(text)
        require(math.isfinite(value), "NON_FINITE")
        return value

    return json.loads(
        data.decode("utf-8", errors="strict"),
        object_pairs_hook=no_duplicate_keys,
        parse_constant=reject_constant,
        parse_float=finite_float,
    )


def read_json_bytes(path, max_bytes):
    p = plain_path(path)
    require(p.is_file() and p.stat().st_size <= max_bytes, "JSON_SIZE")
    with p.open("rb") as stream:
        data = stream.read(max_bytes + 1)
    require(len(data) <= max_bytes, "JSON_SIZE")
    return data


def read_json(path, max_bytes=1024 * 1024, with_digest=False):
    data = read_json_bytes(path, max_bytes)
    value = parse_json(data)
    return (value, hashlib.sha256(data).hexdigest()) if with_digest else value


PINS = read_json(ROOT / "configs/evaluation/physicalai-detection-pins-1.0.0.json")


def read_pinned_json(relative, name):
    data = read_json_bytes(ROOT / relative, 1024 * 1024)
    require(hashlib.sha256(data).hexdigest() == PINS[name + "_sha256"], "FROZEN_" + name.upper())
    return parse_json(data)


def jsonl(path, integrity, max_rows=100000):
    p = plain_path(path)
    strict(integrity, ("status", "size_bytes", "record_count", "sha256"))
    require(
        integrity["status"] == "VERIFIED"
        and type(integrity["size_bytes"]) is int
        and 0 <= integrity["size_bytes"] <= MAX_BYTES
        and type(integrity["record_count"]) is int
        and 0 <= integrity["record_count"] <= max_rows,
        "ARTIFACT_BOUNDS",
    )
    require(p.is_file() and p.stat().st_size == integrity["size_bytes"], "ARTIFACT_SIZE")
    h, size, count = hashlib.sha256(), 0, 0
    with p.open("rb") as f:
        while data := f.readline(MAX_LINE + 1):
            size += len(data)
            count += 1
            h.update(data)
            require(
                len(data) <= MAX_LINE
                and data.endswith(b"\n")
                and size <= MAX_BYTES
                and size <= integrity["size_bytes"]
                and count <= max_rows,
                "ARTIFACT_STREAM_BOUND",
            )
            yield parse_json(data)
    require(
        size == integrity["size_bytes"]
        and count == integrity["record_count"]
        and h.hexdigest() == integrity["sha256"],
        "CONSUMED_ARTIFACT_INTEGRITY",
    )


def integrity(path, count):
    return {
        "status": "VERIFIED",
        "size_bytes": Path(path).stat().st_size,
        "record_count": count,
        "sha256": file_hash(path),
    }


def expected_keys(selection, evidence, source=None):
    if source is None:
        source = source_policy()
    strict(selection, ("kind", "camera_ids", "start", "end_exclusive", "stride"))
    cams = selection["camera_ids"]
    require(
        isinstance(cams, list)
        and cams
        and len(set(cams)) == len(cams)
        and cams == sorted(cams)
        and set(cams) <= set(source["camera_ids"]),
        "CAMERA_SELECTION",
    )
    a, b = selection["start"], selection["end_exclusive"]
    require(
        type(a) is int and type(b) is int and 0 <= a < b <= 300 and selection["stride"] == 1,
        "FRAME_SELECTION",
    )
    if evidence == "MODEL_PREDICTION":
        require(
            cams == source["camera_ids"]
            and a == 0
            and (
                (selection["kind"] == "FULL" and b == 300)
                or (selection["kind"] == "SMOKE" and b == 3)
            ),
            "FIXED_SOURCE_SELECTION",
        )
    else:
        require(
            evidence == "SYNTHETIC_FIXTURE" and selection["kind"] == "FIXTURE", "FIXTURE_ISOLATION"
        )
    return [(c, f) for c in cams for f in range(a, b)]


def frame_timestamp(index, source):
    timeline = source["timeline"]
    return {
        "status": "AVAILABLE",
        "source": "PRESENTATION_TIMESTAMP",
        "ticks": timeline["first_pts"] + index * timeline["pilot_pts_step"],
        "timebase": dict(timeline["timebase"]),
    }


def expected_frame_context(camera, index, scope, source):
    pilot = source["pilot"]
    timeline = source["timeline"]
    require(
        camera in source["camera_ids"]
        and type(index) is int
        and pilot["start"] <= index < pilot["end_exclusive"],
        "SOURCE_CAMERA_FRAME_INVALID",
    )
    require(scope in (FIXTURE_SCOPE, source["scope"]), "SOURCE_FRAME_BINDING")
    fixture = scope == FIXTURE_SCOPE
    return {
        "dataset_scope": dict(scope),
        "camera_id": camera,
        "sensor_id": camera + ":rgb",
        "publisher_camera_id": int(camera.split("_")[1]),
        "source_frame_index": index,
        "timeline_id": "synthetic:d1:pts" if fixture else timeline["timeline_id"],
        "video_asset_id": ("synthetic:video:" if fixture else "video:") + camera,
        "timestamp": frame_timestamp(index, source),
        "image": {
            "width": timeline["width"],
            "height": timeline["height"],
            "coordinate_space": "MONO_ENCODED_PIXELS",
        },
        "status": "AVAILABLE",
        "physical_synchronization": timeline["physical_sync"],
        "layout": "FULL_MONO_VIEW_NO_CROP",
    }


def frame(context, scope, source):
    require(
        "camera_id" in context and "source_frame_index" in context, "GT_FREE_CONTEXT_ALLOWLIST"
    )
    expected = expected_frame_context(context["camera_id"], context["source_frame_index"], scope, source)
    keys = set(expected)
    require(set(context) in (keys, keys | {"pixel_sha256"}), "GT_FREE_CONTEXT_ALLOWLIST")
    require({k: context[k] for k in keys} == expected, "SOURCE_FRAME_BINDING")
    return prediction_frame(expected)


def prediction_frame(context):
    return {
        "camera_id": context["camera_id"],
        "sensor_id": context["sensor_id"],
        "video_asset_id": context["video_asset_id"],
        "source_frame_index": context["source_frame_index"],
        "frame_index_scope": "VIDEO_ASSET_ZERO_BASED",
        "sampling": {"method": "ALL_FRAMES", "stride": 1},
        "image": context["image"],
        "timestamp": context["timestamp"],
        "synchronization_status": "METADATA_ALIGNED",
    }


def fixture_context(camera="camera_0361", index=2):
    return expected_frame_context(camera, index, FIXTURE_SCOPE, source_policy())


def validate_record(r, scope, source):
    require(
        r.get("schema_version") == "1.2.0"
        and r.get("record_type") == "DETECTION"
        and r.get("data_mode") == "PREDICTED"
        and r.get("dataset_scope") == scope
        and r.get("provenance", {}).get("classification") == "SYNTHETIC",
        "PREDICTION_SCOPE_TYPE",
    )
    require(
        set(r)
        == {
            "schema_version",
            "record_type",
            "record_id",
            "data_mode",
            "dataset_scope",
            "frame",
            "producer",
            "provenance",
            "payload",
        },
        "PREDICTION_FIELDS",
    )
    f = r["frame"]
    c, n = f["camera_id"], f["source_frame_index"]
    ctx = expected_frame_context(c, n, scope, source)
    require(f == prediction_frame(ctx), "PREDICTION_FRAME_BINDING")
    p = r["payload"]
    require(
        p["class"] == {"class_id": 0, "name_status": "KNOWN", "class_name": "person"}
        and p["validity_status"] == "VALID",
        "PERSON_ONLY",
    )
    s = p["detection_score"]
    require(
        set(s) == {"status", "value"}
        and s["status"] == "AVAILABLE"
        and type(s["value"]) in (int, float)
        and math.isfinite(s["value"])
        and 0.1 <= s["value"] <= 1,
        "PRODUCER_SCORE_SUPPORT",
    )
    b = p["bounding_box"]
    a = box(b["values"])
    require(
        set(b)
        == {
            "format",
            "coordinate_space",
            "edge_convention",
            "values",
            "image_width",
            "image_height",
            "clipping_policy",
        }
        | ({"unclipped_values"} if b["clipping_policy"] == "CLIP_RECORDED" else set()),
        "BOX_FIELDS",
    )
    require(
        b["coordinate_space"] == "MONO_ENCODED_PIXELS"
        and b["image_width"] == 1920
        and b["image_height"] == 1080
        and b["format"] == "XYXY"
        and b["edge_convention"] == "CONTINUOUS_HALF_OPEN"
        and a[0] >= 0
        and a[1] >= 0
        and a[2] <= 1920
        and a[3] <= 1080,
        "CANONICAL_PREDICTION_BOX",
    )
    require(b["clipping_policy"] in ("REJECT", "CLIP_RECORDED"), "CLIP_POLICY")
    if b["clipping_policy"] == "CLIP_RECORDED":
        raw = box(b["unclipped_values"])
        require((raw < 0).any() or raw[2] > 1920 or raw[3] > 1080, "CLIP_PROVENANCE")
        require(
            [max(0, min(v, limit)) for v, limit in zip(raw, [1920, 1080, 1920, 1080], strict=True)]
            == list(a),
            "CLIP_ARITHMETIC",
        )
    require(
        isinstance(r["record_id"], str) and 0 < len(r["record_id"].encode()) <= 500, "RECORD_ID"
    )
    require(r["producer"]["artifact_sha256"] == PINS["model_sha256"], "MODEL_PROVENANCE")
    return {
        "id": r["record_id"],
        "camera": source["camera_ids"].index(c),
        "frame": n,
        "score": s["value"],
        "box": a.tolist(),
    }


def id_digest(ids):
    return hashlib.sha256(
        b"".join(x.encode() + b"\n" for x in sorted(ids, key=lambda x: x.encode()))
    ).hexdigest()


class Bundle:
    """Validated small SQLite index, bounded cache; raw records never accumulated in RAM."""

    def __init__(
        self, root, temp_directory, token=None, *, prepared=False, manifest_sha256=None, configuration=None
    ):
        self.configuration = frozen() if configuration is None else configuration
        source = self.configuration["source_policy"]
        self.root = plain_path(root)
        private = any(p.lower().startswith(".physicalai-stage-") for p in self.root.parts)
        require(prepared or not private, "PRIVATE_STAGING")
        self.manifest_name = "run-manifest.pending.json" if prepared else "run-manifest.json"
        manifest_path = child(self.root, self.manifest_name)
        self.manifest, self.manifest_sha256 = read_json(manifest_path, with_digest=True)
        require(
            manifest_sha256 is None or self.manifest_sha256 == manifest_sha256,
            "RUN_MANIFEST_BINDING",
        )
        m = self.manifest
        strict(
            m,
            (
                "schema_version",
                "status",
                "evidence_class",
                "dataset_scope",
                "selection",
                "protocol_sha256",
                "producer_sha256",
                "source_policy_sha256",
                "manifest_sha256",
                "model_sha256",
                "coverage",
                "shards",
            ),
        )
        require(m["schema_version"] == "1.0.0" and m["status"] == "COMPLETE", "INCOMPLETE_RUN")
        self.actual = m["evidence_class"] == "MODEL_PREDICTION"
        if self.actual:
            execution_gate(token)
            require(not prepared or private, "PRIVATE_STAGING_REQUIRED")
        scope = source["scope"] if self.actual else FIXTURE_SCOPE
        require(m["dataset_scope"] == scope, "DATASET_CONTAMINATION")
        for name in ("protocol", "producer", "source_policy", "manifest", "model"):
            require(m[name + "_sha256"] == PINS[name + "_sha256"], "HASH_PIN_" + name)
        self.keys = expected_keys(m["selection"], m["evidence_class"], source)
        self.key_set = set(self.keys)
        require(isinstance(m["shards"], list) and len(m["shards"]) <= 300, "SHARD_BOUND")
        expected_shards = {f"shards/{c}-{n // 10:03d}.jsonl" for c, n in self.keys}
        names = [s["relative_path"] for s in m["shards"]]
        require(len(set(names)) == len(names) and set(names) == expected_shards, "SHARD_SET")
        initial_inventory = self.check_inventory(expected_shards)
        import tempfile

        temp = plain_path(temp_directory)
        require(
            temp.is_dir() and temp.is_relative_to(ROOT / "reports/generated"),
            "AUTHORIZED_TEMP_REQUIRED",
        )
        handle, name = tempfile.mkstemp(prefix="detection-", suffix=".sqlite", dir=temp)
        os.close(handle)
        self.db_path = Path(name)
        self.db = None
        self.coverage = {}
        try:
            self.db = sqlite3.connect(name)
            self.db.execute("pragma cache_size=-8192")
            self.db.execute("pragma temp_store=FILE")
            self.db.execute(
                "create table predictions(id text primary key, camera integer, frame integer, score real, box text)"
            )
            self.db.execute("create index image_index on predictions(camera,frame)")
            for shard in m["shards"]:
                require(
                    shard["dataset_scope"] == scope
                    and shard["artifact_status"] == "COMPLETE"
                    and shard["record_schema_version"] == "1.2.0"
                    and shard["record_type"] == "DETECTION"
                    and shard["data_mode"] == "PREDICTED",
                    "SHARD_CONTRACT_SCOPE",
                )
                for r in jsonl(child(self.root, shard["relative_path"]), shard["integrity"], 3000):
                    p = validate_record(r, scope, source)
                    c = source["camera_ids"][p["camera"]]
                    require(
                        (c, p["frame"]) in self.key_set
                        and shard["relative_path"] == f"shards/{c}-{p['frame'] // 10:03d}.jsonl",
                        "SHARD_FRAME_BINDING",
                    )
                    self.db.execute(
                        "insert into predictions values(?,?,?,?,?)",
                        (p["id"], p["camera"], p["frame"], p["score"], json.dumps(p["box"])),
                    )
            require(m["coverage"]["relative_path"] == "coverage.jsonl", "COVERAGE_PATH")
            for c in jsonl(child(self.root, "coverage.jsonl"), m["coverage"]["integrity"], 3000):
                strict(
                    c,
                    (
                        "schema_version",
                        "dataset_scope",
                        "camera_id",
                        "source_frame_index",
                        "timestamp",
                        "status",
                        "prediction_count",
                        "prediction_ids_sha256",
                        "reason",
                    ),
                )
                key = (c["camera_id"], c["source_frame_index"])
                require(
                    c["schema_version"] == "1.0.0"
                    and c["dataset_scope"] == scope
                    and key in self.key_set
                    and key not in self.coverage,
                    "COVERAGE_SCOPE_DUPLICATE",
                )
                require(
                    c["status"] in STATES[:2] and c["reason"] is None, "UNPROCESSED_OR_FAILED_FRAME"
                )
                ci = source["camera_ids"].index(key[0])
                ids = [
                    r[0]
                    for r in self.db.execute(
                        "select id from predictions where camera=? and frame=?", (ci, key[1])
                    )
                ]
                require(
                    c["prediction_count"] == len(ids)
                    and len(ids) <= 300
                    and c["prediction_ids_sha256"] == id_digest(ids)
                    and (c["status"] == STATES[0]) == bool(ids),
                    "COVERAGE_PREDICTION_RECONCILIATION",
                )
                require(c["timestamp"] == frame_timestamp(key[1], source), "COVERAGE_PTS")
                self.coverage[key] = c
            require(set(self.coverage) == set(self.keys), "INCOMPLETE_COVERAGE")
            self.db.execute(
                "create table ranks as select id,row_number() over (order by score desc,camera,frame,cast(id as blob)) as rank from predictions"
            )
            self.db.execute("create unique index rank_ids on ranks(id)")
            self.db.commit()
            # Reconcile after indexing to catch changes to files already consumed.
            for artifact in [*m["shards"], m["coverage"]]:
                item = artifact["integrity"]
                require(
                    file_hash(child(self.root, artifact["relative_path"]), item["size_bytes"])
                    == item["sha256"],
                    "ADMISSION_ARTIFACT_CHANGED",
                )
            _, final_digest = read_json(child(self.root, self.manifest_name), with_digest=True)
            require(final_digest == self.manifest_sha256, "ADMISSION_MANIFEST_CHANGED")
            require(self.check_inventory(expected_shards) == initial_inventory, "ADMISSION_INVENTORY_CHANGED")
        except BaseException:
            self.close()
            raise

    def check_inventory(self, expected_shards):
        expected = {Path(name).name for name in expected_shards}
        main = {self.manifest_name, "coverage.jsonl", "shards"}
        shards = plain_path(self.root / "shards")
        require(shards.is_dir(), "SHARD_DIRECTORY_REQUIRED")
        for directory, remaining in ((self.root, main), (shards, expected)):
            for entry in directory.iterdir():
                require(entry.name in remaining, "UNEXPECTED_OR_OVERSIZED_RUN_FILES")
                remaining.remove(entry.name)
            require(not remaining, "UNEXPECTED_OR_OVERSIZED_RUN_FILES")
        inventory = {}
        total = 0
        for name in expected_shards | {self.manifest_name, "coverage.jsonl"}:
            stat = child(self.root, name).stat()
            total += stat.st_size
            inventory[name] = (
                stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns
            )
        require(total <= MAX_OUTPUT, "UNEXPECTED_OR_OVERSIZED_RUN_FILES")
        return inventory

    def predictions(self, camera, frame_index):
        return [
            {
                "id": i,
                "camera": camera,
                "frame": frame_index,
                "score": s,
                "box": json.loads(b),
                "rank": rank,
            }
            for i, s, b, rank in self.db.execute(
                "select p.id,score,box,rank from predictions p join ranks r on p.id=r.id where camera=? and frame=? order by cast(p.id as blob)",
                (camera, frame_index),
            )
        ]

    def close(self):
        if self.db is not None:
            self.db.close()
        self.db_path.unlink(missing_ok=True)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
