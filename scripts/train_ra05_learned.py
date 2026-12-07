"""Registered RA-05 fresh GPU worker: real RGB only, no sealed-test access."""

import argparse
import hashlib
import itertools
import json
import os
import sys
import time
from pathlib import Path

os.environ["CUBLAS_WORKSPACE_CONFIG"] = ":4096:8"
os.environ["PYTHONFAULTHANDLER"] = "1"
HERE = Path(__file__).resolve().parents[1]
ROOT = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(HERE), str(ROOT), str(HERE / "scripts")]

import numpy as np
import torch
from diagnose_ra05_gpu_worker import host_memory
from packages.retailaction_learned_evaluation import evaluate_raw, objective
from packages.retailaction_learned_model import (
    VideoEventModel,
    load_checkpoint,
    save_checkpoint,
    state_digest,
)
from packages.retailaction_model import CLASSES, class_weights
from packages.retailaction_research_evaluation import distribution
from packages.retailaction_research_model import clip_alpha, research_loss
from scripts.evaluate_ra05_learned import development
from torch import nn

REPORT = ROOT / "reports/generated/ra-05-retailaction"
RA1 = ROOT / "reports/generated/ra-01-retailaction"
DATA_REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
DEVICE = "cuda"
SOURCES = ("scripts/train_ra05_learned.py", "packages/retailaction_learned_model/__init__.py",
           "packages/retailaction_learned_evaluation/__init__.py", "scripts/evaluate_ra05_learned.py",
           "scripts/diagnose_ra05_gpu_worker.py", "packages/retailaction_model/__init__.py",
           "packages/retailaction_research_model/__init__.py")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def freeze(report):
    value = {
        "asset_class": "synthetic", "protocol": "ra05-learned-rgb-1.0",
        "dataset_revision": DATA_REVISION, "baseline_commit": "51470f6b0d4f26f34693d5c2d2adbfb0d30e6a08",
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "profile_amendment": read(report / "PROFILE_AMENDMENT.json") if (report / "PROFILE_AMENDMENT.json").exists() else None,
        "source_hashes": {name: sha(HERE / name) for name in SOURCES},
        "cohorts": {name: sha(report / "TRAINING_DATA_MANIFESTS" / f"{name}.json")
                    for name in ("S1", "S2_BACKGROUND_ENRICHED", "DEV_MODEL_SELECTION1024", "SANITY8")},
        "cache_config_sha256": sha(report / "VIDEO_CACHE_CONFIG.json"),
        "cache_manifest_sha256": sha(report / "video-rgb8-112-v1/manifest.json"),
        "historical_pins": {"ra02_annotation_manifest": "7964548097d6819b9d56d0765706d47df65b1393572022a583148201ea71af7f",
                            "ra04_seal": "8a764bb50d331ff92b86f9584cba8895b142e6a50f845440c6ea6efadbe648aa"},
        "seeds": [1702, 1703, 1704], "export_seed": 1702,
        "test_policy": "SEALED_NO_SELECTION_DECODE_INFERENCE_METRIC_OR_TUNING",
        "input": {"modality": "RGB_ONLY", "shape": [2, 8, 112, 112, 3], "dtype": "uint8",
                  "sampling": "full-source8nearest-even; explicit encoded mappings",
                  "normalization": "(uint8/255-0.5)/0.25", "view_fusion": "masked mean learned features",
                  "contacts": "per-view spatial/temporal feature maps plus shared event hidden"},
        "families": {name: {"kind": kind, "cohort": cohort}
                     for name, kind, cohort in (("L1_S1", "L1", "S1"), ("L2_S1", "L2", "S1"),
                                               ("L1_S2", "L1", "S2_BACKGROUND_ENRICHED"),
                                               ("L2_S2", "L2", "S2_BACKGROUND_ENRICHED"))},
        "training": {"epochs": 8, "optimizer": "Adam", "lr": 0.001, "batch_size": 2,
                     "gradient_accumulation": 8, "amp": False, "num_workers": 0,
                     "allowed_devices": ["cpu", "cuda"], "family_seeds_same_device": True,
                     "event_loss": "unchanged research_loss(B): weighted set CE+interval/contact+focal clip auxiliary",
                     "presence_loss": "BCEWithLogits pos_weight=fitting_negative/fitting_positive; coefficient1",
                     "checkpoint": "final epoch only", "augmentation": "NONE", "mining": "NONE",
                     "encoder": "scratch, all parameters trainable; no external weights"},
        "sanity": {"seed": 1702, "steps": 200, "batch_size": 1, "accumulation": 1,
                   "lr": 0.003, "amp": False, "cohort": "SANITY8",
                   "qualification": "finite updates and exact checkpoint, last16meanloss<=0.7first16 and increase in GT-assigned correct positive classes",
                   "assignment": "same supervised set cost: class +2intervalL1sum +per-viewpointL1mean; deterministic minimum permutations",
                   "interpretation": "train-only closed-loop sanity, not independent end-to-end validation"},
        "schedule": {"order": ["L1 smoke batch1/batch2", "L1 sanity", "L1_S1 seed1702", "optionalL2 smoke/sanity/L2_S1 seed1702",
                               "usefulS1 confirmation1703/1704", "one useful development winner S2 all3seeds"],
                     "sanity_gate": "main family only after its smoke and sanity pass",
                     "useful_S1": "1702 train-development ungated event0.30 macroF1>0.15 AND temporalF1>0.10",
                     "S2": "only one of L1_S2/L2_S2, same kind as useful S1 with highest fixed-point1702devobjective; ties lowerparams thenfamilyID",
                     "confirmation": "all useful S1 families and conditional singleS2; report preliminary runs if not useful",
                     "max_full_runs": 9, "no_validation_for_schedule": True},
        "thresholds": {"presence": [None, 0.25, 0.5, 0.75], "event": [0.3, 0.5, 0.7],
                       "mean_sensitivity_floor": 0.75, "each_seed_sensitivity_floor": 0.70,
                       "objective": "mean over seeds of (BAL+PutF1+macroF1+temporalF1+1/(1+allclipcountMAE))/5",
                       "ties": "meanPutprecision; closestgate.5; closestevent.3; smallergate(None=-1); smallerevent",
                       "infeasible": "fixedgate.5/event.3 retained, ineligible; no relaxed floors",
                       "scope": "unchanged train-only DEV_MODEL_SELECTION1024 shared across3seeds",
                       "comparisons": ["ungated/.3", "fixed.5/.3", "gateoff same selectedeventcut", "selected"]},
        "model_selection": {"families": "only completed three-seed registered families",
                            "objective": "same five-dimension train-dev objective as thresholds",
                            "ties": "meanPutprecision, lowertrainableparams, sortedfamilyID",
                            "default": "RA02_MASKED_MEAN_PAIR", "default_promotion": False,
                            "no_eligible": "no new product preset; preserve historical presets"},
        "resources": {"disk_bytes": 38 * 1024**3, "per_run_seconds": 1200, "matrix_seconds": 5400,
                      "parent_ram_bytes": 3 * 1024**3, "reserved_vram_bytes": int(3.6 * 1024**3),
                      "minimum_host_commit_headroom_bytes": 512 * 1024**2,
                      "worker": "one fresh worker; same-device smoke1/smoke2/sanity before main; GPU one process; CPU distinct qualification",
                      "failure": "preserve failure, stop family; no silent profile/scope reduction"},
        "scope_note": "original1277 validation repeatedly used development validation; no official AP/mAP, physicaltime, metres or businessKPI",
        "confounds": "L1/L2 capacity/temporalarchitecture differ; S2 changes sampling prior,nullclassweights,presenceposweight and optimizersteps per epoch, not pure samplecount",
    }
    write(report / "EXPERIMENT_REGISTRY.json", value)
    print(json.dumps({"registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json")}), flush=True)


