"""Unverified lens metadata for an explicitly selected, EXIF-oriented local photo."""
from __future__ import annotations

import cv2
import numpy as np


def correct(gray, size, lens):
    """Return the rectified display raster, valid mask and K. Never infer scale from the lens.

    OpenCV Brown-Conrady coefficients are ordered k1,k2,p1,p2,k3. Coordinates
    and camera axes must refer to the upright raster *after* EXIF orientation.
    """
    h, w = gray.shape
    if lens is None:
        f = float(max(w, h))
        k = np.array([[f, 0, (w-1)/2], [0, f, (h-1)/2], [0, 0, 1]])
        return gray, np.ones_like(gray, bool), k, "ESTIMATED_INTRINSICS", {}

    fields = {"orientedSize", "fx", "fy", "cx", "cy", "model", "parameters"}
    if (not isinstance(lens, dict) or set(lens) != fields or lens["orientedSize"] != list(size)
            or lens["model"] not in ("PINHOLE", "OPENCV_BROWN_5")
            or not isinstance(lens["parameters"], list)
            or len(lens["parameters"]) != (0 if lens["model"] == "PINHOLE" else 5)):
        raise ValueError("LENS_CONVENTION")
    dims = [lens[k] for k in ("fx", "fy", "cx", "cy")]
    params = lens["parameters"]
    if any(type(v) not in (int, float) or not -1e8 < v < 1e8 for v in dims + params):
        raise ValueError("LENS_FINITE")
    fx, fy, cx, cy = dims
    if not (fx > 0 and fy > 0 and 0 <= cx < size[0] and 0 <= cy < size[1]):
        raise ValueError("LENS_DOMAIN")
    x, y = w/size[0], h/size[1]
    k = np.array([[fx*x, 0, x*(cx+.5)-.5], [0, fy*y, y*(cy+.5)-.5], [0, 0, 1.]])
    valid = np.ones_like(gray, bool)
    if params:
        u, v = cv2.initUndistortRectifyMap(k, np.array(params, dtype=float), None, k, (w, h), cv2.CV_32FC1)
        valid = (u >= 0) & (v >= 0) & (u <= w-1) & (v <= h-1)
        # Reject folds and multiple-valued inverse mappings, including at the periphery.
        uy, ux = np.gradient(u)
        vy, vx = np.gradient(v)
        valid &= (ux*vy-uy*vx > 1e-5) & (ux > 0) & (vy > 0)
        if cv2.erode(valid.astype(np.uint8), np.ones((5, 5), np.uint8)).sum() < 100:
            raise ValueError("LENS_VALID_REGION")
        gray = cv2.remap(gray, u, v, cv2.INTER_LINEAR)
        gray[~valid] = 0
    return gray, valid, k, "SUPPLIED_INTRINSICS_UNVERIFIED", {
        "inputDistortionModel": lens["model"], "inputDistortionParameters": params,
        "orientedSize": list(size), "rectified": True,
    }
