"""Pure NumPy detection metrics. Inputs have already passed the artifact authority.

No file/model access. No rounding, epsilon, extra NMS or evaluator truncation.
"""

import hashlib
import json
import math

import numpy as np

IOUS = tuple(p / 100 for p in range(50, 96, 5))
POLICIES = ("B_IMAGE_CLIPPED", "A_RAW_GT_SAME_PREDICTIONS")


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def box(values):
    a = np.asarray(values, dtype=np.float64)
    if a.shape != (4,) or not np.isfinite(a).all() or not (a[2] > a[0] and a[3] > a[1]):
        raise ValueError("INVALID_BOX")
    if not math.isfinite((float(a[2]) - float(a[0])) * (float(a[3]) - float(a[1]))):
        raise ValueError("BOX_AREA_OVERFLOW")
    return a


def transform_gt(xywh, policy):
    if policy not in POLICIES or len(xywh) != 4:
        raise ValueError("BOX_POLICY")
    x, y, w, h = xywh
    if (
        not all(
            isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
            for v in xywh
        )
        or w <= 0
        or h <= 0
    ):
        raise ValueError("INVALID_GT_XYWH")
    raw = box([x, y, x + w, y + h])
    clipped = box(np.clip(raw, [0, 0, 0, 0], [1920, 1080, 1920, 1080]))
    return (clipped if policy == POLICIES[0] else raw).tolist()


def iou(a, b):
    a, b = box(a), box(b)
    sides = np.maximum(0.0, np.minimum(a[2:], b[2:]) - np.maximum(a[:2], b[:2]))
    intersection = float(np.prod(sides))
    return intersection / float(np.prod(a[2:] - a[:2]) + np.prod(b[2:] - b[:2]) - intersection)


def prediction_key(p):
    return (-p["score"], p["camera"], p["frame"], p["id"].encode("utf-8"))


def overlap_matrix(predictions, truth, policy):
    ps = np.asarray([box(p["box"]) for p in sorted(predictions, key=prediction_key)]).reshape(-1, 4)
    gs = np.asarray(
        [
            transform_gt(g["xywh"], policy)
            for g in sorted(truth, key=lambda g: (g["object_id"], g["line"]))
        ]
    ).reshape(-1, 4)
    with np.errstate(over="raise", invalid="raise", divide="raise"):
        try:
            sides = np.maximum(
                0.0,
                np.minimum(ps[:, None, 2:], gs[None, :, 2:])
                - np.maximum(ps[:, None, :2], gs[None, :, :2]),
            )
            inter = np.prod(sides, axis=2)
            union = (
                np.prod(ps[:, 2:] - ps[:, :2], axis=1)[:, None]
                + np.prod(gs[:, 2:] - gs[:, :2], axis=1)[None, :]
                - inter
            )
            return inter / union
        except FloatingPointError as error:
            raise ValueError("IOU_ARITHMETIC_OVERFLOW") from error


def match_image(predictions, truth, threshold, policy, overlaps=None):
    available = sorted(truth, key=lambda g: (g["object_id"], g["line"]))
    overlaps = overlap_matrix(predictions, truth, policy) if overlaps is None else overlaps
    used = np.zeros(len(available), dtype=np.bool_)
    output = []
    for i, p in enumerate(sorted(predictions, key=prediction_key)):
        candidates = np.where(used, -1.0, overlaps[i])
        best = int(np.argmax(candidates)) if len(candidates) else None
        if best is not None and candidates[best] < threshold:
            best = None
        if best is not None:
            used[best] = True
        output.append(
            {
                "id": p["id"],
                "score": p["score"],
                "camera": p["camera"],
                "frame": p["frame"],
                "tp": best is not None,
                "gt": None
                if best is None
                else [available[best]["object_id"], available[best]["line"]],
            }
        )
    return output


def ap101(ranked, gt_count):
    if gt_count == 0:
        return None
    if len(ranked) == 0:
        return 0.0
    flags = ranked if isinstance(ranked, np.ndarray) else [p["tp"] for p in ranked]
    tp = np.cumsum(np.asarray(flags, dtype=np.int64))
    precision = tp / np.arange(1, len(tp) + 1)
    envelope = np.maximum.accumulate(precision[::-1])[::-1]
    recall = tp / gt_count
    indices = np.searchsorted(recall, np.asarray([j / 100 for j in range(101)]), side="left")
    return float(sum(float(envelope[i]) if i < len(envelope) else 0.0 for i in indices) / 101)


def scalar(value, numerator, denominator, reason):
    return {
        "status": "INSUFFICIENT_EVIDENCE" if value is None else "EVALUATED",
        "value": value,
        "numerator": numerator,
        "denominator": denominator,
        "reason": reason if value is None else None,
    }


