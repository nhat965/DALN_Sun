"""Authorized inputs → eligibility → pure metrics → versioned scalar serialization."""

import json

from .authority import (
    FIXTURE_SCOPE,
    PINS,
    SOURCE,
    Bundle,
    child,
    execution_gate,
    file_hash,
    frozen,
    jsonl,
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


def load_ground_truth(bundle, gt_path, availability_path=None, token=None):
    """Only evaluator can see GT. Actual normalized artifacts have exact existing hashes."""
    db = bundle.db
    db.execute(
        "create table gt(camera integer, frame integer, object_id integer, line integer, xywh text, primary key(camera,frame,object_id), unique(line))"
    )
    availability = {}
    if bundle.actual:
        execution_gate(token)
        require(bundle.manifest["selection"]["kind"] == "FULL", "SMOKE_SCORING_FORBIDDEN")
        protocol = frozen()
        gti = {
            "status": "VERIFIED",
            "size_bytes": 30743117,
            "record_count": 18611,
            "sha256": protocol["source"]["normalized_gt_sha256"],
        }
        avi = {
            "status": "VERIFIED",
            "size_bytes": 3533205,
            "record_count": 3000,
            "sha256": protocol["source"]["availability_sha256"],
        }
        for g in jsonl(gt_path, gti):
            require(
                g["dataset_scope"] == SOURCE["scope"]
                and g["data_mode"] == "GROUND_TRUTH"
                and g["source_annotation"]["sha256"] == protocol["source"]["raw_gt_sha256"],
                "GT_PROVENANCE",
            )
            f = g["frame"]
            c, n = f["camera_id"], f["source_frame_index"]
            require((c, n) in bundle.keys and n >= 2, "GT_FRAME")
            raw = g["raw_box"]["xywh"]
            transform_gt(raw, POLICIES[0])
            db.execute(
                "insert into gt values(?,?,?,?,?)",
                (
                    SOURCE["camera_ids"].index(c),
                    n,
                    g["publisher_object_id"],
                    g["source_annotation"]["source_line"],
                    json.dumps(raw),
                ),
            )
        for a in jsonl(availability_path, avi, 3000):
            c, n = a["frame"]["camera_id"], a["frame"]["source_frame_index"]
            key = (c, n)
            require(
                key in bundle.keys
                and key not in availability
                and a["dataset_scope"] == SOURCE["scope"]
                and a["verified_negative"] is False
                and a["completeness"] == "UNRESOLVED",
                "AVAILABILITY_SCOPE",
            )
            count = db.execute(
                "select count(*) from gt where camera=? and frame=?",
                (SOURCE["camera_ids"].index(c), n),
            ).fetchone()[0]
            require(
                count == a["observed_annotation_count"]
                and (count > 0) == (n >= 2)
                and a["annotation_status"]
                == (
                    "ANNOTATION_PRESENT_COMPLETENESS_UNRESOLVED"
                    if count
                    else "ANNOTATION_ABSENT_COMPLETENESS_UNRESOLVED"
                ),
                "AVAILABILITY_GT_RECONCILIATION",
            )
            availability[key] = n >= 2
        require(
            sum(availability.values()) == 2980 and len(availability) == 3000, "PINNED_ELIGIBILITY"
        )
        gt_hash, av_hash = gti["sha256"], avi["sha256"]
    else:
        require(availability_path is None, "FIXTURE_INPUT_ISOLATION")
        g, gt_hash = read_json(gt_path, 4 * 1024 * 1024, with_digest=True)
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
                key in bundle.keys and key not in availability and type(item["eligible"]) is bool,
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
                        SOURCE["camera_ids"].index(c),
                        n,
                        row["object_id"],
                        row["line"],
                        json.dumps(row["xywh"]),
                    ),
                )
        require(file_hash(gt_path) == gt_hash, "FIXTURE_GT_CHANGED_DURING_READ")
        av_hash = digest([[c, n, availability[c, n]] for c, n in sorted(availability)])
    require(set(availability) == set(bundle.keys), "MISSING_GT_AVAILABILITY")
    db.commit()
    return availability, gt_hash, av_hash


def evaluate_bundle(bundle, gt_path, availability_path=None, token=None):
    availability, gt_hash, av_hash = load_ground_truth(bundle, gt_path, availability_path, token)

    def images():
        for c, n in bundle.keys:
            ci = SOURCE["camera_ids"].index(c)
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
        SOURCE["camera_ids"].index(c) for c in bundle.manifest["selection"]["camera_ids"]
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
        raw_gt_sha256=frozen()["source"]["raw_gt_sha256"] if bundle.actual else gt_hash,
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
        "input_bundle_byte_sha256": file_hash(child(bundle.root, "run-manifest.json")),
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
    for policy, data in report["results"]["policies"].items():
        scopes = [("POOLED", None, data["pooled"]["metrics"], data["pooled"]["counts"])]
        scopes += [("CAMERA", c, r["metrics"], r["counts"]) for c, r in data["per_camera"].items()]
        scopes += [("MACRO", None, data["macro"], data["pooled"]["counts"])]
        for kind, camera, metrics, counts in scopes:
            for name, metric in metrics.items():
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
                        "camera_ordinal": camera,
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
    from .authority import ROOT

    require(
        output.is_relative_to(ROOT / "reports/generated") and not output.exists(),
        "FRESH_OUTPUT_REQUIRED",
    )
    output.mkdir()
    with Bundle(bundle_root, temp_directory, token) as bundle:
        report = evaluate_bundle(bundle, gt_path, availability_path, token)
    (output / "results.json").write_bytes(canonical(report) + b"\n")
    scalars = list(scalar_results(report))
    (output / "scalar-results.jsonl").write_bytes(b"".join(canonical(s) + b"\n" for s in scalars))
    # Node validates all scalar contracts before the final completion marker is renamed.
    (output / "evaluation.pending.json").write_bytes(
        canonical(
            {
                "status": "PENDING_CONTRACT_VALIDATION",
                "semantic_sha256": report["semantic_sha256"],
                "scalar_count": len(scalars),
                "results_sha256": file_hash(output / "results.json"),
                "scalar_sha256": file_hash(output / "scalar-results.jsonl"),
            }
        )
        + b"\n"
    )
    return {"semantic_sha256": report["semantic_sha256"], "scalar_count": len(scalars)}