def verified(report, pin):
    if sha(report / "EXPERIMENT_REGISTRY.json") != pin:
        raise ValueError("REGISTRY_PIN_MISMATCH")
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    for name, digest in registry["source_hashes"].items():
        if sha(HERE / name) != digest:
            raise ValueError(f"SOURCE_DRIFT:{name}")
    for name, digest in registry["cohorts"].items():
        if sha(report / "TRAINING_DATA_MANIFESTS" / f"{name}.json") != digest:
            raise ValueError(f"COHORT_DRIFT:{name}")
    if sha(report / "video-rgb8-112-v1/manifest.json") != registry["cache_manifest_sha256"]:
        raise ValueError("CACHE_MANIFEST_DRIFT")
    if sha(report / "VIDEO_CACHE_CONFIG.json") != registry["cache_config_sha256"]:
        raise ValueError("PREPROCESS_DRIFT")
    return registry


def context(report, registry):
    folder = report / "video-rgb8-112-v1"
    manifest = read(folder / "manifest.json")
    path = folder / manifest["file"]["path"]
    if (manifest["dataset_revision"] != DATA_REVISION or manifest["test_selected"]
            or sha(path) != manifest["file"]["sha256"]):
        raise ValueError("CACHE_PAYLOAD_OR_SCOPE_DRIFT")
    array = np.load(path, mmap_mode="r", allow_pickle=False)
    if array.dtype != np.uint8 or list(array.shape) != manifest["file"]["shape"]:
        raise ValueError("CACHE_SHAPE_DRIFT")
    lookup = {tuple(key): index for index, key in enumerate(manifest["keys"])}
    if len(lookup) != len(manifest["keys"]) or any(key[0] not in ("train", "validation") for key in lookup):
        raise ValueError("CACHE_KEY_DRIFT")
    return array, lookup


