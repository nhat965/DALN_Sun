"""Promote an already verified group to the local replay reader.

The replay API checks this small metadata file and the actual SQLite/model
digests. It does not parse outcome summaries or yearly results to open a day.
"""
from packages.dataset_manifest.freshretail import digest, require, write_json
from packages.dataset_manifest.retail_study import PROTOCOL, PROTOCOL_SHA, file_ref, read_fold, read_locked
from .allocation_check import read_trace, selector_sha


def publish(root, group):
    require(group in ("development", "retrospective"), "Only 50K replay groups can be published")
    filename = root / (group+"-results.json")
    result = read_locked(filename)
    folds = PROTOCOL["folds"][group]
    require(result["population"] == group and result["protocolSha256"] == PROTOCOL_SHA and
            result["scope"] == "RETROSPECTIVE_ONLY" and [r["fold"] for r in result["weeks"]] == folds,
            "Unregistered group")
    for k, suffix in [("slices", "-slices.json"), ("storeTable", "-stores.csv")]:
        require(file_ref(root / (group+suffix)) == result[k], "Invalid summary reference")
    receipts = []
    for d, week in zip(folds, result["weeks"], strict=True):
        tag = f"d{d}"
        meta = read_fold(root, d)
        dispatch = read_trace(root, tag, meta)
        receipt = read_locked(root / (tag + "-metrics.json"))
        require(receipt.items() <= week.items() and week["mismatches"] == 0 and
                week["cellsCompared"] == meta["pairs"] * 7 * 13 * len(dispatch["variants"]) and
                week["foldSha256"] == meta["foldSha256"] and week["selectorSha256"] == selector_sha() and
                week["traceSha256"] == dispatch["traceSha256"] and week["modelSha256"] == meta["modelSha256"] and
                file_ref(root / (tag + "-counts.npz")) == receipt["counts"] and
                week["policies"]["SILENT"]["issued"] == 0 and
                all(week["policies"][arm]["overBudget"] == week["policies"][arm]["duplicates"] == 0
                    for arm in dispatch["variants"]), "Invalid fold receipt")
        receipts.append({k: week[k] for k in ("fold", "foldSha256", "traceSha256", "modelSha256", "cellsCompared")})
    header = {"schemaVersion": "retail.allocation.publication.v2", "group": group,
              "selectorSha256": selector_sha(), "protocolSha256": PROTOCOL_SHA,
              "folds": receipts, "review": file_ref(filename)}
    header["publicationSha256"] = digest(header)
    write_json(root / (group + "-published.json"), header)
    return header
