"""Reproduce the two independent public aggregate reports without changing defaults."""
import argparse
import json
import sys

from packages.dataset_manifest.freshretail import REPO, require
from packages.dataset_manifest.retail_daily import profile
from packages.dataset_validation.morning_study import study


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=["daily", "hourly", "verify"])
    opt = cli.parse_args()
    for name, run in (("daily", profile), ("hourly", study)):
        if opt.action not in ("verify", name):
            continue
        value = run()
        if opt.action == "verify":
            expected = json.loads((REPO / "reports/tasks/retail_morning_v3" / (name+".json")).read_bytes())
            require(value == expected, f"Changed aggregate report: {name}")
            print(name + " replay matches", file=sys.stderr)
        else:
            print(json.dumps(value, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
