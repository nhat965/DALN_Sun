"""Small in-memory image test of the registered R12 simulation geometry.

No model or real camera input. Reference poses are only returned to the evaluator.
All appearance, illumination, texture pitch and motion are explicit test fixtures.
"""
from __future__ import annotations

import json
import subprocess

import cv2
import numpy as np

from .capture import ROOT, decode_photo, digest, require

WIDTH, HEIGHT = 640, 480
K = np.array([[512., 0., 319.5], [0., 512., 239.5], [0., 0., 1.]])
OPTICS = dict(orientedSize=[WIDTH, HEIGHT], fx=512., fy=512., cx=319.5, cy=239.5,
              model="PINHOLE", parameters=[])


def layout(pin):
    query = """import { spatialRegistry } from './packages/retail_dashboard/spatial_registration.mjs';
    const {authority:a, geometry:g}=await spatialRegistry();
    console.log(JSON.stringify({pin:a.manifestChecksum, mode:a.status, status:g.status, datasetId:a.datasetId,
      storeId:a.storeId, version:g.geometryVersion, bounds:g.bounds, walls:g.walls, objects:g.furnishings}));"""
    answer = subprocess.run(["node", "--input-type=module", "-e", query], cwd=ROOT, stdout=subprocess.PIPE,
                            timeout=30, check=True)
    g = json.loads(answer.stdout)
    require(g["pin"] == pin and g["mode"] == g["status"] == "SYNTHETIC_ONLY" and
            g["datasetId"] == "synthetic" and g["storeId"] == "r12-synthetic-store" and
            g["bounds"] == [0, 0, 12, 8] and len(g["objects"]) == 5 and len(g["walls"]) == 6, "WALK_LAYOUT")
    return g


def camera(index):
    require(0 <= index < 20, "WALK_INDEX")
    t = index/19
    wave = t*2*np.pi
    eye = np.array([3.6+4.7*t, 3.7+.45*np.sin(wave), 1.55+.06*np.sin(2*wave)])
    subject = np.array([5.7+1.8*t, 6.6, .52])
    forward = subject-eye
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, [0., 0., 1.])
    right /= np.linalg.norm(right)
    r = np.vstack((right, np.cross(forward, right), forward))
    return np.column_stack((r, -r @ eye))


def surfaces(g):
    # (normal axis, plane offset, two axis-aligned intervals, texture kind).
    yield 2, 0., (0., 12.), (0., 8.), "floor"
    for w in g["walls"]:
        x, y = w["from"]
        u, v = w["to"]
        require(x == u or y == v, "WALK_AXIS")
        yield (0 if x == u else 1), (x if x == u else y), tuple(sorted((y, v) if x == u else (x, u))), (
            0., w["heightMetres"]), "wall"
    for obj in g["objects"]:
        x, y, u, v = obj["bounds"]
        h = obj["heightMetres"]
        for offset in (x, u):
            yield 0, offset, (y, v), (0., h), "side"
        for offset in (y, v):
            yield 1, offset, (x, u), (0., h), "display"
        yield 2, h, (x, u), (y, v), "top"


