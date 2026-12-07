"""Score explicitly pinned RetailAction validation bundles with RA-03 diagnostics."""

import argparse
import json
from pathlib import Path

from packages.retailaction_events import load_bundle
from packages.retailaction_events.contract import check_sha

from . import evaluate_research


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", type=Path, required=True)
    parser.add_argument("--annotation", nargs=2, metavar=("NAME", "SHA256"), required=True)
    parser.add_argument(
        "--prediction", nargs=2, metavar=("NAME", "SHA256"), action="append", required=True
    )
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    engine = args.engine.resolve(strict=True)
    if args.out.exists() or args.out.resolve().is_relative_to(engine):
        parser.error("Use a new output path outside the input bundle tree")
    names = [name for name, _ in args.prediction]
    if len(set(names)) != len(names):
        parser.error("Prediction names must be unique")
    for _, digest in [args.annotation, *args.prediction]:
        check_sha(digest)
    truth = load_bundle(
        engine,
        args.annotation[0],
        source_type="ANNOTATION",
        expected_manifest_sha256=args.annotation[1],
    )
    if truth is None:
        parser.error("Annotation bundle is unavailable")
    results = {}
    for name, digest in args.prediction:
        predictions = load_bundle(
            engine, name, source_type="PREDICTION", expected_manifest_sha256=digest
        )
        if predictions is None:
            parser.error(f"Prediction bundle is unavailable: {name}")
        results[name] = evaluate_research(predictions, truth)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(
            {"asset_class": "real", "mode": "RESEARCH", "models": results},
            stream,
            ensure_ascii=False,
            indent=2,
            allow_nan=False,
        )
        stream.write("\n")
    print(f"RA-03 supplemental validation diagnostics: {len(results)} model(s)")


if __name__ == "__main__":
    main()