def labels_for(ids):
    wanted = set(ids)
    found = {}
    with (RA1 / "EVIDENCE/sample_index.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train" and row["sample_id"] in wanted:
                found[row["sample_id"]] = row["labels"]
    if set(found) != wanted:
        raise ValueError("FITTING_LABEL_COVERAGE")
    return [found[sid] for sid in ids]


def configure(seed):
    torch.set_num_threads(2)
    torch.manual_seed(seed)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False


def resource_guard(registry):
    memory = host_memory()
    limits = registry["resources"]
    if memory["peak_working"] > limits["parent_ram_bytes"]:
        raise RuntimeError("PARENT_RAM_BUDGET")
    if memory["commit_limit"] - memory["commit"] < limits["minimum_host_commit_headroom_bytes"]:
        raise RuntimeError("HOST_COMMIT_HEADROOM_GUARD")
    if DEVICE == "cuda" and torch.cuda.is_initialized() and torch.cuda.max_memory_reserved() > limits["reserved_vram_bytes"]:
        raise RuntimeError("RESERVED_VRAM_BUDGET")
    return memory


def infer(model, array, positions, batch_size=2, registry=None):
    model.eval()
    rows = []
    start = time.perf_counter()
    with torch.inference_mode():
        for offset in range(0, len(positions), batch_size):
            if registry is not None:
                resource_guard(registry)
            rgb = torch.from_numpy(np.array(array[positions[offset:offset + batch_size]], copy=True)).to(DEVICE)
            output = model(rgb)
            rows.append({name: tensor.float().cpu().numpy() for name, tensor in output.items()})
    if DEVICE == "cuda":
        torch.cuda.synchronize()
    return {name: np.concatenate([row[name] for row in rows]) for name in rows[0]}, time.perf_counter() - start


def training_summary(raw, labels):
    # GT used solely for supervised, training-only assignment diagnostics.
    probability = torch.softmax(torch.from_numpy(raw["logits"]), -1).numpy()
    class_counts = {name: {"correct_assigned": 0, "events": 0} for name in CLASSES[:3]}
    for index, events in enumerate(labels):
        if not events:
            continue
        classes = [CLASSES.index(event["label"]) for event in events]
        spans = np.array([[event["start"], event["end"]] for event in events])
        cost = -np.log(np.maximum(probability[index][:, classes], 1e-30))
        cost += 2 * np.abs(raw["intervals"][index, :, None] - spans[None]).sum(-1)
        for column, event in enumerate(events):
            distances = []
            for rank, name in enumerate(("rank0", "rank1")):
                point = event.get("spatial", {}).get("action_cam", {}).get(name)
                if point is not None:
                    predicted = raw["points"][index].reshape(5, 2, 2)[:, rank]
                    distances.append(np.abs(predicted - [point["x"], point["y"]]).mean(-1))
            if distances:
                cost[:, column] += np.mean(distances, axis=0)
        assignment = min(itertools.permutations(range(5), len(events)),
                         key=lambda perm: float(cost[list(perm), np.arange(len(events))].sum()))
        for query, event in zip(assignment, events):
            row = class_counts[event["label"]]
            row["events"] += 1
            row["correct_assigned"] += int(probability[index, query].argmax() == CLASSES.index(event["label"]))
    scores = 1 - np.prod(1 - probability[..., :3], axis=1)
    diagnostics = {}
    for index, name in enumerate(CLASSES[:3]):
        truth = np.array([any(event["label"] == name for event in sample) for sample in labels])
        diagnostics[name] = {**class_counts[name], "positive_clips": int(truth.sum()),
                             "negative_clips": int((~truth).sum()),
                             "raw_clip_aux_score_positive": distribution(scores[truth, index].tolist()),
                             "raw_clip_aux_score_negative": distribution(scores[~truth, index].tolist())}
    return {"protocol": "TRAIN_ONLY_GT_ASSIGNMENT_NOT_END_TO_END", "sample_count": len(labels), "classes": diagnostics,
            "correct_assigned_total": sum(value["correct_assigned"] for value in class_counts.values())}


def model_ref(report, family, seed, checkpoint):
    return {"revision": f"ra05-{family.lower().replace('_', '-')}-s{seed}",
            "checkpoint_sha256": checkpoint, "preprocess_sha256": sha(report / "VIDEO_CACHE_CONFIG.json"),
            "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"]}


