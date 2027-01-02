"""Subtitle an actual Playwright recording, preserve its timing and verify the MP4 before handoff."""
import argparse
import json
import re
import subprocess

from packages.dataset_manifest.spatial_outputs import output_root, reserve, measure, require, sha

NAME = "SmartStore_Spatial_Twin_v1.mp4"


def ticks(ms):
    h, rest = divmod(ms // 10, 360000)
    m, rest = divmod(rest, 6000)
    return f"{h}:{m:02d}:{rest//100:02d}.{rest%100:02d}"


def probe(movie):
    doc = subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format",
                                   "-show_chapters", "-of", "json", str(movie)], timeout=30)
    info = json.loads(doc)
    streams = info["streams"]
    videos = [v for v in streams if v["codec_type"] == "video"]
    require(len(videos) == 1 and not any(v["codec_type"] == "audio" for v in streams), "Video only")
    stream = videos[0]
    require((stream["width"], stream["height"]) == (1920, 1080), "Expected Full HD")
    return round(1000 * float(info["format"]["duration"])), len(info["chapters"]), stream["codec_name"]


def subtitles(rows, duration):
    ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Arial,31,&H00FFDB82,&H00FFFFFF,&H001E1B13,&H001E1B13,-1,0,0,0,100,100,0,0,1,0,0,1,46,32,53,1
Style: Caption,Arial,29,&H00FFFFFF,&H00FFFFFF,&H001E1B13,&H001E1B13,0,0,0,0,100,100,0,0,1,0,0,1,46,32,15,1
Style: Limit,Arial,21,&H00FFD4AB,&H00FFFFFF,&H001E1B13,&H001E1B13,-1,0,0,0,100,100,0,0,1,0,0,3,40,48,53,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    meta = ";FFMETADATA1\ntitle=SmartStore Spatial Twin v1\nartist=SmartStore\n"
    require(isinstance(rows, list) and 1 <= len(rows) <= 60, "Chapter count")
    starts = [r["time"] for r in rows]+[duration]
    require(all(type(x) is int for x in starts) and 0 <= starts[0] < starts[1], "Opening time")
    starts[0] = 0
    for i, mark in enumerate(rows):
        a, b = starts[i:i+2]
        require(0 <= a < b <= 240000, "Chapter time")
        title, note = mark["title"], mark["caption"]
        require(0 < len(title) <= 70 and 0 < len(note) <= 135 and
                not re.search(r"[\x00-\x1f{}#;=\\]", title+note), "Caption format")
        meta += f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={a}\nEND={b}\ntitle={title}\n"
        for style, line in (("Title", title), ("Caption", note), ("Limit", "SMARTSTORE    /    NGHIÊN CỨU")):
            ass += f"Dialogue: 0,{ticks(a)},{ticks(b)},{style},,0,0,0,,{line}\n"
    return ass, meta


def read_recording(dest, data):
    # Different versions of Playwright use a GUID alone or a page@ prefix.
    require(re.fullmatch(r"(?:page@)?[0-9a-f]{32}\.webm", data["recording"]), "Recording name")
    raw = dest / data["recording"]
    require(raw.resolve() == raw and raw.is_file() and raw.stat().st_nlink == 1 and
            0 < raw.stat().st_size < 150000000, "Recording size")
    duration, _, codec = probe(raw)
    require(codec in ("vp8", "vp9") and abs(duration-data["duration"]) <= 3000, "Capture duration")
    return raw, duration


def encode(name):
    require(re.fullmatch(r"spatial-demo-[a-zA-Z0-9_-]{6,20}", name), "Demo folder")
    root = output_root()
    dest = root / name
    require(dest.is_dir() and dest.resolve() == dest and not dest.is_symlink() and not dest.is_junction(),
            "Expected a local recording")
    take = dest / "take.json"
    require(take.resolve() == take and take.is_file() and take.stat().st_nlink == 1 and
            take.stat().st_size < 100000, "Take manifest")
    data = json.loads(take.read_bytes())
    raw, duration = read_recording(dest, data)
    ass, chapters = subtitles(data["marks"], duration)
    reserve(125000000)
    require(measure(root)+125000000 <= 1000000000, "Spatial task size")
    for leaf, content in (("notes.ass", ass), ("chapters.txt", chapters)):
        with (dest/leaf).open("x", encoding="utf8", newline="\n") as stream:
            stream.write(content)
    movie = dest / NAME
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-n", "-i", raw.name,
                    "-f", "ffmetadata", "-i", "chapters.txt", "-map", "0:v:0", "-map_metadata", "1",
                    "-map_chapters", "1", "-vf", "drawbox=y=990:h=90:w=iw:x=0:c=0x101F37:t=fill,ass=notes.ass",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-threads", "4",
                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-fs", "120000000", "-an", NAME],
                   cwd=dest, check=True, timeout=245)
    final_ms, count, codec = probe(movie)
    require(codec == "h264" and abs(final_ms-duration) <= 180 and count == len(data["marks"]), "Encoded video")
    print(json.dumps(dict(filename=NAME, sha256=sha(movie), recordedSha256=sha(raw),
                          size=movie.stat().st_size, durationMs=final_ms,
                          chapters=count, codec=codec, resolution=[1920, 1080])))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder")
    encode(parser.parse_args().folder)
