"""Runtime checks shared by the producers and the bundle reader."""

import hashlib
import json
import re

VERSION = "1.0.0"
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
ARCHIVES = {
    "train": "272dcd90f2a12020dfe40542b54196dc36309a0e42298ff50f3c384956369ad0",
    "validation": "1287dc0b491f3eab5807d216bb96db2436da845ed0ea6e4ec69daf6182873836",
    "test": "26a376627f22df0702d1bb536dd073843d3720a6b4a1788d4d226513a3ac8a25",
}
CHANNELS = ("ANNOTATION", "PREDICTION", "SIMULATION")
CLASSES = ("take", "put", "touch")
RANKS = ("rank0", "rank1")
EVENT = "EVENT_LOCALIZATION"
CLIP = "CLIP_CLASSIFICATION"
COORDINATE = "normalized_image_xy_xright_ydown"
TEMPORAL = {
    "unit": "normalized_raw",
    "convention": "RA02_INTERNAL_HALF_OPEN",
    "source_semantics": "UNRESOLVED_FRAME_VS_DURATION",
}
CAPABILITIES = ("ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def exact(value, fields, name):
    require(
        isinstance(value, dict) and value.keys() == set(fields.split()),
        f"{name} has missing or extra fields",
    )


def match(value, pattern, name):
    require(isinstance(value, str) and re.fullmatch(pattern, value), f"Invalid {name}")


def digest(value):
    return hashlib.sha256(value).hexdigest()


def check_sha(value):
    match(value, r"[0-9a-f]{64}", "SHA-256")


def check_sample(value):
    match(value, r"[0-9]{6}", "sample_id")


def check_identifier(value):
    match(value, r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", "identifier")


def check_dataset(dataset):
    exact(dataset, "id revision split", "dataset")
    require(
        dataset["id"] == "RetailAction"
        and dataset["revision"] == REVISION
        and isinstance(dataset["split"], str)
        and dataset["split"] in ARCHIVES,
        "Unsupported dataset scope",
    )


def check_model(model):
    exact(model, "revision checkpoint_sha256 preprocess_sha256 output_capabilities", "model")
    revision = model["revision"]
    require(
        isinstance(revision, str) and len(revision) <= 128 and revision.strip(),
        "Invalid model revision",
    )
    check_sha(model["checkpoint_sha256"])
    check_sha(model["preprocess_sha256"])
    capabilities = model["output_capabilities"]
    require(
        isinstance(capabilities, list)
        and "ACTION_CLASS" in capabilities
        and all(capability in CAPABILITIES for capability in capabilities)
        and len(set(capabilities)) == len(capabilities),
        "Invalid output capabilities",
    )


def check_lineage(lineage, dataset, sample_id):
    exact(lineage, "metadata_sha256 archive_sha256 member_path", "annotation lineage")
    check_sha(lineage["metadata_sha256"])
    split = dataset["split"]
    require(lineage["archive_sha256"] == ARCHIVES[split], "Unknown annotation archive digest")
    require(
        lineage["member_path"] == f"{split}/{sample_id}/metadata.json",
        "Annotation member does not match the sample scope",
    )


def asset_class(channel):
    return "synthetic" if channel == "SIMULATION" else "real"


def unit_interval(value, name):
    require(type(value) in (int, float) and 0 <= value <= 1, f"Invalid {name}")


def check_temporal(temporal, available):
    exact(temporal, "state start end unit convention source_semantics", "temporal")
    require(all(temporal[key] == val for key, val in TEMPORAL.items()), "Unknown temporal convention")
    expected_state = "AVAILABLE" if available else "NOT_PREDICTED"
    require(temporal["state"] == expected_state, "Unexpected temporal state")
    start, end = temporal["start"], temporal["end"]
    if available:
        unit_interval(start, "temporal.start")
        unit_interval(end, "temporal.end")
        require(start <= end, "Reversed interval")
    else:
        require(start is None and end is None, "Unpredicted intervals require null bounds")


def check_contacts(contacts, observable, *, prediction):
    exact(contacts, "rank0 rank1", "contacts")
    allowed = ("AVAILABLE", "MISSING") if observable else ("NOT_PREDICTED",)
    if observable and prediction:
        allowed += ("NOT_PREDICTED",)
    for rank in RANKS:
        point = contacts[rank]
        exact(point, "state x y", f"contacts.{rank}")
        require(point["state"] in allowed, f"Unexpected {rank} contact state")
        if point["state"] == "AVAILABLE":
            unit_interval(point["x"], f"{rank}.x")
            unit_interval(point["y"], f"{rank}.y")
        else:
            require(point["x"] is None and point["y"] is None, "Missing points require null axes")


def validate_event(record):
    """Return a valid 1.0.0 event record or raise ValueError."""
    exact(
        record,
        "record_type schema_version source_type asset_class dataset sample_id event_id "
        "action_class task temporal contacts coordinate_convention confidence model annotation",
        "event",
    )
    require(
        record["record_type"] == "RETAIL_EVENT" and record["schema_version"] == VERSION,
        "Unsupported event type or version",
    )
    dataset, sample_id = record["dataset"], record["sample_id"]
    check_dataset(dataset)
    check_sample(sample_id)
    check_identifier(record["event_id"])
    require(record["action_class"] in CLASSES, "Unknown action class")
    require(record["coordinate_convention"] == COORDINATE, "Unknown coordinate convention")
    channel, task = record["source_type"], record["task"]
    require(channel in CHANNELS and record["asset_class"] == asset_class(channel), "Invalid channel")
    require(task in (EVENT, CLIP), "Unknown output task")
    model, annotation, confidence = record["model"], record["annotation"], record["confidence"]

    if channel == "PREDICTION":
        require(annotation is None, "Predictions cannot carry annotation lineage")
        check_model(model)
        unit_interval(confidence, "confidence")
        capabilities = model["output_capabilities"]
        if task == CLIP:
            require(capabilities == ["ACTION_CLASS"], "Clip classification is class-only")
        else:
            require("TEMPORAL_INTERVAL" in capabilities, "Event localization requires intervals")
        contacts_observable = "CONTACT_POINTS" in capabilities
    else:
        require(task == EVENT and model is None and confidence is None, "Unexpected model output")
        if channel == "ANNOTATION":
            check_lineage(annotation, dataset, sample_id)
        else:
            require(annotation is None, "Simulation cannot carry publisher lineage")
        contacts_observable = True
    check_temporal(record["temporal"], task == EVENT)
    check_contacts(record["contacts"], contacts_observable, prediction=channel == "PREDICTION")
    return record


def reject_duplicate_fields(items):
    obj = dict(items)
    require(len(obj) == len(items), "Duplicate JSON object field")
    return obj


def reject_constant(value):
    raise ValueError(f"Non-finite JSON constant {value}")


def read_json(data):
    return json.loads(data, object_pairs_hook=reject_duplicate_fields, parse_constant=reject_constant)


def json_bytes(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def annotation_events(rawcontent, scope, lineage):
    """Build annotation records from the exact verified archive metadata bytes."""
    exact(scope, "dataset sample_id", "annotation sample scope")
    dataset, sample_id = scope["dataset"], scope["sample_id"]
    check_dataset(dataset)
    check_sample(sample_id)
    check_lineage(lineage, dataset, sample_id)
    require(isinstance(rawcontent, bytes), "Annotation adapter requires original metadata bytes")
    require(digest(rawcontent) == lineage["metadata_sha256"], "Metadata SHA-256 mismatch")
    metadata = read_json(rawcontent)
    try:
        actions = metadata["content"]["labels"]["action"]
    except (KeyError, TypeError) as error:
        raise ValueError("Missing action annotation array") from error
    require(isinstance(actions, list), "Invalid action annotation array")

    records = []
    for index, action in enumerate(actions):
        exact(action, "label start end spatial", "source action")
        spatial = action["spatial"]
        require(spatial is None or isinstance(spatial, dict), "Malformed spatial annotation")
        source_points = None if spatial is None else spatial.get("action_cam")
        require(source_points is None or isinstance(source_points, dict), "Malformed source points")
        contacts = {}
        for rank in RANKS:
            point = None if source_points is None else source_points.get(rank)
            if point is None:
                contacts[rank] = {"state": "MISSING", "x": None, "y": None}
            else:
                exact(point, "x y", "source contact point")
                contacts[rank] = {"state": "AVAILABLE", **point}
        record = {
            "record_type": "RETAIL_EVENT",
            "schema_version": VERSION,
            "source_type": "ANNOTATION",
            "asset_class": "real",
            "dataset": dict(dataset),
            "sample_id": sample_id,
            "event_id": f"annotation-{index}",
            "action_class": action["label"],
            "task": EVENT,
            "temporal": {**TEMPORAL, "state": "AVAILABLE", "start": action["start"], "end": action["end"]},
            "contacts": contacts,
            "coordinate_convention": COORDINATE,
            "confidence": None,
            "model": None,
            "annotation": dict(lineage),
        }
        records.append(validate_event(record))
    return records