def artwork(size, kind, seed):
    # Synthetic retail-like repeated outlines with a reproducible, independent surface texture.
    w, h = size
    rng = np.random.default_rng(seed)
    if kind == "display":
        image = np.full((h, w), 42, np.uint8)
        for row in range(3):
            low, high = h*row//3, h*(row+1)//3
            for x in range(3, w-8, 23):
                left = x+int(rng.integers(0, 4))
                y = low+int(rng.integers(2, 13))
                shade = int(rng.integers(92, 242))
                cv2.rectangle(image, (left, y), (x+19, high-3), shade, -1)
                cv2.rectangle(image, (left+1, y+6), (x+17, y+14), int(rng.integers(30, 120)), -1)
                cv2.circle(image, (x+11, high-11), 5, 255-shade, -1, lineType=cv2.LINE_AA)
            image[high-3:high] = 212
    else:
        coarse = rng.integers(68, 184, (max(2, h//17), max(2, w//17)), np.uint8)
        image = cv2.resize(coarse, (w, h), interpolation=cv2.INTER_LINEAR)
        for _ in range(max(20, w*h//320)):
            x, y = rng.integers([w, h])
            cv2.circle(image, (int(x), int(y)), int(rng.integers(2, 9)), int(rng.integers(28, 226)),
                       -1 if kind != "floor" else 2, lineType=cv2.LINE_AA)
        if kind == "floor":
            image[::96, :] = 44
            image[:, ::96] = 44
    return image


class Renderer:
    def __init__(self, g, repeated):
        self.faces = []
        for i, (axis, pos, u, v, kind) in enumerate(surfaces(g)):
            w, h = [int(np.ceil(192*(b-a))) for a, b in (u, v)]
            if repeated and kind == "floor":
                tile = artwork((96, 96), kind, 71+i)
                image = np.tile(tile, (int(np.ceil(h/96)), int(np.ceil(w/96))))[:h, :w]
            else:
                image = artwork((w, h), kind, 71+i)
            self.faces.append((axis, pos, u, v, image))
        v, u = np.indices((HEIGHT, WIDTH))
        self.rays = (np.stack((u, v, np.ones_like(u)), axis=2) @ np.linalg.inv(K).T).astype(np.float32)

    def render(self, e, index):
        centre = -e[:, :3].T @ e[:, 3]
        direction = self.rays @ e[:, :3].astype(np.float32)
        depth = np.full((HEIGHT, WIDTH), np.inf, np.float32)
        canvas = np.full((HEIGHT, WIDTH), 174, np.uint8)
        for axis, offset, u, v, image in self.faces:
            i, j = [a for a in range(3) if a != axis]
            den = direction[:, :, axis]
            t = np.divide(offset-centre[axis], den, where=np.abs(den) > 1e-7,
                          out=np.full_like(den, -1.))
            candidate = (t > 0) & (t < depth)
            if not candidate.any():
                continue
            x = centre[i]+t*direction[:, :, i]
            y = centre[j]+t*direction[:, :, j]
            keep = candidate & (x >= u[0]) & (x < u[1]) & (y >= v[0]) & (y < v[1])
            if not keep.any():
                continue
            depth[keep] = t[keep]
            # Remap the enclosing rectangle only. Use cv2 on a 2D raster, not a flattened long strip.
            a, b, w, h = cv2.boundingRect(keep.astype(np.uint8))
            box = np.s_[b:b+h, a:a+w]
            tx = ((x[box]-u[0])*192).astype(np.float32)
            ty = ((v[1]-y[box])*192).astype(np.float32)
            pixels = cv2.remap(image, tx, ty, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            canvas[keep] = pixels[keep[box]]
        image = cv2.GaussianBlur(canvas, (3, 3), .55)
        noise = np.random.default_rng(71+index).normal(0., 1.5, image.shape)
        return np.clip(image+noise, 0, 255).astype(np.uint8), depth


def render_walk(g, repeated, study_pin):
    renderer = Renderer(g, repeated)
    rasters, poses = [], []
    for i in range(20):
        pose = camera(i)
        image, _ = renderer.render(pose, i)
        ok, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 91])
        require(ok, "WALK_RASTER")
        rasters.append(encoded.tobytes())
        poses.append(pose)
    collection = digest(json.dumps([study_pin, g["pin"], repeated, [digest(r) for r in rasters]]).encode())
    return rasters, poses, collection


def walk_inputs(rasters, collection, supplied):
    scope = digest((collection+str(supplied)).encode())
    require(len(rasters) == 20 and len(set(rasters)) == 20, "WALK_SEQUENCE")
    views = [decode_photo(r, f"simulation-{i:02d}", scope, OPTICS if supplied else None)
             for i, r in enumerate(rasters)]
    require(all(v.reference_e is None for v in views), "WALK_POSE_LEAK")
    return views
