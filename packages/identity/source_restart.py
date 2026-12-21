"""T04 · Mã tạm cho lịch sử Duel trong một phiên ngoại tuyến, mặc định tắt."""

from collections import Counter
from itertools import pairwise
from math import dist, isfinite
from typing import NamedTuple


class _Group(NamedTuple):
    xy: tuple[float, float]
    sources: frozenset[tuple[int, str]]


def _finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and isfinite(value)


def _index(frame):
    row = {}
    for point in frame:
        xy = point["x"], point["y"]
        if not all(map(_finite, xy)) or not point["sources"]:
            raise ValueError("Thiếu nguồn hoặc tọa độ sàn không hợp lệ")
        members = {}
        for cam, key in point["sources"]:
            if (type(cam) is not int or type(key) is not str or not key
                    or cam in members or (cam, key) in row):
                raise ValueError("Nguồn không hợp lệ hoặc trùng trong khung")
            members[cam] = key
        group = _Group(xy, frozenset(members.items()))
        row.update(dict.fromkeys(group.sources, group))
    return row


def _lifetimes(rows, local):
    """Xét cả hộp không được chiếu lên sàn. Một mã phải thuộc đúng một đoạn."""
    if not isinstance(local, dict):
        raise ValueError("Cần luồng hộp theo camera")
    first, last, unsafe = {}, {}, set()
    for cam, stream in local.items():
        if type(cam) is not int or len(stream) != len(rows):
            raise ValueError("Sai camera hoặc lệch chiều dài luồng hộp")
        for t, boxes in enumerate(stream):
            for box in boxes:
                if len(box) != 6 or type(box[0]) is not str or not box[0]:
                    raise ValueError("Hộp cục bộ sai cấu trúc")
                source = cam, box[0]
                if source in last and last[source] != t - 1:
                    unsafe.add(source)  # Trùng trong ảnh hoặc cấp lại sau khi mất.
                first.setdefault(source, t)
                last[source] = t
    # Chứng kiến trên sàn là đủ cho góc phụ. Khi có luồng hộp, không
    # nhận phiếu nếu mốc trên sàn nằm ngoài thời gian tồn tại của mã.
    for t, row in enumerate(rows):
        for source in row:
            if source[0] in local and (source not in first or not first[source] <= t <= last[source]):
                unsafe.add(source)
    return first, last, unsafe


def _candidates(rows):
    """Giữ cả đối thủ trước khi lọc khoảng cách, thời lượng hay chất lượng."""
    for t, (left, right) in enumerate(pairwise(rows), 1):
        lost = left.keys() - right.keys()
        born = sorted(right.keys() - left.keys())
        for old in sorted(lost):
            before = left[old].sources
            for new in born:
                if old[0] == new[0] and len(before & right[new].sources) >= 2:
                    yield t, old, new


def _witnesses(rows, t, old, new, span, limit):
    if t < span or t + span > len(rows):
        return set()
    before, after = rows[t - 1][old].sources, rows[t][new].sources
    # Một góc còn quan sát nhưng bỏ phiếu cho nhóm khác ở mốc nối.
    if (before & rows[t].keys()) != (after & rows[t - 1].keys()):
        return set()
    common = before & after
    previous = None
    for j in range(t - span, t + span):
        group = rows[j].get(old if j < t else new)
        if group is None or (previous is not None and dist(previous, group.xy) > limit):
            return set()
        common &= group.sources
        previous = group.xy
    return common


def _intact(box):
    _, left, top, right, bottom, score = box
    # G04-ID3 dùng biên 2 px và ngưỡng nguồn mạnh trên ảnh 640×360.
    return (all(map(_finite, box[1:])) and .45 <= score <= 1
            and 2 < left < right < 640 - 2 and 2 < top < bottom < 360 - 2)


def _iou(a, b):
    _, left, top, right, bottom, _ = a
    _, x1, y1, x2, y2, _ = b
    width = max(0, min(right, x2) - max(left, x1))
    height = max(0, min(bottom, y2) - max(top, y1))
    overlap = width * height
    area = (right - left) * (bottom - top) + (x2 - x1) * (y2 - y1)
    return overlap / (area - overlap)


def _box_support(stream, t, old, new, span):
    # _lifetimes đã xác nhận mỗi khóa có đúng một hộp ở từng khung.
    boxes = []
    for j in range(t - span, t + span):
        key = old if j < t else new
        box = next(b for b in stream[j] if b[0] == key)
        if not _intact(box):
            return None
        boxes.append(box)
    return min(_iou(a, b) for a, b in pairwise(boxes))


def repair(frames, local, hz, *, mode="off"):
    """Trả bản mã hóa và nhật ký theo khung từ 0. Không dùng ID nhóm để ghép.

    Bên gọi xác nhận cùng phiên, gốc khung và sàn mét trước khi chạy. Cần
    luồng cục bộ của góc đổi mã để loại tái sử dụng ngoài các nhóm trên sàn.
    Cả hai chế độ cần hai nguồn đồng hành suốt 0,2 giây mỗi phía. Chế độ
    box kiểm cả chuỗi hộp của góc đổi mã trong cùng cửa sổ trên ảnh 640×360.
    Chỉ dùng bản mã hóa cho Duel, trả nguồn gốc theo vị trí sau khi gán.
    """
    if mode == "off":
        return frames, []
    if mode not in ("pair", "box") or type(hz) is not int or hz <= 0:
        raise ValueError("Sai chế độ hoặc nhịp khung")
    rows = [_index(frame) for frame in frames]
    first, last, unsafe = _lifetimes(rows, local)
    span = (hz + 4) // 5  # Làm tròn lên 0,2 giây danh định mỗi phía.
    limit = .15 + 2 / hz  # Mét mỗi bước theo nhánh direct của tracklet_boundary.
    candidates = list(_candidates(rows))
    degree = Counter(z for _, old, new in candidates for z in (old, new))
    aliases, events = {}, []
    for t, old, new in candidates:
        # Đếm cả hai hướng trên dữ liệu gốc để loại toàn bộ chuỗi A → B → C.
        if (degree[old] != 1 or degree[new] != 1 or old in unsafe or new in unsafe
                or last.get(old) != t - 1 or first.get(new) != t):
            continue
        peers = _witnesses(rows, t, old, new, span, limit) - unsafe
        if len(peers) < 2:
            continue
        event = dict(t=t, camera=old[0], old=old[1], new=new[1], span=span,
                     witnesses=len(peers), distance=dist(rows[t - 1][old].xy, rows[t][new].xy))
        if mode == "box":
            overlap = _box_support(local[old[0]], t, old[1], new[1], span)
            if overlap is None or overlap < .5:
                continue
            event["min_iou"] = overlap
        aliases[new] = old[1]
        events.append(event)

    coded = [[dict(p, sources=[[c, aliases.get((c, k), k)] for c, k in p["sources"]])
              for p in frame] for frame in frames]
    return coded, events
