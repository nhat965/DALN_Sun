"""P02. Ràng buộc hình học với khóa nguồn trước khi chia nhánh."""
from dataclasses import dataclass
from hashlib import sha256
import json

from .projection import Hypotheses


def _digest(data):
    return sha256(json.dumps(data,allow_nan=False,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()


def origin(observation):
    o = observation
    q = o.sample
    if q.embedding is not None:
        raise ValueError("Chưa cho phép ngoại hình")
    k = o.scope
    geometry = None if q.uncertainty is None else (q.uncertainty.xx,q.uncertainty.xy,q.uncertainty.yy)
    return _digest(("P02",k.store,k.session,k.calibration,k.coordinates,k.cameras,k.fps,k.first_frame,k.asset,
                    o.frame,o.start,o.previous,q.camera,q.local,q.detection,q.reactivated,
                    q.box,q.score,q.xy,q.weight,geometry))


@dataclass(frozen=True,slots=True)
class Linked:
    source: str
    hypothesis: Hypotheses
    fingerprint: str

    @classmethod
    def build(cls,observation,hypothesis):
        hypothesis.apply(observation,"control")
        key = origin(observation)
        return cls(key,hypothesis,_digest((key,hypothesis.record())))

    def verify(self,observation):
        if self!=self.build(observation,self.hypothesis):
            raise ValueError("Sai nguồn hoặc tọa độ của phương án")
        return self.hypothesis

    def record(self):
        return [self.source,self.hypothesis.record(),self.fingerprint]

    @classmethod
    def parse(cls,v):
        key,values,proof = v
        return cls(key,Hypotheses.from_record(values),proof)
