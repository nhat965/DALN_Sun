"""Đối chiếu byte trước khi giải nén. Tham chiếu và dự đoán phân tách ở đầu vào."""
import gzip
import hashlib
import io
import json


def frozen(path, pin):
    blob = path.read_bytes()
    if not isinstance(pin, str) or hashlib.sha256(blob).hexdigest() != pin:
        raise ValueError("Sai dấu băm " + path.name)
    return blob


def records(blob):
    with gzip.open(io.BytesIO(blob), "rt", encoding="utf8") as f:
        for line in f:
            yield json.loads(line)


def edges(folder, index, fold):
    cache = {}
    for key, item in index.items():
        if item.get("trainedOn") != fold(key):
            raise ValueError("Sai nguồn học")
        cache[key] = frozen(folder/key/"scores.jsonl.gz", item.get("scores"))
    return cache