def schedule_gate(report, registry, family, seed, phase):
    kind = registry["families"][family]["kind"]
    prefix = "GPU_V2" if DEVICE == "cuda" else "CPU"
    name = f"{kind.lower()}-s1-s1702"
    expected_ids = read(report / "TRAINING_DATA_MANIFESTS/SANITY8.json")["sample_ids"]
    def check_receipt(scope):
        directory = report / scope / name
        result = read(directory / "result.json")
        metadata = result["metadata"]
        if not (result["status"] == "PASS" and result["checkpoint_exact"]
                and result["parameter_max_delta"] > 0 and result["kind"] == kind
                and result["seed"] == 1702 and metadata["fitting_ids"] == expected_ids
                and metadata["registry_sha256"] == sha(report / "EXPERIMENT_REGISTRY.json")
                and metadata["cache_manifest_sha256"] == registry["cache_manifest_sha256"]
                and metadata["source_hashes"] == registry["source_hashes"]
                and sha(directory / "model.pt") == result["checkpoint_sha256"]):
            raise RuntimeError("ACTUAL_GPU_PROFILE_GATE_CLOSED")
        return result
    if phase in ("sanity", "train"):
        for scope in (f"ACTUAL_{prefix}_SMOKE", f"ACTUAL_{prefix}_SMOKE_BATCH2"):
            check_receipt(scope)
    if phase != "train":
        return
    if not check_receipt(f"LEARNING_SANITY_{prefix}")["learning_gate_pass"]:
        raise RuntimeError("LEARNING_SANITY_GATE_CLOSED")
    elapsed = sum(read(path)["wall_s"] for path in (report / "TRAINING_RESULTS").glob("*/result.json"))
    if elapsed >= registry["resources"]["matrix_seconds"]:
        raise RuntimeError("MATRIX_WALL_BUDGET")
    # Stat only the new RA05 tree and the authorized isolated environment.
    # Unreadable paths fail closed; no historical budget scanner is changed.
    disk = 0
    def fail(error):
        raise error
    for root in (report, Path("D:/SmartStore_Envs/ra-gpu")):
        for directory, _, names in os.walk(root, followlinks=False, onerror=fail):
            disk += sum((Path(directory) / name).stat().st_size for name in names)
    if disk > registry["resources"]["disk_bytes"]:
        raise RuntimeError("COMBINED_RA05_GPU_ENV_DISK_BUDGET")
    if family.endswith("_S1") and seed != 1702:
        screen = read(report / f"TRAINING_RESULTS/{kind.lower()}-s1-s1702/development-screen.json")
        if not screen["useful_for_confirmation"]:
            raise RuntimeError("DEVELOPMENT_USEFULNESS_GATE_CLOSED")
        original = read(report / f"TRAINING_RESULTS/{kind.lower()}-s1-s1702/result.json")
        if original["device"] != DEVICE:
            raise RuntimeError("MIXED_DEVICE_SEED_COMPARISON_FORBIDDEN")
    if family.endswith("_S2"):
        candidates = {}
        for candidate in ("L1_S1", "L2_S1"):
            directory = report / "TRAINING_RESULTS" / f"{candidate.lower().replace('_', '-')}-s1702"
            if not (directory / "development-screen.json").exists():
                continue
            screen = read(directory / "development-screen.json")
            if screen["useful_for_confirmation"]:
                result = read(directory / "result.json")
                candidates[candidate] = (screen["objective"], -result["parameters_trainable"])
        winner = max(sorted(candidates), key=candidates.get) if candidates else None
        if winner != kind + "_S1":
            raise RuntimeError("BACKGROUND_EXPANSION_GATE_CLOSED")


