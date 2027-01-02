"""Explicit, same-session Site03 example for the local still-image reconstruction workflow."""
from __future__ import annotations

import json
from time import perf_counter

from packages.shopmap.affine_sfm import IMAGE_STUDY
from packages.shopmap.capture import decode_photo, digest, require
from .spatial_site import Site03


def photo_example(source, shopmap, supplied=False):
    site = Site03(source, shopmap)
    first, compressed = single_time(site)
    return load_stills(first, compressed, supplied)


def single_time(site):
    data = json.loads(IMAGE_STUDY.read_bytes())["data"]
    require(data["dataset"] == site.doc["dataset_id"] and data["site"] == site.doc["site_id"]
            and data["session"] == site.doc["session_id"] and data["fit"] == [45]
            and data["sensor"] == 0, "EXAMPLE_SCOPE")
    first, compressed = [], {}
    for i, spec in enumerate(site.doc["cameras"]):
        items, _ = site._decode(spec, i, False, data["fit"], on_png=compressed.__setitem__)
        first.extend(items)
    require(len(first) == len(compressed) == 6 and len({v.source_hash for v in first}) == 6, "EXAMPLE_FRAMES")
    return first, compressed


def load_stills(first, compressed, supplied):
    """Pass only a source digest, image bytes and optional upright K to the solver."""
    begin = perf_counter()
    collection = "site03-007-frame45-" + ("rectified" if supplied else "estimated")
    entries = []
    for v in first:
        require(v.source_hash == digest(compressed[v.image_id]), "EXAMPLE_CHECKSUM")
        k = v.k.tolist()
        entry = dict(imageId=v.image_id, sha256=v.source_hash)
        if supplied:
            entry["lens"] = dict(orientedSize=list(v.gray.shape[::-1]), fx=k[0][0], fy=k[1][1],
                                 cx=k[0][2], cy=k[1][2], model="PINHOLE", parameters=[])
        entries.append(entry)
    scope = digest(json.dumps([collection, entries], sort_keys=True, allow_nan=False).encode())
    views = [decode_photo(compressed[p["imageId"]], p["imageId"], scope, p.get("lens")) for p in entries]
    return views, dict(collectionId=collection, manifestChecksum=scope, failed=[],
                       loadMs=1000*(perf_counter()-begin), authorizationStatus="LOCAL_REVIEW_ONLY",
                       example="SITE03_FRAME_45", calibrationInput="RECTIFIED_K" if supplied else "ESTIMATED_INTRINSICS")
