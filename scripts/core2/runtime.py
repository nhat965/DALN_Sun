"""Định vị bộ thư viện có sẵn cho các lần phát lại tại máy nghiên cứu."""
import hashlib
import json
import os
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[2]


def bootstrap():
    paths = [str(ROOT / ".tools" / d) for d in ("ss-cu121", "ss-box-test")]
    sys.path[:0] = [p for p in paths if Path(p).is_dir() and p not in sys.path]
    for key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[key] = "1"
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"


def digest(data):
    return hashlib.sha256(json.dumps(data, allow_nan=False, separators=(",", ":")).encode()).hexdigest()


def write(path, obj):
    """Không ghi đè bằng chứng, kể cả khi dữ liệu mới trùng bản cũ."""
    data = json.dumps(obj, allow_nan=False, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf8")
    with path.open("xb") as f:
        f.write(data)
    return hashlib.sha256(data).hexdigest()


def pin(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(path, stamp):
    data = path.read_bytes()
    if not stamp or hashlib.sha256(data).hexdigest() != stamp:
        raise ValueError("Sai dấu băm " + path.name)
    return json.loads(data)
