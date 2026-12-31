"""Reproduce the pre-registered public hourly allocation study without touching v1 eval."""
import argparse
import json
import time

from packages.dataset_manifest.retail_study import FOLDS, prepare_train, study_root


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare", help="verify or fetch only the pinned 50K train split")
    commands.add_parser("transfer-lock", help="verify LT, freeze d77 and the previous LT week without scoring")
    commands.add_parser("transfer", help="run or retrieve a single later-period check against the preregistered lock")
    forecast = commands.add_parser("forecast", help="fit prefix models and publish verified weekly indexes")
    forecast.add_argument("--fold", type=int, choices=FOLDS, required=True, nargs="+")
    audit = commands.add_parser("check", help="dispatch one train week and independently check every decision")
    audit.add_argument("--fold", type=int, choices=FOLDS, required=True)
    evaluate = commands.add_parser("compare", help="score locked forecasts and pair whole stores across weeks")
    evaluate.add_argument("--group", choices=["development", "retrospective"], required=True)
    publish = commands.add_parser("publish", help="recheck previously measured receipts for the local replay reader")
    publish.add_argument("--group", choices=["development", "retrospective"], required=True)
    args = parser.parse_args()
    if args.command == "prepare":
        print(json.dumps(prepare_train()))
    elif args.command in {"transfer-lock", "transfer"}:
        from packages.retail_dashboard.allocation_transfer import evaluate_transfer, freeze_transfer
        action = freeze_transfer if args.command == "transfer-lock" else evaluate_transfer
        print(json.dumps(action(study_root()), allow_nan=False))
    elif args.command == "check":
        from packages.dataset_validation.allocation_check import crosscheck, run_node
        root = study_root()
        run_node(root, args.fold)
        print(json.dumps(crosscheck(root, args.fold), allow_nan=False))
    elif args.command in {"compare", "publish"}:
        from packages.dataset_validation.allocation_publish import publish
        root = study_root()
        if args.command == "compare":
            from packages.dataset_validation.allocation_evaluation import study_result
            result = study_result(root, args.group)
            print(json.dumps(result["combined"]["bootstrap"], allow_nan=False))
        print(json.dumps(publish(root, args.group), allow_nan=False))
    elif args.command == "forecast":
        from packages.retail_dashboard.allocation_forecast import forecast
        root = study_root()
        for fold in dict.fromkeys(args.fold):
            start = time.perf_counter()
            meta = forecast(root, fold)
            print(json.dumps({**meta, "elapsed": time.perf_counter()-start}, allow_nan=False))


if __name__ == "__main__":
    main()
