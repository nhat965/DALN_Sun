"""Generate a local contact sheet from the verified audit selection."""

import argparse
import tempfile
from itertools import pairwise
from pathlib import Path

import cv2
import numpy as np

from packages.retailaction_research_evaluation.baseline import read
from packages.retailaction_source import RetailActionSource


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("canonical", "data-root", "review-manifest", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    manifest = read(args.review_manifest)
    source_root = args.canonical / "reports/generated"
    first = source_root / "ra-01-retailaction"
    source = RetailActionSource(
        args.data_root,
        source_root / "ra-02-retailaction/data/retailaction.sqlite3",
        first / "VERIFIED_ARCHIVE_MANIFEST.json",
        first / "EVIDENCE/sample_index.jsonl",
    )
    if manifest["scope"] != {
        "id": "RetailAction",
        "revision": source.revision,
        "split": "validation",
    }:
        parser.error("Wrong review scope")
    clips = manifest["clips_verified_and_decoded"]
    preserved = [source_root.resolve() / f"ra-0{i}-retailaction" for i in range(1, 4)]
    output = args.out.resolve()
    if not 1 <= len(clips) <= 40 or any(
        output.is_relative_to(root) for root in [*preserved, args.data_root.resolve()]
    ):
        parser.error("Invalid bounded review scope or output")
    review = sorted(clips)
    cv2.setNumThreads(1)
    for start in range(0, len(review), 6):
        rows = []
        for id_ in review[start : start + 6]:
            pair = source.read_pair("validation", id_)
            for rank, payload in pair.items():
                info = clips[id_][rank]
                with tempfile.TemporaryDirectory(prefix="ra04-qa-visual-") as folder:
                    local = Path(folder) / "clip.mp4"
                    local.write_bytes(payload)
                    capture = cv2.VideoCapture(str(local))
                    indices = set(info["review_frame_indices"][::2]) | {info["decoded_frames"] - 1}
                    frames = []
                    position = 0
                    try:
                        while True:
                            ok, image = capture.read()
                            if not ok:
                                break
                            if position in indices:
                                frames.append(
                                    cv2.resize(
                                        cv2.cvtColor(image, cv2.COLOR_BGR2GRAY),
                                        (145, 145),
                                        interpolation=cv2.INTER_AREA,
                                    )
                                )
                            position += 1
                    finally:
                        capture.release()
                header = np.zeros((145, 166), dtype=np.uint8)
                cv2.putText(
                    header, f"{id_} {rank}", (10, 55), cv2.FONT_HERSHEY_SIMPLEX, 0.48, 255, 1
                )
                cv2.putText(
                    header, f"{position} frames", (10, 78), cv2.FONT_HERSHEY_SIMPLEX, 0.48, 255, 1
                )
                motion = [np.full((145, 145), 24, dtype=np.uint8)]
                for before, after in pairwise(frames):
                    difference = cv2.absdiff(after, before)
                    grid = cv2.resize(difference, (12, 12), interpolation=cv2.INTER_AREA)
                    motion.append(
                        cv2.resize(
                            np.minimum(grid.astype(int) * 4, 220).astype(np.uint8),
                            (145, 145),
                            interpolation=cv2.INTER_NEAREST,
                        )
                    )
                rows.append(np.hstack([header, *motion]))
        common_width = max(row.shape[1] for row in rows)
        sheet = np.vstack(
            [
                cv2.copyMakeBorder(row, 0, 3, 0, common_width - row.shape[1], cv2.BORDER_CONSTANT)
                for row in rows
            ]
        )
        success, encoded = cv2.imencode(".png", sheet)
        if not success:
            raise RuntimeError("Review contact sheet encoding failed")
        with (args.out / f"motion-review-{start // 6 + 1:02d}.png").open("xb") as stream:
            stream.write(encoded.tobytes())
    print(f"Generated local-only review sheets for {len(review)} paired validation clips")


if __name__ == "__main__":
    main()
