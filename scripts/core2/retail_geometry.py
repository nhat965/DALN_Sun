"""Bộ chuyển đổi duy nhất cho hệ UVW của Retail, không chuyển calibration sang cửa hàng khác."""
from packages.core2.geometry import PlaneCamera


def cameras(calibration):
    return {spec.camera_id: PlaneCamera(
        tuple((v - v0) / 1000.0 for v, v0 in zip(spec.translation_source_order,
                                                  calibration.min_uvw, strict=True)),
        tuple(spec.rotation_source_order), (spec.fx, spec.fy, spec.cx, spec.cy))
        for spec in calibration.cameras}


def intersection(camera, obs):
    l, top, r, b = obs["box"]
    u = (l + r) / 2
    foot = camera.intersect(u, b)
    head = camera.intersect(u, top, 1.70)
    return foot, head
