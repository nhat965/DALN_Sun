"""Authorized inputs → eligibility → pure metrics → versioned scalar serialization."""

import json
from hashlib import sha256

from .authority import (
    FIXTURE_SCOPE,
    PINS,
    ROOT,
    Bundle,
    execution_gate,
    jsonl,
    parse_json,
    plain_path,
    read_json,
    require,
    strict,
)
from .metrics import POLICIES, canonical, digest, evaluate_images, transform_gt

LIMITATIONS = [
    "ANNOTATION_RELATIVE_ONLY: completeness, visibility and ignore semantics unresolved.",
    "No exhaustive detection accuracy, official NVIDIA benchmark equivalence or real-world generalization.",
    "AP support is retained producer scores >=0.10, NMS IoU>0.45 suppressed, cap300; no evaluator truncation.",
    "Secondary changes GT boundary handling only; identical canonical predictions, scores and eligibility.",
    "Evaluation replay determinism does not establish full model inference determinism.",
    "No TN, classification accuracy, world localization, association, trajectory or official 3D HOTA.",
]
SCALAR_METRICS = ("precision", "recall", "f1", "ap50", "ap50_95")


def load_ground_truth(bundle, gt_path, availability_path=None, token=None, *, expected=None):
    """Only evaluator can see GT. Actual normalized artifacts have exact existing hashes."""
    db = bundle.db
    source = bundle.configuration["source_policy"]
    db.execute(
        "create table gt(camera integer, frame integer, object_id integer, line integer, xywh text, primary key(camera,frame,object_id), unique(line))"
    )
    availability = {}
    if bundle.actual:
        execution_gate(token)
        require(bundle.manifest["selection"]["kind"] == "FULL", "SMOKE_SCORING_FORBIDDEN")
        protocol = bundle.configuration["protocol"]
        eligibility = protocol["eligibility"]
        excluded = set(eligibility["excluded_source_indices"])
        gti = {
            "status": "VERIFIED",
            "size_bytes": 30743117,
            "record_count": eligibility["expected_gt_observations"],
            "sha256": protocol["source"]["normalized_gt_sha256"],
        }
        avi = {
            "status": "VERIFIED",
            "size_bytes": 3533205,
            "record_count": eligibility["inference_camera_frames"],
            "sha256": protocol["source"]["availability_sha256"],
        }
        require(
            expected is None or expected == (gti["sha256"], avi["sha256"]),
            "GT_AVAILABILITY_BINDING",
        )
        for g in jsonl(gt_path, gti):
            require(
                g["dataset_scope"] == source["scope"]
                and g["data_mode"] == "GROUND_TRUTH"
                and g["source_annotation"]["sha256"] == protocol["source"]["raw_gt_sha256"],
                "GT_PROVENANCE",
            )
            f = g["frame"]
            c, n = f["camera_id"], f["source_frame_index"]
            require((c, n) in bundle.key_set and n not in excluded, "GT_FRAME")
            raw = g["raw_box"]["xywh"]
            transform_gt(raw, POLICIES[0])
            db.execute(
                "insert into gt values(?,?,?,?,?)",
                (
                    source["camera_ids"].index(c),
                    n,
                    g["publisher_object_id"],
                    g["source_annotation"]["source_line"],
                    json.dumps(raw),
                ),
            )
        for a in jsonl(availability_path, avi, eligibility["inference_camera_frames"]):
            c, n = a["frame"]["camera_id"], a["frame"]["source_frame_index"]
            key = (c, n)
            require(
                key in bundle.key_set
                and key not in availability
                and a["dataset_scope"] == source["scope"]
                and a["verified_negative"] is False
                and a["completeness"] == "UNRESOLVED",
                "AVAILABILITY_SCOPE",
            )
            count = db.execute(
                "select count(*) from gt where camera=? and frame=?",
                (source["camera_ids"].index(c), n),
            ).fetchone()[0]
            eligible = n not in excluded
            require(
                count == a["observed_annotation_count"]
                and (count > 0) == eligible
                and a["annotation_status"]
                == (
                    "ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED"
                    if count
                    else "ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED"
                ),
                "AVAILABILITY_GT_RECONCILIATION",
            )
            availability[key] = eligible
        require(
            sum(availability.values()) == eligibility["primary_scoring_camera_frames"]
            and len(availability) == eligibility["inference_camera_frames"],
            "PINNED_ELIGIBILITY",
        )
        gt_hash, av_hash = gti["sha256"], avi["sha256"]
    else:
        require(availability_path is None, "FIXTURE_INPUT_ISOLATION")
        g, gt_hash = read_json(gt_path, 4 * 1024 * 1024, with_digest=True)
        require(expected is None or expected == (gt_hash, None), "GT_AVAILABILITY_BINDING")
        strict(g, ("schema_version", "evidence_class", "dataset_scope", "images"))
        require(
            g["schema_version"] == "1.0.0"
            and g["evidence_class"] == "SYNTHETIC_FIXTURE"
            and g["dataset_scope"] == FIXTURE_SCOPE
            and len(g["images"]) <= 3000,
            "FIXTURE_GT_SCOPE",
        )
        for item in g["images"]:
            strict(item, ("camera_id", "source_frame_index", "eligible", "gt"))
            c, n = item["camera_id"], item["source_frame_index"]
            key = (c, n)
            require(
                key in bundle.key_set and key not in availability and type(item["eligible"]) is bool,
                "FIXTURE_GT_KEY",
            )
            availability[key] = item["eligible"]
            require(
                len(item["gt"]) <= 1000 and (item["eligible"] or not item["gt"]), "FIXTURE_GT_BOUND"
            )
            for row in item["gt"]:
                strict(row, ("object_id", "line", "xywh"))
                require(
                    type(row["object_id"]) is int
                    and row["object_id"] >= 0
                    and type(row["line"]) is int
                    and row["line"] >= 1,
                    "GT_ID_LINE",
                )
                transform_gt(row["xywh"], POLICIES[0])
                db.execute(
                    "insert into gt values(?,?,?,?,?)",
                    (
                        source["camera_ids"].index(c),
                        n,
                        row["object_id"],
                        row["line"],
                        json.dumps(row["xywh"]),
                    ),
                )
        _, final_digest = read_json(gt_path, 4 * 1024 * 1024, with_digest=True)
        require(final_digest == gt_hash, "FIXTURE_GT_CHANGED_DURING_READ")
        av_hash = digest([[c, n, availability[c, n]] for c, n in sorted(availability)])
    require(set(availability) == set(bundle.keys), "MISSING_GT_AVAILABILITY")
    db.commit()
    return availability, gt_hash, av_hash