def run(report, registry, family, seed, phase):
    specification = registry["families"][family]
    kind, cohort = specification["kind"], specification["cohort"]
    prefix = "GPU_V2" if DEVICE == "cuda" else "CPU"
    schedule_gate(report, registry, family, seed, phase)
    directory = ("TRAINING_RESULTS" if phase == "train" else f"LEARNING_SANITY_{prefix}" if phase == "sanity"
                 else f"ACTUAL_{prefix}_SMOKE_BATCH2" if phase == "smoke2" else f"ACTUAL_{prefix}_SMOKE")
    target = report / directory / f"{family.lower().replace('_', '-')}-s{seed}"
    target.mkdir(parents=True, exist_ok=False)
    start = time.perf_counter()
    try:
        prior_training_wall = sum(read(path)["wall_s"] for path in (report / "TRAINING_RESULTS").glob("*/result.json"))
        configure(seed)
        expected_python = (Path("D:/SmartStore_Envs/ra-gpu/Scripts/python.exe") if DEVICE == "cuda"
                           else ROOT / ".tools/python-embed/python.exe")
        if Path(sys.executable).resolve() != expected_python.resolve():
            raise RuntimeError("QUALIFIED_GPU_INTERPRETER_REQUIRED")
        if DEVICE == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA_UNAVAILABLE")
        array, lookup = context(report, registry)
        fitting = read(report / "TRAINING_DATA_MANIFESTS" / f"{cohort if phase == 'train' else 'SANITY8'}.json")["sample_ids"]
        labels = labels_for(fitting)
        positions = np.array([lookup[("train", sid)] for sid in fitting])
        if phase == "train":
            sanity = read(report / f"LEARNING_SANITY_{prefix}/{kind.lower()}-s1-s1702/result.json")
            if not sanity["learning_gate_pass"]:
                raise RuntimeError("LEARNING_SANITY_GATE_CLOSED")
        resource_guard(registry)
        print(json.dumps({"phase": phase, "stage": "before_model_allocation", "device": DEVICE,
                          "pid": os.getpid(), "host": host_memory()}), flush=True)
        model = VideoEventModel(kind).to(DEVICE)
        if DEVICE == "cuda":
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
        initial_state = {name: tensor.detach().cpu().clone() for name, tensor in model.state_dict().items()}
        before_digest = state_digest(model)
        initial_raw, _ = infer(model, array, positions[:min(len(positions), 8)], 1, registry)
        initial_summary = training_summary(initial_raw, labels[:min(len(labels), 8)])
        weights, counts = class_weights(labels)
        alpha = clip_alpha(labels)
        presence_truth = np.array([bool(events) for events in labels], dtype=np.float32)
        pos = int(presence_truth.sum())
        neg = len(labels) - pos
        if not pos or not neg:
            raise ValueError("FITTING_PRESENCE_SUPPORT_REQUIRED")
        settings = registry["training"] if phase == "train" else registry["sanity"]
        batch = 2 if phase == "smoke2" else settings["batch_size"] if phase != "smoke" else 1
        accumulation = registry["training"]["gradient_accumulation"] if phase == "train" else 1
        lr = settings["lr"]
        optimizer = torch.optim.Adam(model.parameters(), lr=lr)
        rng = np.random.default_rng(seed)
        history, all_losses = [], []
        gradient_log = []
        epochs = registry["training"]["epochs"] if phase == "train" else 25 if phase == "sanity" else 2
        updates = 0
        minimum_headroom = None
        for epoch in range(epochs):
            model.train()
            order = rng.permutation(len(fitting))
            offsets = list(range(0, len(order), batch))
            optimizer.zero_grad(set_to_none=True)
            losses = []
            for step, offset in enumerate(offsets):
                if time.perf_counter() - start > registry["resources"]["per_run_seconds"]:
                    raise RuntimeError("RUN_WALL_BUDGET")
                if phase == "train" and prior_training_wall + time.perf_counter() - start > registry["resources"]["matrix_seconds"]:
                    raise RuntimeError("MATRIX_WALL_BUDGET")
                memory = resource_guard(registry)
                headroom = memory["commit_limit"] - memory["commit"]
                minimum_headroom = headroom if minimum_headroom is None else min(minimum_headroom, headroom)
                local = order[offset:offset + batch]
                rgb = torch.from_numpy(np.array(array[positions[local]], copy=True)).to(DEVICE)
                output = model(rgb)
                loss = research_loss(output, [labels[int(index)] for index in local], "masked_mean_pair", weights, "B", alpha)
                loss = loss + nn.functional.binary_cross_entropy_with_logits(
                    output["presence_logits"], torch.tensor(presence_truth[local], device=DEVICE),
                    pos_weight=torch.tensor(neg / pos, device=DEVICE))
                if not torch.isfinite(loss):
                    raise RuntimeError("NONFINITE_LOSS")
                group_start = step // accumulation * accumulation
                group_size = min(accumulation, len(offsets) - group_start)
                (loss / group_size).backward()
                if (step + 1) % accumulation == 0 or step + 1 == len(offsets):
                    gradients = [parameter.grad for parameter in model.parameters() if parameter.grad is not None]
                    if not gradients or not all(torch.isfinite(value).all() for value in gradients):
                        raise RuntimeError("NONFINITE_GRADIENT")
                    if epoch == 0 and updates == 0 or step + 1 == len(offsets):
                        event_grad = model.events.weight.grad.reshape(5, 6, -1)
                        gradient_log.append({"epoch": epoch + 1, "step": step + 1,
                                             "classifier_gradient_l2_by_output_class": {
                                                 name: float(event_grad[:, index].norm().cpu()) for index, name in enumerate(CLASSES)},
                                             "encoder_gradient_l2": float(torch.stack([p.grad.square().sum() for p in model.encoder.parameters()]).sum().sqrt().cpu()),
                                             "interpretation": "total-loss output-row gradient; not causal class-specific loss contribution"})
                    optimizer.step()
                    optimizer.zero_grad(set_to_none=True)
                    updates += 1
                losses.append(float(loss.detach().cpu()))
            if DEVICE == "cuda":
                torch.cuda.synchronize()
            all_losses.extend(losses)
            row = {"epoch": epoch + 1, "mean_loss": float(np.mean(losses)), "wall_s": time.perf_counter() - start}
            history.append(row)
            if phase != "sanity" or (epoch + 1) % 5 == 0:
                print(json.dumps({"family": family, "seed": seed, "phase": phase, **row}), flush=True)
        final_raw, final_infer_wall = infer(model, array, positions, batch, registry)
        training_behavior = training_summary(final_raw, labels)
        delta = max(float((tensor.detach().cpu() - initial_state[name]).abs().max()) for name, tensor in model.state_dict().items())
        if not delta or state_digest(model) == before_digest or not updates:
            raise RuntimeError("NO_REAL_PARAMETER_UPDATE")
        metadata = {"asset_class": "real", "registry_sha256": sha(report / "EXPERIMENT_REGISTRY.json"),
                    "cache_manifest_sha256": registry["cache_manifest_sha256"], "family": family,
                    "kind": kind, "cohort": cohort, "seed": seed, "phase": phase,
                    "fitting_ids": fitting, "input_modalities": ["RGB"], "source_hashes": registry["source_hashes"]}
        checkpoint = save_checkpoint(target / "model.pt", model, metadata)
        before, _ = infer(model, array, positions[:8], batch, registry)
        loaded, _ = load_checkpoint(target / "model.pt", checkpoint, DEVICE)
        after, _ = infer(loaded, array, positions[:8], batch, registry)
        exact = all(np.array_equal(before[name], after[name]) for name in before)
        if not exact:
            raise RuntimeError("CHECKPOINT_REPLAY_MISMATCH")
        loss_gate = float(np.mean(all_losses[-16:])) <= .7 * float(np.mean(all_losses[:16]))
        learning_gate = (loss_gate and training_behavior["correct_assigned_total"] > initial_summary["correct_assigned_total"]
                         if phase == "sanity" else None)
        result = {"asset_class": "real", "status": "PASS", "family": family, "kind": kind, "cohort": cohort,
                  "seed": seed, "phase": phase, "test_used": False, "metadata": metadata,
                  "checkpoint_sha256": checkpoint, "parameters_trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
                  "parameters_total": sum(p.numel() for p in model.parameters()), "checkpoint_exact": exact,
                  "state_sha256": state_digest(model), "final_state_sha256": state_digest(model),
                  "initial_state_sha256": before_digest, "device": DEVICE,
                  "parameter_max_delta": delta, "optimizer_updates": updates,
                  "fit_clips": len(fitting), "fit_positive_clips": pos, "fit_negative_clips": neg,
                  "fit_class_counts_including_null": counts, "presence_pos_weight": neg / pos,
                  "history": history, "gradient_diagnostics": gradient_log,
                  "initial_training_behavior": initial_summary, "training_behavior": training_behavior,
                  "first16_mean_loss": float(np.mean(all_losses[:16])), "last16_mean_loss": float(np.mean(all_losses[-16:])),
                  "learning_gate_pass": learning_gate, "inference": {},
                  "environment": {"pid": os.getpid(), "python": sys.executable, "torch": torch.__version__,
                                  "device": torch.cuda.get_device_name() if DEVICE == "cuda" else "CPU", "dtype": "FP32", "batch_size": batch,
                                  "workers": 0, "accumulation": accumulation, "cublas_workspace_config": os.environ["CUBLAS_WORKSPACE_CONFIG"]},
                  "minimum_host_commit_headroom_bytes": minimum_headroom}
        if phase == "train":
            for scope, ids, raw in (("fitting", fitting, final_raw),):
                np.savez(target / f"{scope}-raw.npz", **raw)
                result["inference"][scope] = {"sample_ids": ids, "arrays_sha256": sha(target / f"{scope}-raw.npz"),
                                               "batch_size": batch, "wall_s": final_infer_wall}
            ids, truth, _ = development(report)
            raw, wall = infer(model, array, np.array([lookup[("train", sid)] for sid in ids]), batch, registry)
            np.savez(target / "development-raw.npz", **raw)
            result["inference"]["development"] = {"sample_ids": ids, "arrays_sha256": sha(target / "development-raw.npz"),
                                                     "wall_s": wall, "batch_size": batch}
            scores, _ = evaluate_raw(raw, ids, truth, model_ref(report, family, seed, checkpoint), split="train", gate=None, event_cut=.3)
            screen = {"asset_class": "real", "used_validation": False, "scope": "train/DEV_MODEL_SELECTION1024",
                      "operating_point": {"presence": None, "event": .3}, "objective": objective(scores),
                      "useful_for_confirmation": bool(scores["clip_classification"]["macro"]["f1"] > .15 and scores["temporal"]["micro"]["f1"] > .10),
                      "metrics": scores}
            write(target / "development-screen.json", screen)
        result.update(wall_s=time.perf_counter() - start, peak_parent_ram_bytes=host_memory()["peak_working"],
                      peak_vram_allocated_bytes=torch.cuda.max_memory_allocated() if DEVICE == "cuda" else None,
                      peak_vram_reserved_bytes=torch.cuda.max_memory_reserved() if DEVICE == "cuda" else None)
        resource_guard(registry)
        if result["wall_s"] > registry["resources"]["per_run_seconds"]:
            raise RuntimeError("RUN_WALL_BUDGET_FINAL_INFERENCE")
        if phase == "train" and prior_training_wall + result["wall_s"] > registry["resources"]["matrix_seconds"]:
            raise RuntimeError("MATRIX_WALL_BUDGET_FINAL_INFERENCE")
        write(target / "result.json", result)
        print(json.dumps({"status": "PASS", "family": family, "phase": phase, "seed": seed,
                          "learning_gate_pass": learning_gate, "wall_s": result["wall_s"],
                          "peak_vram": result["peak_vram_allocated_bytes"], "peak_ram": result["peak_parent_ram_bytes"]}), flush=True)
    except BaseException as exc:
        try:
            failure_memory = host_memory()
        except OSError as memory_error:
            failure_memory = {"unavailable": repr(memory_error)}
        write(target / "RUN_FAILURE.json", {"asset_class": "real", "error": repr(exc),
                                            "wall_s": time.perf_counter() - start, "pid": os.getpid(),
                                            "host": failure_memory, "phase": phase, "family": family})
        raise


