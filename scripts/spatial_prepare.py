"""Prepare an explicitly selected image-only folder for local ShopMap research."""
from __future__ import annotations

import argparse
from itertools import islice
import json
from pathlib import Path

from packages.shopmap.capture import ID, MAX_BYTES, ROOT, file_sha, local_folder, photo_path, read_capture, inspect_images, require


def prepare(folder, collection, names=None):
    folder = local_folder(folder)
    require(ID.fullmatch(collection) and not folder.is_relative_to(ROOT), "EXTERNAL_CAPTURE_ROOT")
    manifest = folder/"capture.json"
    require(not manifest.exists() and not manifest.is_symlink(), "EXISTING_CAPTURE_MANIFEST")
    if not names:
        # A dedicated image folder is required for automatic selection. Never descend into a handoff.
        entries = list(islice(folder.iterdir(), 129))
        require(1 <= len(entries) <= 128 and all(p.suffix.lower() in {".jpg", ".jpeg", ".webp", ".png"}
                for p in entries), "SELECT_IMAGES_EXPLICITLY")
        names = sorted([p.name for p in entries], key=lambda name: (name.casefold(), name))
    require(1 <= len(names) <= 32 and len(set(names)) == len(names), "CAPTURE_COUNT")
    images = []
    for i, name in enumerate(names):
        photo = photo_path(folder, name)
        require(photo.is_file() and photo.stat().st_size <= MAX_BYTES, "CAPTURE_SIZE")
        images.append(dict(imageId=f"photo-{i+1:02d}", file=name, sha256=file_sha(photo)))
    data = dict(schemaVersion="shopmap.capture.v1", sourceMode="real", collectionId=collection, images=images)
    with manifest.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(data, stream, indent=2, ensure_ascii=False)
        stream.write("\n")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", type=Path, required=True, help="External, permitted, image-only folder.")
    parser.add_argument("--id", help="New non-personal local collection identifier. Omit to verify an existing manifest.")
    parser.add_argument("--images", nargs="+", help="Explicit filenames in capture order. Default: all images by name.")
    args = parser.parse_args()
    if args.id:
        prepare(args.capture, args.id, args.images)
    elif args.images:
        parser.error("--images requires --id when creating a new manifest.")
    views, info = read_capture(args.capture)
    rows = inspect_images(views)
    print(json.dumps(dict(status="LOCAL_REVIEW_ONLY", manifest=info["manifestChecksum"], failed=info["failed"],
                          images=len(rows), uniqueImages=sum(r["duplicateOf"] is None for r in rows),
                          intake=[{k: r[k] for k in ("imageId", "resolution", "duplicateOf", "flags")} for r in rows]),
                     ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