def evaluate_bundle(bundle, gt_path, availability_path=None, token=None, *, expected=None):
    availability, gt_hash, av_hash = load_ground_truth(
        bundle, gt_path, availability_path, token, expected=expected
    )
    camera_ids = bundle.configuration["source_policy"]["camera_ids"]

    def images():
        for c, n in bundle.keys:
            ci = camera_ids.index(c)
            gt = [
                {"object_id": i, "line": line, "xywh": json.loads(xywh)}
                for i, line, xywh in bundle.db.execute(
                    "select object_id,line,xywh from gt where camera=? and frame=? order by object_id,line",
                    (ci, n),
                )
            ]
            yield {
                "camera": ci,
                "frame": n,
                "eligible": availability[c, n],
                "gt": gt,
                "predictions": bundle.predictions(ci, n),
            }

    cameras = tuple(
        camera_ids.index(c) for c in bundle.manifest["selection"]["camera_ids"]
    )
    numerical = evaluate_images(images(), cameras)
    proof = {
        key: PINS[key]
        for key in (
            "protocol_sha256",
            "producer_sha256",
            "source_policy_sha256",
            "manifest_sha256",
            "model_sha256",
        )
    }
    proof.update(
        gt_sha256=gt_hash,
        availability_sha256=av_hash,
        evidence_class=bundle.manifest["evidence_class"],
        dataset_scope=bundle.manifest["dataset_scope"],
        raw_gt_sha256=bundle.configuration["protocol"]["source"]["raw_gt_sha256"]
        if bundle.actual else gt_hash,
        coverage_sha256=digest([bundle.coverage[k] for k in bundle.keys]),
    )
    content = {
        "implementation_version": "1.0.0",
        "provenance": proof,
        "results": numerical,
        "scientific_evaluation": "NOT_EVALUATED"
        if not bundle.actual
        else "ANNOTATION_RELATIVE_EVALUATED",
        "limitations": LIMITATIONS,
    }
    return {
        **content,
        "semantic_sha256": digest(content),
        "input_bundle_byte_sha256": bundle.manifest_sha256,
    }


