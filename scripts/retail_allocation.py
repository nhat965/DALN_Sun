"""Reproduce the pre-registered public hourly allocation study without touching v1 eval."""
import argparse
import json
import time

from packages.dataset_manifest.retail_study import FOLDS, prepare_train, study_root


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare", help="verify or fetch only the pinned 50K train split")
    forecast = commands.add_parser("forecast", help="fit prefix models and publish verified weekly indexes")
    forecast.add_argument("--fold", type=int, choices=FOLDS, required=True, nargs="+")
    args = parser.parse_args()
    if args.command == "prepare":
        print(json.dumps(prepare_train()))
    elif args.command == "forecast":
        from packages.retail_dashboard.allocation_forecast import forecast
        root = study_root()
        for fold in dict.fromkeys(args.fold):
            start = time.perf_counter()
            meta = forecast(root, fold)
            print(json.dumps({**meta, "elapsed": time.perf_counter()-start}, allow_nan=False))


if __name__ == "__main__":
    main()