def infer_validation(report, registry, family, seed):
    final = read(report / "MODEL_SELECTION.json")
    if (final["used_validation"] or family not in final["completed_families"]
            or final["registry_sha256"] != sha(report / "EXPERIMENT_REGISTRY.json")
            or final["export_seed"] != 1702 or final["default_promotion"]
            or final["threshold_receipt_sha256"][family] != sha(report / f"VALIDATION_RESULTS/{family.lower()}-selection.json")):
        raise RuntimeError("FAMILY_SELECTION_REQUIRED_BEFORE_VALIDATION")
    target = report / "TRAINING_RESULTS" / f"{family.lower().replace('_', '-')}-s{seed}"
    result = read(target / "result.json")
    if result["device"] != DEVICE:
        raise ValueError("INFERENCE_DEVICE_DRIFT")
    if result["family"] != family or result["seed"] != seed or result["status"] != "PASS":
        raise ValueError("VALIDATION_RUN_SCOPE_DRIFT")
    if "validation" in result["inference"] or (target / "validation-raw.npz").exists():
        raise ValueError("EXISTING_VALIDATION_OUTPUT")
    configure(seed)
    array, lookup = context(report, registry)
    model, state = load_checkpoint(target / "model.pt", result["checkpoint_sha256"], DEVICE)
    if state["metadata"] != result["metadata"]:
        raise ValueError("CHECKPOINT_METADATA_DRIFT")
    ids = [sid for split, sid in lookup if split == "validation"]
    raw, wall = infer(model, array, np.array([lookup[("validation", sid)] for sid in ids]), 2, registry)
    np.savez(target / "validation-raw.npz", **raw)
    receipt = {"sample_ids": ids, "arrays_sha256": sha(target / "validation-raw.npz"), "wall_s": wall, "batch_size": 2,
               "selection_sha256": sha(report / "MODEL_SELECTION.json"), "test_used": False}
    # Preserve pre-validation immutable result receipt, then append inference provenance.
    (target / "result-before-validation.json").write_bytes((target / "result.json").read_bytes())
    result["inference"]["validation"] = receipt
    temporary = target / "result-with-validation.json"
    write(temporary, result)
    os.replace(temporary, target / "result.json")
    print(json.dumps({"family": family, "seed": seed, "validation_clips": len(ids), "wall_s": wall}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("freeze", "smoke", "smoke2", "sanity", "train", "validation"))
    parser.add_argument("--report", type=Path, default=REPORT)
    parser.add_argument("--registry-sha")
    parser.add_argument("--family", choices=("L1_S1", "L2_S1", "L1_S2", "L2_S2"))
    parser.add_argument("--seed", type=int, choices=(1702, 1703, 1704), default=1702)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    options = parser.parse_args()
    DEVICE = options.device
    if options.command == "freeze":
        freeze(options.report)
    else:
        if not options.registry_sha or not options.family:
            parser.error("--registry-sha and --family required")
        protocol = verified(options.report, options.registry_sha)
        if options.command == "validation":
            infer_validation(options.report, protocol, options.family, options.seed)
        else:
            run(options.report, protocol, options.family, options.seed, options.command)
