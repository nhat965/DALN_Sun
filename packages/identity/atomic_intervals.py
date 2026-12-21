"""T28 · Không nhận một phần của đoạn chuyển nguồn qua biên khối.

Đối chiếu theo chỉ số trong khung gốc, nguồn và đích. Chỉ áp dụng ngoại tuyến.
"""
from . import independent_fusion, interval_consensus, interval_geometry, whole_interval


def candidates(frames, feet, hz):
    if type(hz) is not int or hz < 1 or len(feet) != len(frames):
        raise ValueError("Sai nhịp hoặc chiều dài luồng chân")
    samples = {(t, c, k): (xy, None) for t, row in enumerate(feet) for (c, k), xy in row.items()}
    _, foot = interval_geometry.refine(frames, hz, samples, mode="foot")
    _, flank = whole_interval.refine(frames, hz, mode="flank")
    return foot, flank


def _index(events):
    signatures = {interval_consensus.signature(e) for e in events}
    if len(signatures) != len(events):
        raise ValueError("Trùng quyết định trong cùng một pha")
    return signatures


def _complete(frames, proposals, agreed):
    return [e for _, segment in whole_interval._runs(frames, proposals)
            if all(interval_consensus.signature(item) in agreed for item in segment)
            for e in segment]


def refine(frames, proposals, phases, *, enabled=False):
    """Giữ nguyên một đoạn nếu thiếu một chuyển nguồn ở bất kỳ pha đã yêu cầu."""
    if not enabled:
        return frames, []
    foot, flank = proposals
    evidence = [_index(phase) for phase in phases]
    if not evidence:
        raise ValueError("Không có pha để kiểm chứng")
    agreed = set.intersection(*evidence)
    return independent_fusion.combine(frames, _complete(frames, foot, agreed),
                                      _complete(frames, flank, agreed), enabled=True)
