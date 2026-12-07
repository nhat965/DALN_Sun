"""Write substantive Vietnamese RA-05 reports from verified experiment evidence."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from summarize_ra05_learned import read, require, sha

AGG = "VALIDATION_RESULTS/AGGREGATE.json"
AGG_LINK = f"[Số liệu đầy đủ]({AGG})"
HEADER = "Tài liệu `synthetic`. Dữ liệu và kết quả thực nghiệm RetailAction `real`."


def fmt(value, precision=5):
    return "—" if value is None else f"{value:.{precision}f}".replace(".", ",")


def table(headers, rows):
    return "\n".join(
        ["| " + " | ".join(headers) + " |", "|" + "|".join("---:" for _ in headers) + "|"]
        + ["| " + " | ".join(str(cell) for cell in row) + " |" for row in rows]
    )


def hist(name, item):
    p = item["presense"]
    return {
        "name": name,
        "sensitivity": p["recall"],
        "specificity": item["specificity"],
        "balanced_accuracy": item["balanced_presence"],
        "macro_f1": item["clip_macro_f1"],
        "temporal_f1": item["temporal_f1"],
        "count_mae": item["count_mae"],
        "proposal_count": item["proposals"],
        "count_bias": item["count_bias"],
        "fp": p["fp"],
        "fn": p["fn"],
        "presence_f1": p["f1"],
        **{
            f"{label}_{key}": classes[key]
            for label, classes in item["clip_per_class"].items()
            for key in ("precision", "recall", "f1", "support")
        },
    }


def avg(family, data):
    return {
        "name": f"{family} mean 3 seed",
        **{key: value["mean"] for key, value in data["summary"]["validation"]["selected"].items()},
    }


def metrics_table(rows, fields):
    return table(
        ["Mô hình", *[label for label, _ in fields]],
        [
            [
                row["name"],
                *(
                    fmt(row[key], 2 if key in ("fp", "fn", "proposal_count") else 5)
                    for _, key in fields
                ),
            ]
            for row in rows
        ],
    )


def list_runs(aggregate):
    return [
        (family, seed, run)
        for family, result in aggregate["families"].items()
        for seed, run in result["by_seed"].items()
    ]


def run_rows(runs):
    return [
        {"name": f"{family}/{seed}", **run["operating_points"]["validation"]["selected"]["metrics"]}
        for family, seed, run in runs
    ]


def background(models, runs):
    whole = [
        {"name": f"{family}/{seed}/{variant}", **row["metrics"]}
        for family, seed, run in runs
        for variant, row in run["operating_points"]["validation"].items()
    ]
    fields = [
        ("Sensitivity", "sensitivity"),
        ("Specificity", "specificity"),
        ("Balanced", "balanced_accuracy"),
        ("FP âm", "fp"),
        ("FN dương", "fn"),
        ("F1 presence", "presence_f1"),
    ]
    return f"""# Phân biệt tương tác và background

{HEADER} Validation gồm 1.277 clip, 126 âm và 1.151 dương. Các baseline giữ operating point lịch sử. Với candidate, score bảng đầu dùng điểm chọn trên development tách từ train.

{metrics_table(models, fields)}

Bảng chi tiết giữ cả gate-off và gate-on trên cùng event cut. Số FP bị loại và FN phát sinh do gate được kiểm bằng đối chiếu trực tiếp cùng proposals. Raw head PR chấm score trên toàn cohort. Retained-proposal PR chỉ chấm score còn giữ sau export. Confidence chưa calibration.

{metrics_table(whole, fields)}

{AGG_LINK}
"""


def rare(report, runs, models, agg):
    base = read(report / "TRAINING_DATA_MANIFESTS/MANIFEST.json")["scope_support"]
    counts = table(
        ["Scope", "Clip", "Âm", "Nhiều event", "Take/Put/Touch event"],
        [
            [
                name,
                x["clips"],
                x["no_action_clips"],
                x["multi_event_clips"],
                "/".join(str(x["events_by_class"][key]) for key in ("take", "put", "touch")),
            ]
            for name, x in base.items()
        ],
    )
    fit_rows = []
    for family, seed, run in runs:
        behavior = run["result"]["training_behavior"]["classes"]
        fit_rows.append(
            [
                family,
                seed,
                *[
                    f"{behavior[label]['correct_assigned']}/{behavior[label]['events']}"
                    for label in ("take", "put", "touch")
                ],
            ]
        )
    sanity_rows = [
        [
            name,
            fmt(run["first16_mean_loss"]),
            fmt(run["last16_mean_loss"]),
            run["initial_training_behavior"]["correct_assigned_total"],
            run["training_behavior"]["correct_assigned_total"],
            "PASS" if run["learning_gate_pass"] else "FAIL",
        ]
        for name, run in agg["sanity"].items()
    ]
    rare_scores = [
        ("Put P", "put_precision"),
        ("Put R", "put_recall"),
        ("Put F1", "put_f1"),
        ("Touch P", "touch_precision"),
        ("Touch R", "touch_recall"),
        ("Touch F1", "touch_f1"),
    ]
    return f"""# Khả năng học lớp hiếm

