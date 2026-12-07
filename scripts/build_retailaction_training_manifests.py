"""Build frozen training and development cohort manifests for RA-03."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from packages.retailaction_research_data.manifests import build, build_control


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--baseline-selection", type=Path)
    parser.add_argument("--add-fitting-control", action="store_true")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.add_fitting_control:
        build_control(args.index, args.out)
    else:
        if args.baseline_selection is None:
            parser.error("--baseline-selection is required when creating frozen scopes")
        build(args.index, args.baseline_selection, args.out)


if __name__ == "__main__":
    main()
