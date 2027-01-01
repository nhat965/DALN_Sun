"""Reproduce the pre-registered public hourly allocation study without touching v1 eval."""
import argparse
import json
import time

from packages.dataset_manifest.retail_study import FOLDS, prepare_train, study_root


def transfer_command(root, *, freeze):
    # The model came from a particular d77 runtime and feature implementation.
    # Recheck that derivation even when a cached LT descriptor is present.
    from packages.dataset_manifest.freshretail import require
    from packages.dataset_manifest.retail_study import read_locked
    from packages.retail_dashboard import allocation_transfer as lt

    registered = read_locked(lt.LOCK)
    model = lt.primary(root)
    require(model["inputSha256"] == "2d5908315d305b297ae601ab5f7eeec0afc5a9a45673de301f74867ec3ff4345"
            and model["primarySha256"] == registered["primarySha256"]
            and lt.implementation() == registered["implementationSha256"]
            and lt.audit.selector_sha() == registered["selectorSha256"],
            "LT requires the recorded d77 Windows runtime, features and selector")
    return lt.freeze_transfer(root) if freeze else lt.evaluate_transfer(root)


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
    summary = commands.add_parser("summary", help="reconcile published counts without re-running forecasts or scores")
    summary.add_argument("--group", choices=["all", "development", "retrospective", "transfer"], default="all")
    load = commands.add_parser("pressure", help="break down published train outcomes by prior-week SKU-day count")
    load.add_argument("--group", choices=["development", "retrospective"], required=True)
    clock = commands.add_parser("timing", help="diagnose earlier signals and false alerts in a published train week")
    clock.add_argument("--fold", type=int, choices=FOLDS, required=True)
    limits = commands.add_parser("capacity", help="bound early coverage in a completed train week after timing")
    limits.add_argument("--fold", type=int, choices=FOLDS, required=True)
    competing = commands.add_parser("contention", help="review P2 early deferrals and competing checks after timing")
    competing.add_argument("--fold", type=int, choices=FOLDS, required=True)
    order = commands.add_parser("order", help="compare the two registered P2 orders against the published train trace")
    order.add_argument("--fold", type=int, choices=FOLDS, required=True)
    prefix = commands.add_parser("prefix", help="perturb future train data in memory and compare all replay pages")
    prefix.add_argument("--fold", type=int, choices=FOLDS, required=True)
    explain = commands.add_parser("explain", help="build a resumable index of train TreeSHAP terms for one week")
    explain.add_argument("--fold", type=int, choices=FOLDS, required=True)
    explain.add_argument("--batch-limit", type=int, help="stop after verifying this many blocks, including resumed ones")
    args = parser.parse_args()
    if args.command == "prepare":
        print(json.dumps(prepare_train()))
    elif args.command in {"transfer-lock", "transfer"}:
        result = transfer_command(study_root(), freeze=args.command == "transfer-lock")
        print(json.dumps(result, allow_nan=False))
    elif args.command == "explain":
        from packages.retail_dashboard.allocation_explanation import explain_fold
        print(json.dumps(explain_fold(study_root(), args.fold, args.batch_limit), allow_nan=False))
    elif args.command == "timing":
        from packages.dataset_validation.allocation_timing import timing
        print(json.dumps(timing(study_root(), args.fold), allow_nan=False))
    elif args.command == "capacity":
        from packages.dataset_validation.allocation_capacity import capacity
        print(json.dumps(capacity(study_root(), args.fold), allow_nan=False))
    elif args.command == "contention":
        from packages.dataset_validation.allocation_contention import contention
        print(json.dumps(contention(study_root(), args.fold), allow_nan=False))
    elif args.command == "order":
        from packages.dataset_validation.allocation_order import review_order
        print(json.dumps(review_order(study_root(), args.fold), allow_nan=False))
    elif args.command == "prefix":
        from packages.dataset_validation.allocation_prefix import check_prefix
        print(json.dumps(check_prefix(study_root(), args.fold), allow_nan=False))
    elif args.command == "pressure":
        from packages.dataset_validation.allocation_pressure import pressure
        print(json.dumps(pressure(study_root(), args.group), allow_nan=False))
    elif args.command == "summary":
        from packages.dataset_validation.allocation_summary import summarize
        print(json.dumps(summarize(study_root(), args.group), allow_nan=False))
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