def summarize(curves, gt_count):
    ranked = curves
    d = len(ranked[0])
    tp = int(np.count_nonzero(ranked[0]))
    ap = [ap101(c, gt_count) for c in ranked]
    return {
        "counts": {"TP": tp, "FP": d - tp, "FN": gt_count - tp, "GT": gt_count, "predictions": d},
        "metrics": {
            "precision": scalar(tp / d if d else None, tp, d, "NO_PREDICTIONS"),
            "recall": scalar(tp / gt_count if gt_count else None, tp, gt_count, "NO_ELIGIBLE_GT"),
            "f1": scalar(
                2 * tp / (d + gt_count) if d + gt_count else None,
                2 * tp,
                d + gt_count,
                "NO_GT_OR_PREDICTIONS",
            ),
            "ap50": scalar(ap[0], None, gt_count, "NO_ELIGIBLE_GT"),
            "ap50_95": scalar(sum(ap) / 10 if gt_count else None, None, gt_count, "NO_ELIGIBLE_GT"),
        },
        "ap_by_iou": dict(zip((str(p) for p in range(50, 96, 5)), ap, strict=True)),
    }


def evaluate_images(images, cameras):
    """Stream images in canonical camera/frame order; retain compact match vectors only.

    Diagnostics are annotation counts after primary matching, never subset AP.
    Calling code binds image eligibility, immutable raw GT and complete predictions.
    """
    # At the hard producer bound 900k, these arrays occupy 22.5 MB; no cross-image IoU matrix.
    flags = np.empty((900000, 20), dtype=np.bool_)
    camera_column = np.empty(900000, dtype=np.uint8)
    rank_column = np.empty(900000, dtype=np.int32)
    fallback_keys = []
    matches = {p: hashlib.sha256() for p in POLICIES}
    used_rows = 0
    totals = dict.fromkeys(cameras, 0)
    eligible_images = dict.fromkeys(cameras, 0)
    excluded_by_camera = {c: {"images": 0, "predictions": 0, "gt": 0} for c in cameras}
    exclusions = {"images": 0, "predictions": 0, "gt": 0}
    transforms = hashlib.sha256()
    logical = hashlib.sha256()
    diagnostics = {
        "small": 0,
        "medium": 0,
        "large": 0,
        "partial": 0,
        "density_1_4": 0,
        "density_5_9": 0,
        "density_10_plus": 0,
        "unmatched_predictions_have_no_gt_stratum": True,
        "formal_subset_metrics": False,
        "gt_by_area": dict.fromkeys(("small", "medium", "large"), 0),
        "tp_by_gt_area": dict.fromkeys(("small", "medium", "large"), 0),
        "gt_by_density": dict.fromkeys(("1-4", "5-9", "10+"), 0),
        "tp_by_gt_density": dict.fromkeys(("1-4", "5-9", "10+"), 0),
        "tp_partial_gt": 0,
        "unmatched_predictions_by_area": dict.fromkeys(("small", "medium", "large"), 0),
        "unmatched_predictions_touching_boundary": 0,
    }
    image_count = 0
    previous = None
    for image in images:
        key = (image["camera"], image["frame"])
        if key[0] not in cameras or (previous is not None and key <= previous):
            raise ValueError("IMAGE_ORDER_OR_DUPLICATE")
        previous = key
        logical_image = {
            **image,
            "gt": sorted(image["gt"], key=lambda g: (g["object_id"], g["line"])),
            "predictions": sorted(image["predictions"], key=prediction_key),
        }
        logical.update(canonical(logical_image) + b"\n")
        image_count += 1
        gt, predictions = image["gt"], image["predictions"]
        if not image["eligible"]:
            exclusions["images"] += 1
            exclusions["predictions"] += len(predictions)
            exclusions["gt"] += len(gt)
            excluded_by_camera[key[0]]["images"] += 1
            excluded_by_camera[key[0]]["predictions"] += len(predictions)
            excluded_by_camera[key[0]]["gt"] += len(gt)
            continue
        totals[key[0]] += len(gt)
        eligible_images[key[0]] += 1
        n = len(gt)
        gt_strata = {}
        density = "1-4" if n < 5 else "5-9" if n < 10 else "10+"
        diagnostics["gt_by_density"][density] += n
        if n:
            diagnostics[
                "density_1_4" if n < 5 else "density_5_9" if n < 10 else "density_10_plus"
            ] += 1
        for g in sorted(gt, key=lambda g: (g["object_id"], g["line"])):
            clipped = transform_gt(g["xywh"], POLICIES[0])
            raw = transform_gt(g["xywh"], POLICIES[1])
            a = (clipped[2] - clipped[0]) * (clipped[3] - clipped[1])
            diagnostics["small" if a < 1024 else "medium" if a < 9216 else "large"] += 1
            area_bin = "small" if a < 1024 else "medium" if a < 9216 else "large"
            gt_strata[(g["object_id"], g["line"])] = (area_bin, raw != clipped)
            diagnostics["gt_by_area"][area_bin] += 1
            diagnostics["partial"] += raw != clipped
            transforms.update(
                canonical(
                    {
                        "camera": key[0],
                        "frame": key[1],
                        "raw_xywh": g["xywh"],
                        "object_id": g["object_id"],
                        "line": g["line"],
                        "raw_xyxy": raw,
                        "primary_xyxy": clipped,
                        "transform_id": "raw-xywh-to-xyxy-clip-image-continuous-1.0.0",
                        "primary_area": a,
                        "raw_area": (raw[2] - raw[0]) * (raw[3] - raw[1]),
                        "partially_outside": raw != clipped,
                    }
                )
                + b"\n"
            )
        ps = sorted(predictions, key=prediction_key)
        count = len(ps)
        if used_rows + count > 900000:
            raise ValueError("PREDICTION_MEMORY_BOUND")
        for i, p in enumerate(ps):
            camera_column[used_rows + i] = key[0]
            if "rank" in p:
                rank_column[used_rows + i] = p["rank"]
            else:
                if used_rows + i >= 10000:
                    raise ValueError("RANK_REQUIRED_FOR_LARGE_INPUT")
                fallback_keys.append((used_rows + i, prediction_key(p)))
        for k, policy in enumerate(POLICIES):
            overlaps = overlap_matrix(ps, gt, policy)
            for j, threshold in enumerate(IOUS):
                records = match_image(ps, gt, threshold, policy, overlaps)
                if k == 0 and j == 0:
                    for p, r in zip(ps, records, strict=True):
                        if r["tp"]:
                            area_bin, partial = gt_strata[tuple(r["gt"])]
                            diagnostics["tp_by_gt_area"][area_bin] += 1
                            diagnostics["tp_by_gt_density"][density] += 1
                            diagnostics["tp_partial_gt"] += partial
                        else:
                            b = p["box"]
                            area = (b[2] - b[0]) * (b[3] - b[1])
                            area_bin = (
                                "small" if area < 1024 else "medium" if area < 9216 else "large"
                            )
                            diagnostics["unmatched_predictions_by_area"][area_bin] += 1
                            diagnostics["unmatched_predictions_touching_boundary"] += (
                                b[0] == 0 or b[1] == 0 or b[2] == 1920 or b[3] == 1080
                            )
                matches[policy].update(
                    canonical(
                        {
                            "camera": key[0],
                            "frame": key[1],
                            "iou_percent": 50 + j * 5,
                            "matches": records,
                        }
                    )
                    + b"\n"
                )
                flags[used_rows : used_rows + count, k * 10 + j] = [r["tp"] for r in records]
        used_rows += count
    if fallback_keys:
        if len(fallback_keys) != used_rows:
            raise ValueError("MIXED_RANK_AUTHORITY")
        for rank, (row, _) in enumerate(sorted(fallback_keys, key=lambda x: x[1])):
            rank_column[row] = rank
    order = np.argsort(rank_column[:used_rows], kind="stable")
    flags = flags[:used_rows][order]
    camera_column = camera_column[:used_rows][order]
    results = {}
    for k, policy in enumerate(POLICIES):
        per_camera = {
            c: summarize(flags[camera_column == c, k * 10 : (k + 1) * 10].T, totals[c])
            for c in cameras
        }
        pooled = summarize(flags[:, k * 10 : (k + 1) * 10].T, sum(totals.values()))
        macro = {}
        for name in pooled["metrics"]:
            defined = [
                r["metrics"][name]["value"]
                for r in per_camera.values()
                if r["metrics"][name]["value"] is not None
            ]
            macro[name] = {
                "value": sum(defined) / len(defined) if defined else None,
                "status": "EVALUATED" if defined else "INSUFFICIENT_EVIDENCE",
                "defined_cameras": len(defined),
                "total_cameras": len(cameras),
                "undefined": {
                    c: r["metrics"][name]["reason"]
                    for c, r in per_camera.items()
                    if r["metrics"][name]["value"] is None
                },
            }
        results[policy] = {
            "per_camera": per_camera,
            "pooled": pooled,
            "macro": macro,
            "matching_sha256": matches[policy].hexdigest(),
        }
    return {
        "policies": results,
        "exclusions": exclusions,
        "image_count": image_count,
        "eligible_images_by_camera": eligible_images,
        "exclusions_by_camera": excluded_by_camera,
        "input_validation": {
            "invalid_observations": 0,
            "invalid_policy": "FAIL_RUN_NO_ACCEPTED_METRICS",
        },
        "diagnostics": diagnostics,
        "gt_transform_sha256": transforms.hexdigest(),
        "logical_input_sha256": logical.hexdigest(),
    }
