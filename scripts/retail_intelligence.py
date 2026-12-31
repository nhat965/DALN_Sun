"""Offline public-data worker. It never reads the product data or handoff roots."""
import argparse
import json

from packages.dataset_manifest.freshretail import prepare, public_root, reserve


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "profile", "train", "evaluate", "scan",
                                            "crosscheck", "explain", "pace", "reproduce"])
    args = parser.parse_args()
    root = public_root()
    reserve(root, 100_000)
    if args.command == "reproduce":
        from packages.dataset_validation.retail_reproduction import compare
        result = compare(root)
    elif args.command == "pace":
        from packages.dataset_validation.retail_pacing import experiment
        result = experiment(root)
    elif args.command == "explain":
        from packages.retail_dashboard.retail_explanation import explain
        result = explain(root)
    elif args.command == "crosscheck":
        from packages.dataset_validation.retail_crosscheck import crosscheck
        result = crosscheck(root)
    elif args.command == "scan":
        from packages.dataset_validation.retail_benchmark import measure_scans
        result = measure_scans(root)
    elif args.command == "prepare":
        result = prepare(root)
    elif args.command == "profile":
        from packages.dataset_validation.retail_profile import profile
        report = profile(root)
        result = {k: report[k] for k in ["index", "series", "days", "stores", "products", "seconds"]}
        result.update({k: report["splits"]["all"][k] for k in ["stockoutRate", "episodes", "businessHours"]})
    elif args.command == "train":
        from packages.retail_dashboard.retail_training import train
        report = train(root)
        result = {k: report[k] for k in ["seconds", "peakResidentBytes", "artifactSha256"]}
        result["models"] = {h: value["name"] for h, value in report["selection"].items()}
    elif args.command == "evaluate":
        from packages.retail_dashboard.retail_evaluation import evaluate
        report = evaluate(root)
        result = {k: report[k] for k in ["seconds", "peakResidentBytes", "index", "modelVersion"]}
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