def scalar_results(report):
    """EvaluationResult1.1: undefined has a reason and has neither value nor unit."""
    proof = report["provenance"]
    pred_ref = {
        "artifact_id": "physicalai:detection:sealed-predictions",
        "schema_id": "https://smartstore.local/schemas/physicalai-detection-run-1.0.0.schema.json",
        "schema_version": "1.0.0",
        "sha256": report["input_bundle_byte_sha256"],
    }
    gt_ref = {
        "artifact_id": "physicalai:evaluation-only:gt",
        "schema_id": "https://smartstore.local/schemas/physicalai-gt-observation-1.0.0.schema.json"
        if proof["evidence_class"] == "MODEL_PREDICTION"
        else "https://smartstore.local/schemas/physicalai-detection-fixture-1.0.0.schema.json",
        "schema_version": "1.0.0",
        "sha256": proof["gt_sha256"],
    }
    for policy in POLICIES:
        data = report["results"]["policies"][policy]
        scopes = [("POOLED", None, data["pooled"]["metrics"], data["pooled"]["counts"])]
        scopes += [("CAMERA", c, r["metrics"], r["counts"]) for c, r in data["per_camera"].items()]
        scopes += [("MACRO", None, data["macro"], data["pooled"]["counts"])]
        for kind, camera, metrics, counts in scopes:
            for name in SCALAR_METRICS:
                metric = metrics[name]
                defined = metric["value"] is not None
                result = {
                    "schema_version": "1.1.0",
                    "evaluation_id": f"detection:{policy}:{kind}:{camera}:{name}",
                    "experiment_ref": "physicalai-detection-1.0.0",
                    "metric": {
                        "name": "annotation_relative_" + name,
                        "implementation": "smartstore.numpy.detection",
                        "implementation_version": "1.0.0",
                        "coordinate_domain": "IMAGE_DETECTION",
                    },
                    "protocol": policy,
                    "prediction_artifact": pred_ref,
                    "ground_truth_artifact": gt_ref,
                    "prediction_data_mode": "PREDICTED",
                    "ground_truth_data_mode": "GROUND_TRUTH",
                    "dataset_scope": proof["dataset_scope"],
                    "dataset_split": "VALIDATION"
                    if proof["evidence_class"] == "MODEL_PREDICTION"
                    else "SYNTHETIC_FIXTURE",
                    "coordinate_representation": {
                        "prediction_space": "MONO_ENCODED_PIXELS",
                        "ground_truth_space": "MONO_ENCODED_PIXELS",
                        "unit": "pixel",
                    },
                    "matching_criteria": {
                        "algorithm": "CONFIDENCE_GREEDY",
                        "confidence_floor": 0.1,
                        "nms_iou": 0.45,
                        "producer_cap": 300,
                        "iou_percentages": list(range(50, 96, 5)),
                        "recall_grid_points": 101,
                        "extra_evaluator_truncation": False,
                    },
                    "sample_count": report["results"]["eligible_images_by_camera"][camera]
                    if kind == "CAMERA"
                    else sum(report["results"]["eligible_images_by_camera"].values()),
                    "status": "EVALUATED" if defined else "INSUFFICIENT_EVIDENCE",
                    "limitations": report["limitations"],
                    "detection_context": {
                        **proof,
                        "semantic_sha256": report["semantic_sha256"],
                        "scope_kind": kind,
                        "camera_ordinal": int(camera) if camera is not None else None,
                        "box_policy": policy,
                        "counts": counts,
                        "exclusions": report["results"]["exclusions_by_camera"][camera]
                        if kind == "CAMERA"
                        else report["results"]["exclusions"],
                        "numerator": metric.get("numerator"),
                        "denominator": metric.get("denominator", metric.get("defined_cameras", 0)),
                        "defined_cameras": metric.get("defined_cameras"),
                        "total_cameras": metric.get("total_cameras"),
                        "undefined_cameras": metric.get("undefined", {}),
                    },
                }
                if defined:
                    result.update(value=metric["value"], unit="unitless")
                else:
                    result["reason"] = metric.get("reason") or "NO_DEFINED_CAMERA_VALUES"
                yield result


def write_evaluation(
    bundle_root, gt_path, output, temp_directory, availability_path=None, token=None
):
    output = plain_path(output, exists=False)
    require(
        output.is_relative_to(ROOT / "reports/generated") and not output.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    with Bundle(bundle_root, temp_directory, token) as bundle:
        prepared = write_admitted_evaluation(bundle, gt_path, output, availability_path, token)
        return {key: prepared[key] for key in ("semantic_sha256", "scalar_count")}


def write_admitted_evaluation(bundle, gt_path, output, availability_path, token, *, expected=None):
    output = plain_path(output, exists=False)
    require(output.is_relative_to(ROOT / "reports/generated"), "FRESH_OUTPUT_REQUIRED")
    if expected is not None:
        require(output.parent.name.startswith(".physicalai-stage-"), "PRIVATE_STAGING_REQUIRED")
    output.mkdir()
    report = evaluate_bundle(bundle, gt_path, availability_path, token, expected=expected)
    report_bytes = canonical(report) + b"\n"
    scalars = list(scalar_results(parse_json(report_bytes)))
    scalar_bytes = b"".join(canonical(s) + b"\n" for s in scalars)

    evidence = {
        "semantic_sha256": report["semantic_sha256"],
        "scalar_count": len(scalars),
        "results_sha256": sha256(report_bytes).hexdigest(),
        "scalar_sha256": sha256(scalar_bytes).hexdigest(),
    }
    marker = canonical({"status": "PENDING_CONTRACT_VALIDATION", **evidence}) + b"\n"
    for name, data in (
        ("results.json", report_bytes),
        ("scalar-results.jsonl", scalar_bytes),
        ("evaluation.pending.json", marker),
    ):
        with (output / name).open("xb") as stream:
            stream.write(data)
    return {
        "status": "EVALUATION_PREPARED",
        "manifest_sha256": bundle.manifest_sha256,
        "pending_sha256": sha256(marker).hexdigest(),
        **evidence,
    }
