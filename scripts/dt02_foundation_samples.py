"""Extract Site03 native view samples before accessing predictions."""
import argparse
import json
from pathlib import Path
import subprocess

import cv2
import numpy as np

CAMERAS = ('C0001020_v1', 'C0001025_v1', 'C0001029_v2', 'C0001053_v5', 'C0001055_v4', 'C0001056_v2')
PERSON_CAMERAS = (CAMERAS[1], CAMERAS[4], CAMERAS[5])
PERSON_FRAMES = (75, 165, 255, 345, 390, 465)

def image(path):
    return cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)

def save(path, rgb):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(cv2.imencode(path.suffix, rgb)[1].tobytes())

def labelled(frame, label):
    frame = frame.copy()
    for x in range(50, 896, 50):
        cv2.line(frame, (x, 27), (x, 671), (75, 110, 75), 1)
        for y in (43, 343, 654):
            cv2.putText(frame, str(x), (x+2, y), 0, .34, (110, 255, 140), 1)
    for y in range(50, 672, 50):
        cv2.line(frame, (0, y), (895, y), (75, 110, 75), 1)
        for x in (2, 450):
            cv2.putText(frame, str(y), (x, y-3), 0, .34, (110, 255, 140), 1)
    cv2.rectangle(frame, (0, 0), (895, 26), (25, 30, 40), -1)
    cv2.putText(frame, label, (8, 18), 0, .55, (240, 245, 249), 1)
    return frame

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('repo', type=Path)
    parser.add_argument('recovery', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    raw = args.repo/'datasets/raw/perceive/testcases/007_site03_sparse_tracks'
    manifest = json.loads((raw/'manifest.json').read_bytes())
    if manifest['scene-key'] != 'site03_scene03' or [row['camera'] for row in manifest['videos']] != list(CAMERAS):
        raise ValueError('Wrong Site03 manifest')
    for camera in CAMERAS:
        for frame in (45, 89, 400):
            pair = []
            for sensor in (0, 1):
                name = f'{camera}-sensor{sensor}-f{frame:06d}.png'
                native = image(args.recovery/'camera/camera-frames'/name)
                assert native.shape == (672, 896, 3)
                pair.append(labelled(native, name))
            save(args.out/'annotation-work'/f'{camera}-{frame}.jpg', np.hstack(pair))
    camera_sheets = {}
    for camera in PERSON_CAMERAS:
        selections = '+'.join(f'eq(n\\,{frame})' for frame in PERSON_FRAMES)
        command = [str(args.repo/'.tools/ffmpeg/bin/ffmpeg.exe'), '-hide_banner', '-loglevel', 'error',
                   '-threads', '1', '-i', str(raw/f'{camera}.mp4'), '-vf',
                   f'select={selections},crop=896:672:0:0', '-fps_mode', 'passthrough',
                   '-frames:v', str(len(PERSON_FRAMES)), '-pix_fmt', 'bgr24', '-f', 'rawvideo', '-']
        frames = np.frombuffer(subprocess.check_output(command), np.uint8).reshape(-1, 672, 896, 3)
        assert len(frames) == len(PERSON_FRAMES)
        tiles = []
        for frame, native in zip(PERSON_FRAMES, frames, strict=True):
            save(args.out/'person-frames'/f'{camera}-sensor0-f{frame:06d}.png', native)
            annotated = labelled(native, f'{camera} sensor0 frame {frame}')
            save(args.out/'annotation-work'/f'person-{camera}-{frame}.jpg', annotated)
            tiles.append(cv2.resize(annotated, (448, 336)))
        save(args.out/'annotation-work'/f'person-{camera}.jpg',
             np.vstack([np.hstack(tiles[:3]), np.hstack(tiles[3:])]))

if __name__ == '__main__':
    main()
