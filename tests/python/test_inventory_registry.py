"""Validate source, attribution and byte accounting without accessing external payloads."""
import csv
import json
import unittest

from packages.dataset_manifest.freshretail import REPO, sha

REPORTS = REPO / "reports/tasks/inventory_digital_twin_v1"


def read(name):
    return json.loads((REPORTS / (name + ".json")).read_bytes())


class InventoryRegistry(unittest.TestCase):
    def test_storage_snapshot_reconciles_qualified_payloads_with_observed_roots(self):
        from packages.dataset_manifest.inventory_storage import by_role

        inventory = read("storage_usage")
        self.assertEqual(sha(REPO/"packages/dataset_manifest/inventory_storage.py"), inventory["implementation"])
        self.assertEqual(sha(REPO/"configs/storage/project-datasets.json"), inventory["budget"])
        data = inventory["measured"]
        roles = by_role(data["roots"])
        self.assertEqual(roles, data["logicalByRole"])
        self.assertEqual(sum(roles.values()), data["logical"])
        self.assertEqual(data["charged"], data["roots"]["daily"]["logical"]+data["roots"]["current"]["logical"])
        self.assertGreaterEqual(data["prior"], data["logical"]-data["charged"])
        self.assertEqual(data["remaining"]+data["prior"]+data["charged"], data["projectCap"])
        self.assertEqual(data["remaining"], inventory["guard"]["remaining"])
        registry = read("dataset_inventory")
        qualification = read("intraday_results")["qualification"]
        nhi = next(s["storage"] for s in registry["sources"] if s["datasetId"] == "tw-nhi")
        extra = registry["sourceValidation"]["retainedBytes"]
        inputs = inventory["inputs"]
        partitions = [p["storage"] for p in registry["temporalExtensions"]]
        self.assertEqual(sum(p["rawTransferBytes"] for p in partitions), inputs["extensionTransferBytes"])
        self.assertEqual(sum(p["retainedBytes"] for p in partitions), inputs["extensionProjectionBytes"])
        self.assertEqual(registry["totals"]["pinnedAcquiredBytes"]+extra+
                         qualification["rawTransferBytes"]-nhi["pinnedBytes"]+inputs["extensionTransferBytes"],
                         inputs["qualifiedPayloadBytes"])
        self.assertEqual(registry["totals"]["retainedAcquiredBytes"]+extra+
                         qualification["retainedProjectionBytes"]-nhi["retainedBytes"]+inputs["extensionProjectionBytes"],
                         inputs["retainedInputBytes"])
        self.assertEqual(data["roots"]["daily"]["logical"], inputs["retainedInputBytes"])
        screening = read("dataset_discovery")["payloadScreening"]
        self.assertEqual(sum(v["size"] for v in screening["files"]), inputs["screenedOnlyBytes"])
        self.assertEqual(screening["retainedInputBytes"], 0)
        self.assertEqual(inputs["observedPayloadBytes"], inputs["qualifiedPayloadBytes"]+inputs["screenedOnlyBytes"])

    def test_qualified_later_sessions_keep_the_publisher_and_add_only_distinct_revisions(self):
        registry = read("dataset_inventory")
        later, = registry["temporalExtensions"]
        base, = [s for s in registry["sources"] if s["registryId"] == later["extends"]]
        self.assertEqual(later["datasetId"], base["datasetId"])
        self.assertEqual(later["publisher"], base["publisher"])
        self.assertNotEqual(later["revision"], base["revision"])
        self.assertGreater(later["timeRange"][0], base["timeRange"][1])
        index = self.register("DATASET_INVENTORY")[later["registryId"]]
        rights = self.register("LICENSE_REGISTER")[later["registryId"]]
        path = REPO/later["manifest"]
        self.assertEqual(index["local_record_sha256"], sha(path))
        self.assertEqual(sha(path), later["manifestSha256"])
        doc = json.loads(path.read_bytes())
        self.assertEqual(index["local_record"], later["manifest"])
        self.assertEqual(rights["local_record"], later["manifest"])
        self.assertEqual(rights["license"], doc["license"])
        self.assertEqual(later["citation"], doc["attribution"])
        results = read("intraday_transfer")
        self.assertEqual(later["revision"], doc["revision"])
        self.assertEqual(later["storeCount"], results["uniqueFacilities"])
        self.assertEqual(later["observations"], results["totals"]["data"]["observations"])
        files = [item for d in doc["days"].values() for item in d["files"]]
        self.assertEqual(later["recordCount"], sum(f["rows"] for f in files))
        self.assertEqual(later["storage"]["pinnedBytes"], sum(f["bytes"] for f in files))
        self.assertEqual(later["storage"]["retainedBytes"], sum(f["projection"]["bytes"] for f in files))
        self.assertEqual(later["storage"]["rawTransferBytes"], results["qualification"]["rawTransferBytes"])
        for idx in later["partitionIndexes"]:
            b = results["days"][idx["date"]]["build"]
            for k in ("source", "indexBytes", "scores", "scoreBytes"):
                self.assertEqual(b[k], idx[k])

    def register(self, name):
        with (REPO / "research_library" / (name + ".csv")).open(encoding="utf-8-sig", newline="") as source:
            rows = list(csv.DictReader(source))
        self.assertTrue(all(None not in row and None not in row.values() for row in rows))
        by_id = {row["dataset_id"]: row for row in rows}
        self.assertEqual(len(rows), len(by_id))
        return by_id

    def test_pinned_files_match_attribution_indexes_and_stored_byte_totals(self):
        registry = read("dataset_inventory")
        public = self.register("DATASET_INVENTORY")
        rights = self.register("LICENSE_REGISTER")
        indexes = {**read("study_inputs")["indexes"], **read("performance_metrics")["http"]["parallel"]["indexes"]}
        included = {}
        retained = acquired = training = unused = 0
        for src in registry["sources"]:
            dataset, record = src["datasetId"], src["registryId"]
            self.assertNotIn(dataset, included)
            included[dataset] = src["gate"]
            path = REPO / src["manifest"]
            self.assertEqual(src["manifestSha256"], sha(path))
            self.assertEqual(public[record]["local_record_sha256"], sha(path))
            self.assertEqual(public[record]["local_record"], src["manifest"])
            self.assertEqual(rights[record]["local_record"], src["manifest"])
            manifest = json.loads(path.read_bytes())
            self.assertEqual(str(manifest["revision"]), src["revision"])
            self.assertEqual(src["license"], manifest["license"])
            if dataset == "tw-nhi":
                self.assertEqual(rights[record]["license"], "Open Government Data License 1.0")
                self.assertEqual(src["license"], rights[record]["license"])
                self.assertEqual(src["citation"], manifest["attribution"])
                self.assertEqual(src["licenseUrl"], "https://data.gov.tw/license")
                self.assertEqual(manifest["protocol"], sha(REPO/"configs/research/inventory-nhi-study-v1.json"))
            else:
                self.assertEqual(rights[record]["license"].replace(" ", "-"), src["license"])
            pinned = {f["sha256"]: f for f in manifest.get("files", []) or [manifest["file"]]}
            self.assertTrue(src["files"] and src["metadata"])
            self.assertEqual(src["storage"]["pinnedBytes"], sum(f["bytes"] for f in src["files"]))
            self.assertEqual(src["storage"]["retainedBytes"], sum(f["retainedBytes"] for f in src["files"]))
            for f in src["files"]:
                part = pinned[f["sha256"]]
                self.assertTrue(f["url"].startswith("https://"))
                if f.get("split") == "eval":
                    self.assertNotIn("columns", f)  # Only metadata from the previous study was retained.
                else:
                    self.assertTrue(f["columns"])
                self.assertEqual(part["bytes"], f["bytes"])
                self.assertEqual(f["retainedBytes"], part.get("projection", part)["bytes"])
                if dataset == "tw-nhi":
                    self.assertEqual(f["url"], part["url"])
                    self.assertEqual(f["projectionSha256"], part["projection"]["sha256"])
                if src["access"] == "ACQUIRED":
                    acquired += f["bytes"]
                    retained += f["retainedBytes"]
                    ref = src.get("observationIndex") or src["referenceIndex"]
                    self.assertEqual(ref["fileSha256"], indexes[dataset])
                elif f["split"] == "train":
                    training += f["bytes"]
                else:
                    self.assertEqual(f["split"], "eval")
                    self.assertIn("PINNED_PRIOR_STUDY_ONLY", f["verification"])
                    unused += f["bytes"]
        self.assertEqual(registry["totals"], dict(pinnedAcquiredBytes=acquired, retainedAcquiredBytes=retained,
                                                  sharedTrainBytes=training, unreadEvalBytes=unused))
        self.assertEqual(included["apparel"], "NONCOMMERCIAL_RESEARCH_ONLY")
        discovery = read("dataset_discovery")
        self.assertEqual(included, {r["source"]: r["gate"] for r in discovery["included"]})
        self.assertEqual({r["group"] for r in discovery["screened"]}, set("ABCD"))
        validation = registry["sourceValidation"]
        digest = sha(REPO / validation["manifest"])
        self.assertEqual(validation["manifestSha256"], digest)
        self.assertEqual(validation["incrementalTrainingRows"], 0)
        linked = {entry["source"]: entry["reuses"] for entry in discovery["sourceValidation"]}
        original_bytes = 0
        for src in validation["sources"]:
            self.assertIn(linked[src["datasetId"]], included)
            self.assertNotIn(src["datasetId"], included)
            self.assertEqual(public[src["registryId"]]["local_record_sha256"], digest)
            self.assertEqual(rights[src["registryId"]]["local_record"], validation["manifest"])
            self.assertEqual(src["storageBytes"], sum(r["bytes"] for r in src["files"]))
            for row in src["files"]:
                item = read("source_validation")["files"][row["converted"]]
                self.assertTrue(set(row["auditedColumns"]) <= set(row["columns"]))
                self.assertEqual((item["bytes"], item["originalSha256"]), (row["bytes"], row["sha256"]))
                original_bytes += item["bytes"]
        self.assertEqual(validation["retainedBytes"], original_bytes)
        for row in discovery["screened"]:
            for item in row["sources"]:
                self.assertTrue(item["url"].startswith("https://"))
                self.assertRegex(item["metadataSha256"], "^[0-9a-f]{64}$")
