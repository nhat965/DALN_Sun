"""K20. Đặc tả phân hoạch và nguồn học chéo recording."""
import hashlib
import json
from pathlib import Path

from . import affinity_data as io, runtime, exchange_replay as prior
from packages.core2 import conditional as model


def config():
    return dict(baseline=io.config(),features={k:list(model.features(k)) for k in model.INTERACTIONS},
                code=runtime.pin(Path(model.__file__)),driver=runtime.pin(Path(__file__)),
                baseTrainer=prior.TRAINER,algorithm="conditional-membership",release=False)


def load_fit(record,key,records,trainer):
    t = prior.edge_model.fold(key)
    old = record["base"]
    encoded = json.dumps(old,sort_keys=True,separators=(",",":"),ensure_ascii=False,allow_nan=False).encode("utf8")
    if (record["config"]!=config() or record["trainer"]!=trainer or record["baseFit"]!=prior.FITS[t]
            or hashlib.sha256(encoded).hexdigest()!=prior.FITS[t]
            or set(record["models"])!=set(model.INTERACTIONS) or record["release"] is not False
            or record["train"]!=t or old["train"]!=t or sum(record["support"])!=old["voted"]
            or min(record["support"])<=0 or not record["matrix"]):
        raise ValueError("Sai nguồn K20 hoặc thiếu mô hình")
    baseline = io.verify_model(old,key,records,io.config(),prior.TRAINER,prior.TARGETS)
    models = {k:model.build(k,v["coef"],v["bias"]) for k,v in record["models"].items()}
    return dict(models,past=baseline["past"])
