"""Versioned retail clips. Never take media URLs, arguments or paths from the HTTP client."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request

import numpy as np

from .inventory import measure, reserve
from .spatial_outputs import output_root
from ..shopmap.capture import Capture, PROTOCOL, digest, require

SPEC = PROTOCOL.with_name("spatial-public-motion-v1.json")
PIN = "81bed355e4c779b01527e84cdf07de96db350fd2ca3ac07315a937a0409b9ca4"
SUFFIX = {"tokyo": "webm", "bodega": "ogg", "fairfax": "webm"}


def plan():
    raw = SPEC.read_bytes().replace(b"\r\n", b"\n")
    require(digest(raw) == PIN, "RETAIL_VIDEO_PLAN")
    doc = json.loads(raw)
    for key, file in [("matching", PROTOCOL), ("walk", PROTOCOL.with_name("spatial-walk-v1.json"))]:
        require(digest(file.read_bytes().replace(b"\r\n", b"\n")) == doc["protocols"][key], "VIDEO_PROTOCOL")
    return doc


def location(name):
    spec = plan()["sources"][name]
    return spec, output_root() / (spec["sha256"] + "-" + name + "." + SUFFIX[name])


def verify(stream, source):
    require(os.fstat(stream.fileno()).st_nlink == 1 and os.fstat(stream.fileno()).st_size == source["bytes"],
            "VIDEO_SIZE")
    require(hashlib.file_digest(stream, "sha256").hexdigest() == source["sha256"], "VIDEO_CHECKSUM")
    stream.seek(0)


def checked(path):
    require(path.is_file() and not path.is_symlink() and not path.is_junction()
            and path.resolve() == path.absolute(), "MISSING_OR_LINKED_VIDEO")
    return path


class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("VIDEO_REDIRECT")


def fetch(name):
    """Explicit CLI only. Single measured file, no extraction or overwrite."""
    source, path = location(name)
    require(not path.is_symlink() and not path.is_junction(), "VIDEO_PATH")
    if path.exists():
        with checked(path).open("rb") as handle:
            verify(handle, source)
        return "VERIFIED_CACHE"
    budget = source["bytes"]
    reserve(budget)
    require(measure(path.parent) + budget <= 1_000_000_000, "VIDEO_TASK_CAP")
    url = source["url"]
    request = urllib.request.Request(url, headers={
        "User-Agent": "SmartStoreSpatialResearch/1.0 (https://github.com/nhat965/DALN_Sun; academic project)",
        "Accept-Encoding": "identity"})
    agent = urllib.request.build_opener(Direct)
    temp = None
    try:
        with agent.open(request, timeout=75) as response:
            kind = {"webm": "video/webm", "ogg": "application/ogg"}[SUFFIX[name]]
            require(response.status == 200 and response.geturl() == url and
                    response.headers.get_content_type() == kind and
                    response.headers.get("Content-Length") == str(budget), "VIDEO_HEADERS")
            sha1, sha256 = hashlib.sha1(), hashlib.sha256()
            with tempfile.NamedTemporaryFile(dir=path.parent, prefix="clip-", suffix=".part", delete=False) as stream:
                temp = Path(stream.name)
                while chunk := response.read(min(budget+1, 1 << 20)):
                    budget -= len(chunk)
                    require(budget >= 0, "VIDEO_OVERRUN")
                    stream.write(chunk)
                    sha1.update(chunk)
                    sha256.update(chunk)
        require(budget == 0 and sha1.hexdigest() == source["sha1"] and sha256.hexdigest() == source["sha256"],
                "VIDEO_DOWNLOAD_DIGEST")
        # Exclusive destination creation even with a concurrent uncooperative writer.
        os.link(temp, path)
    finally:
        if temp and temp.parent.resolve() == path.parent.resolve() and not temp.is_symlink():
            temp.unlink(missing_ok=True)
    return "DOWNLOADED"


def decoder():
    exe = shutil.which("ffmpeg")
    require(exe and Path(exe).suffix.lower() not in (".cmd", ".bat"), "FFMPEG_REQUIRED")
    info = subprocess.check_output([exe, "-version"], timeout=8).splitlines()[0].decode("utf8", "replace")
    return exe, info


def sample(name):
    """39 grayscale rasters max. Pass the actual verified stream, not a second lookup by path."""
    spec = plan()
    clip = next((c for c in spec["clips"] if c["id"] == name), None)
    require(clip is not None, "VIDEO_CLIP")
    source, path = location(clip["source"])
    start, stride = clip["first"], clip["step"]
    indices = list(range(start, start+stride*19+1, stride//2))
    require(len(indices) == 39 and indices[-1] < 5000, "VIDEO_COUNT")
    exe, info = decoder()
    w, h = spec["decode"]["width"], spec["decode"]["height"]
    filters = (f"select='between(n,{indices[0]},{indices[-1]})*not(mod(n-{start},{stride//2}))',"
               f"scale={w}:{h}:flags=area,format=gray")
    with checked(path).open("rb") as handle:
        verify(handle, source)
        command = [exe, "-nostdin", "-loglevel", "error", "-xerror", "-threads", "2", "-noautorotate",
                   "-protocol_whitelist", "pipe", "-i", "pipe:0", "-map", "0:v:0", "-an", "-sn", "-dn",
                   "-vf", filters, "-filter_threads", "1", "-fps_mode", "passthrough",
                   "-frames:v", str(len(indices)), "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"]
        process = subprocess.run(command, stdin=handle, capture_output=True, timeout=180)
    require(not process.returncode and len(process.stdout) == len(indices)*w*h, "VIDEO_DECODE")
    gray = np.frombuffer(process.stdout, np.uint8).reshape(len(indices), h, w).copy()
    kept = int(h*clip["keepTop"])
    mask = np.arange(h)[:, None] < kept
    mask = np.broadcast_to(mask, (h, w)).copy()
    gray[:, kept:, :] = 0
    checksums = [digest(x.tobytes()) for x in gray]
    require(set(checksums[1::2]).isdisjoint(checksums[::2]), "REPEATED_EVALUATION_RASTER")
    scope = digest(json.dumps([PIN, name, source["sha256"], indices, checksums]).encode())
    focal = float(spec["decode"]["focal"])
    k = np.array([[focal, 0, (w-1)/2], [0, focal, (h-1)/2], [0, 0, 1.]])
    views = [Capture(scope, f"img-{n}", f"view-{n}", checksums[i], gray[i], mask, k,
                     "ESTIMATED_INTRINSICS", frame=n,
                     metadata={"checksumDomain": "masked_gray", "sourceRevision": source["revision"]})
             for i, n in enumerate(indices) if i % 2 == 0]
    return views, list(gray[1::2]), dict(sessionId=name, datasetId=source["datasetId"], selection=clip,
                                      sourceChecksum=source["sha256"], revision=source["revision"], decoder=info,
                                      scope=scope, frames=indices, maskedGrayDigests=checksums, keptRows=kept)