{HEADER}

{counts}

Các scope S1 và S2 giữ cùng 332 Put và 50 Touch event. S2 chỉ thêm các clip nền có nhãn rỗng, không mining hoặc sinh nhãn. Số support validation là 23 clip Put và 3 clip Touch (26 và 5 event). Ít support giới hạn khả năng kết luận ổn định.

## Sanity chỉ trên fitting

{table(["Run", "Loss đầu", "Loss cuối", "GT assigned đúng đầu", "GT assigned đúng cuối", "Gate"], sanity_rows)}

Assignment được cấp GT theo supervised matching. Sanity và fitting diagnostics kiểm tra khả năng fit signal, không phải phép đo end-to-end. Logits từ fitting ghi phân bố score clip dương/âm riêng và gradient diagnostics thực của runner. Không dùng các số này để tuyên bố generalization.

{table(["Family", "Seed", "Take đúng/GT", "Put đúng/GT", "Touch đúng/GT"], fit_rows)}

## Validation end-to-end

{metrics_table(models + run_rows(runs), rare_scores)}

{AGG_LINK} · [Inventory fitting](TRAINING_DATA_MANIFESTS/RARE_FITTING_DIAGNOSTICS.json)
"""


def temporal(runs, models):
    groups = (
        "u_span_below_0.125",
        "u_span_0.125_to_below_0.375",
        "u_span_0.375_or_more",
        "multi_annotation_clip",
    )
    rows = []
    for family, seed, run in runs:
        n = run["validation_diagnostics"]["normalized"]
        slices = n["temporal_annotation_groups"]
        rows.append(
            [
                family,
                seed,
                fmt(n["temporal"]["micro"]["f1"]),
                *[
                    f"{slices[key]['matched_annotations']}/{slices[key]['annotations']}"
                    for key in groups
                ],
            ]
        )
    return f"""# Định vị khoảng tương tác

{HEADER} Ghép một-một cùng lớp tại tIoU ≥0,50 trên `u` chuẩn hóa. Event rất ngắn có support 70. Giao thức giữ quy ước RA-02 và không quy đổi sang giây hoặc AP/mAP chính thức.

{metrics_table(models, [("Temporal F1", "temporal_f1")])}

{table(["Family", "Seed", "Temporal F1", "Rất ngắn", "Trung bình", "Dài", "Nhiều event"], rows)}

Số match theo độ dài phải đọc cùng TP/FP/FN và support của từng ô. Không suy ra cải thiện short-event nếu chỉ có vài event chung hoặc không lặp lại qua seed. {AGG_LINK}
"""


def contact(runs):
    rows = []
    for family, seed, run in runs:
        for origin, comparison in run["validation_diagnostics"]["common_contact"].items():
            group = comparison.get("groups", {}).get("all")
            if not group:
                continue
            for rank, values in group["views"].items():
                rows.append(
                    [
                        family,
                        seed,
                        origin,
                        rank,
                        values["common_point_pairs"],
                        fmt(values["coverage_all_annotations"]),
                        fmt(values["baseline"]["mean"]),
                        fmt(values["candidate"]["mean"]),
                    ]
                )
    return f"""# Chất lượng điểm chạm và coverage

{HEADER} So sánh trên cùng annotation ID mà hai checkpoint cùng ghép được, cùng rank có điểm. Mẫu số coverage là 1.246 GT event. Đơn vị Euclidean ảnh chuẩn hóa.

{table(["Family", "Seed", "Đối chứng", "Rank", "Điểm chung", "Coverage", "Mean trước", "Mean mới"], rows)}

Median, p90, p95, coverage từng lớp/độ dài và giá trị thiếu có trong JSON. Sai số thấp trên quần thể giao có điều kiện không xác lập độ chính xác vật lý hoặc cải thiện trên event không ghép. {AGG_LINK}
"""


def analytics(models, runs):
    fields = [
        ("Proposal", "proposal_count"),
        ("FP clip âm", "fp"),
        ("FN clip dương", "fn"),
        ("Count bias", "count_bias"),
        ("Count MAE", "count_mae"),
        ("Temporal F1", "temporal_f1"),
    ]
    return f"""# Độ tin cậy số đếm tương tác

{HEADER} Tính distinct event ID trên cùng 1.277 clip, riêng annotation 1.246 GT event và kênh proposal của mỗi model. Count bias là mean prediction − annotation theo clip. Count MAE là mean trị tuyệt đối theo clip. Proposal count gần tổng annotation có thể đi cùng vị trí, lớp hoặc số lượng từng clip sai.

