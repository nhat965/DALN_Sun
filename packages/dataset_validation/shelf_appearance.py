"""Offline image statistics for annotation QA. The only input is one decoded, original RGB image."""
from dataclasses import dataclass
from time import perf_counter_ns
import hashlib

import numpy as np
from scipy.fft import dctn
from scipy.ndimage import gaussian_filter


@dataclass(frozen=True)
class Appearance:
    sha: str
    phash: int
    dhash: int
    thumb: np.ndarray
    vector: np.ndarray
    quality: dict
    ms: float


def bits(mask):
    return int.from_bytes(np.packbits(mask).tobytes(), "big")


def block(arr, n):
    return arr.reshape(n, 128//n, n, 128//n).mean(axis=(1, 3))


def features(rgb):
    start = perf_counter_ns()
    if not isinstance(rgb, bytes) or len(rgb) != 128*128*3:
        raise ValueError("ORIGINAL_RGB_REQUIRED")
    pixel = np.frombuffer(rgb, np.uint8).reshape((128, 128, 3)).astype(np.float32)
    y = pixel @ np.array([.299, .587, .114], np.float32)
    down = block(y, 32)
    thumb = block(y, 16)
    low = dctn(down, norm="ortho")[:8, :8].ravel()[1:]
    phash = bits(low > np.median(low))
    square = block(y, 8)
    # Even sampling of nine columns from the larger thumbnail, avoiding wrap-around.
    edges = thumb.reshape(8, 2, 16).mean(axis=1)[:, np.linspace(0, 15, 9).round().astype(int)]
    dhash = bits(np.diff(edges, axis=1) > 0)
    values = []
    for ch in (*np.moveaxis(pixel, 2, 0), y, np.ptp(pixel, axis=2)):
        values.extend(np.histogram(ch, bins=16, range=(0, 256))[0]/ch.size)
        values.extend([ch.mean(), ch.std()])
    for n in (4, 8, 16, 32):
        tiles = y.reshape(n, 128//n, n, 128//n).std(axis=(1, 3))
        values.extend(np.percentile(tiles, [10, 25, 50, 75, 90]))
    dy, dx = np.gradient(y)
    grad = np.hypot(dx, dy)
    hist = np.histogram(np.arctan2(dy, dx) % np.pi, bins=12, range=(0, np.pi), weights=grad)[0]
    values.extend(hist/max(1., hist.sum()))
    values.extend(np.percentile(grad, [25, 50, 75, 90, 95, 99]))
    yy, xx = np.indices((32, 32))
    energy = dctn(down-down.mean(), norm="ortho")**2
    radial = np.histogram(np.hypot(yy, xx), bins=[0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 46], weights=energy)[0]
    values.extend(radial/max(1., radial.sum()))
    for sigma in [1., 2., 4., 8.]:
        detail = y-gaussian_filter(y, sigma)
        values.extend([detail.std(), np.mean(abs(detail)), np.mean(abs(detail)>10)])
    lap = 4*y[1:-1, 1:-1]-y[1:-1, :-2]-y[1:-1, 2:]-y[:-2, 1:-1]-y[2:, 1:-1]
    quality = dict(laplacianVariance=float(lap.var()), clippedDark=float((y < 10).mean()),
                   clippedLight=float((y > 245).mean()), contrast=float(y.std()), texture=float(grad.mean()),
                   localContrast=float(square.std()))
    vector = np.array(values, np.float32)
    if not np.isfinite(vector).all():
        raise ValueError("FEATURE_DOMAIN")
    return Appearance(hashlib.sha256(rgb).hexdigest(), phash, dhash, thumb, vector, quality,
                      (perf_counter_ns()-start)/1e6)


def duplicate_components(items, cfg):
    """Exhaustive bounded all-pairs comparison, transitive closure, no annotation features."""
    if len(items) > 3000:
        raise ValueError("DUPLICATE_BUDGET")
    roots = list(range(len(items)))

    def find(i):
        while roots[i] != i:
            roots[i] = roots[roots[i]]
            i = roots[i]
        return i

    pmax, dmax, limit = cfg["pHashMaxDistance"], cfg["dHashMaxDistance"], cfg["thumbnailMaxMae"]
    counts = dict(exactEdges=0, nearEdges=0)
    for i, a in enumerate(items):
        for j in range(i):
            b = items[j]
            exact = a.sha == b.sha
            if not (exact or (a.phash ^ b.phash).bit_count() <= pmax or (
                    (a.dhash ^ b.dhash).bit_count() <= dmax and float(np.mean(np.abs(a.thumb-b.thumb))) <= limit)):
                continue
            counts["exactEdges" if exact else "nearEdges"] += 1
            left, right = find(i), find(j)
            roots[max(left, right)] = min(left, right)
    return [find(i) for i in range(len(items))], counts
