"""Offline public-data worker. It never reads the product data or handoff roots."""
import argparse
import json

from packages.dataset_manifest.freshretail import prepare, public_root, reserve


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "profile"])
    args = parser.parse_args()
    root = public_root()
    reserve(root, 100_000)
    if args.command == "prepare":
        result = prepare(root)
    elif args.command == "profile":
        from packages.dataset_validation.retail_profile import profile
        report = profile(root)
        result = {k: report[k] for k in ["index", "series", "days", "stores", "products", "seconds"]}
        result.update({k: report["splits"]["all"][k] for k in ["stockoutRate", "episodes", "businessHours"]})
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