{metrics_table(models + run_rows(runs), fields)}

Cần đọc số đếm cạnh matching, false positives, confidence chưa calibration và phân bố qua seed. Số clip trong study không suy ra giao dịch, doanh thu, SKU, lưu lượng khách hoặc KPI cả cửa hàng. Chỉ coi dự đoán là evidence cần review. {AGG_LINK}
"""


def selection(aggregate):
    selected = aggregate["selection"]
    rows = []
    for family, data in aggregate["families"].items():
        decision = data["selection"]
        point = decision["selected"]
        rows.append(
            [
                family,
                fmt(point["presence_threshold"], 2),
                fmt(point["event_threshold"], 2),
                fmt(point["mean_objective"]),
                fmt(point["mean_put_precision"]),
                "Có" if decision["feasible"] else "Không",
            ]
        )
    candidate = selected["family"] or "Không có family đủ điều kiện"
    return f"""# Quyết định chọn mô hình

{HEADER} **{candidate}** là kết quả từ rule đăng ký. Export seed {selected["export_seed"]} đã cố định trước; mặc định vẫn RA-02. Chỉ family đủ ba seed có thể tham gia. [MODEL_SELECTION.json](MODEL_SELECTION.json)

{table(["Family", "Gate", "Event cut", "Objective train-dev", "Put precision", "Đủ sensitivity floor"], rows)}

Objective dùng balanced presence, Put F1, macro-F1, temporal F1 và 1/(1+count MAE), rồi Put precision và tham số. Grid chọn ngưỡng trên train-development, không dùng 1.277 validation hoặc test. Kết quả này chỉ cấp trạng thái research opt-in khi đủ điều kiện, không thăng mặc định. {AGG_LINK}
"""


def learned(report, aggregate, runs):
    c = read(report / "video-rgb8-112-v1/manifest.json")
    rows = [
        [
            family,
            seed,
            r["result"]["fit_clips"],
            r["result"]["fit_negative_clips"],
            r["result"]["parameters_trainable"],
            fmt(r["result"]["wall_s"], 2),
            r["result"]["peak_parent_ram_bytes"],
            r["result"]["peak_vram_allocated_bytes"]
            if r["result"]["device"] == "cuda"
            else "Không áp dụng",
            r["result"]["peak_vram_reserved_bytes"]
            if r["result"]["device"] == "cuda"
            else "Không áp dụng",
        ]
        for family, seed, r in runs
    ]
    return f"""# Biểu diễn video học được

{HEADER} [Lựa chọn kiến trúc và license](LEARNED_REPRESENTATION_SELECTION.md) · [Registry](EXPERIMENT_REGISTRY.json)

L1 dùng CNN từng frame và TCN; L2 là CNN 3D nhỏ nếu đã qua gate. Cả hai học từ RGB, giữ feature map theo view cho contact và giữ mapping frame. Input đăng ký là 2 view × 8 frame × 112×112 RGB. Scratch initialization; không dùng checkpoint pretrained với các nhánh mới.

{table(["Family", "Seed", "Fitting", "Âm", "Tham số", "Wall s", "Peak RAM B", "VRAM allocated B", "VRAM reserved B"], rows)}

Cache hash `{sha(report / "video-rgb8-112-v1/manifest.json")}`; walltime được ghi riêng trong receipt `{c.get("wall_s")}`. Worker smoke và sanity nằm riêng; preliminary hoặc lỗi không điền thành điểm validation. {AGG_LINK}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--aggregate", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    require(not args.out.exists(), "Use a fresh report staging directory")
    agg = read(args.aggregate)
    require(
        agg["test_used"] is False
        and agg["registry_sha256"] == sha(args.report / "EXPERIMENT_REGISTRY.json"),
        "Reporting input does not match frozen registry",
    )
    runs = list_runs(agg)
    require(bool(runs), "No independently validated completed candidate")
    models = [hist(name, row) for name, row in agg["historical_baselines"]["models"].items()]
    models += [avg(name, row) for name, row in agg["families"].items()]
    documents = {
        "LEARNED_REPRESENTATION_REPORT.md": learned(args.report, agg, runs),
        "RARE_CLASS_LEARNABILITY.md": rare(args.report, runs, models, agg),
        "BACKGROUND_DISCRIMINATION.md": background(models, runs),
        "TEMPORAL_LOCALIZATION_REPORT.md": temporal(runs, models),
        "CONTACT_POINT_REPORT.md": contact(runs),
        "ANALYTICS_QUALITY_REPORT.md": analytics(models, runs),
        "MODEL_SELECTION_RECORD.md": selection(agg),
    }
    args.out.mkdir(parents=True, exist_ok=False)
    for name, contents in documents.items():
        (args.out / name).write_text(contents.rstrip() + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
