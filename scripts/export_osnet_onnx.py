"""Safely export the pinned official OSNet x0.25 checkpoint to ONNX.

PyTorch is conversion-only. Runtime inference uses the existing OpenCV DNN stack.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

import cv2
import numpy as np
import onnx
import torch

SOURCE_REVISION = "f8cd150fdf77e8d9e1ed143b7f308c2c609ded50"
SOURCE_SHA256 = "887a1365a26787fcce3e5c2f69262439e7ebf47f4e454bfc2a6387b52cd56e0f"
WEIGHT_SHA256 = "c0ff09177a21417a19bc73bbf5af4eb5d2b097c2074ed35e67819ee6cd93612c"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_source(source_file: Path):
    if sha256(source_file) != SOURCE_SHA256:
        raise ValueError("Pinned OSNet source hash mismatch.")
    spec = importlib.util.spec_from_file_location("pinned_osnet", source_file)
    if spec is None or spec.loader is None:
        raise RuntimeError("Could not load pinned OSNet source module.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    source_file = args.source_root / "torchreid" / "models" / "osnet.py"
    if sha256(args.weights) != WEIGHT_SHA256:
        raise ValueError("Official OSNet checkpoint hash mismatch.")
    module = load_source(source_file)
    model = module.osnet_x0_25(num_classes=751, pretrained=False)
    state = torch.load(args.weights, map_location="cpu", weights_only=True)
    if not isinstance(state, dict) or len(state) != 567:
        raise ValueError("Checkpoint must be the expected tensor-only state dictionary.")
    model.load_state_dict(state, strict=True)
    model.eval()
    sample = torch.linspace(-2.0, 2.0, steps=3 * 256 * 128, dtype=torch.float32).reshape(1, 3, 256, 128)
    with torch.inference_mode():
        reference = model(sample).cpu().numpy()
    if reference.shape != (1, 512) or not np.isfinite(reference).all():
        raise ValueError("Reference feature output is invalid.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model, sample, args.output, export_params=True, opset_version=17,
        do_constant_folding=True, input_names=["images"], output_names=["features"],
        dynamic_axes={"images": {0: "batch"}, "features": {0: "batch"}},
        dynamo=False,
    )
    graph = onnx.load(args.output)
    onnx.checker.check_model(graph)
    network = cv2.dnn.readNetFromONNX(np.frombuffer(args.output.read_bytes(), dtype=np.uint8))
    network.setInput(sample.numpy())
    actual = network.forward()
    maximum_error = float(np.max(np.abs(reference - actual)))
    cosine = float(np.dot(reference[0], actual[0]) / (np.linalg.norm(reference[0]) * np.linalg.norm(actual[0])))
    if actual.shape != (1, 512) or maximum_error > 1e-4 or cosine < 0.999999:
        raise ValueError("OpenCV ONNX output differs from the PyTorch reference.")
    print(json.dumps({
        "source_revision": SOURCE_REVISION,
        "source_sha256": SOURCE_SHA256,
        "weight_sha256": WEIGHT_SHA256,
        "onnx_sha256": sha256(args.output),
        "onnx_size_bytes": args.output.stat().st_size,
        "opset": 17,
        "input_shape": [None, 3, 256, 128],
        "output_shape": [None, 512],
        "opencv_reference_max_abs_error": maximum_error,
        "opencv_reference_cosine_similarity": cosine,
        "torch_version": torch.__version__,
        "onnx_version": onnx.__version__,
        "opencv_version": cv2.__version__,
        "loader_policy": "torch.load(weights_only=True); tensor-only strict state_dict",
    }, indent=2))


if __name__ == "__main__":
    main()
