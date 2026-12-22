"""Đối chiếu chuỗi pixel đã giải mã CAVIAR khi FFmpeg báo DTS không tăng."""
import argparse
from hashlib import sha256
from pathlib import Path
import subprocess
import tempfile

from . import runtime,transfer_factors

FF = runtime.ROOT/".tools/ffmpeg/bin/ffmpeg.exe"


def decoded(path,normalize):
    command = [FF,"-v","error","-xerror","-i",path,"-an"]
    if normalize:
        command.extend(["-vf","setpts=N/(25*TB)"])
    command.extend(["-fps_mode","passthrough","-pix_fmt","bgr24","-f","rawvideo","pipe:1"])
    hashes = []
    size = 384*288*3
    with tempfile.TemporaryFile() as err, subprocess.Popen(command,stdout=subprocess.PIPE,stderr=err) as proc:
        while buf := proc.stdout.read(size):
            if len(buf) != size:
                raise ValueError("Thiếu byte cuối khung")
            hashes.append(sha256(buf).hexdigest())
        if proc.wait() != 0:
            raise ValueError("Lỗi giải mã CAVIAR")
        err.seek(0)
        messages = err.read().decode(errors="replace").splitlines()
    if any("non monotonically increasing dts" not in s and "Last message repeated" not in s for s in messages):
        raise ValueError("Có cảnh báo khác DTS")
    return hashes, bool(messages)


def run(root,out):
    entries = runtime.verify(root/"X00a/seal.json",transfer_factors.VIDEO)["entries"]
    result = {}
    for key,info in entries.items():
        if not info["file"].endswith(".mpg"):
            continue
        path, = (runtime.ROOT/"datasets/thực tế").rglob(info["file"])
        if runtime.pin(path) != info["input"]:
            raise ValueError("Khác video gốc")
        frames,warn = decoded(path,False)
        control,other = decoded(path,True)
        if frames != control or len(frames) != info["frames"] or other or runtime.pin(path) != info["input"]:
            raise ValueError("Giải mã không cùng chuỗi khung")
        result[key] = dict(sequence=runtime.digest(frames),frames=len(frames),warning=warn,
                           duplicates=sum(a==b for a,b in zip(frames,frames[1:])),clock=info["clock"])
        print(key,len(frames),warn,flush=True)
    if len(result)!=11:
        raise ValueError("Sai số video CAVIAR")
    print(runtime.write(out,dict(results=result,parent=transfer_factors.VIDEO,driver=runtime.pin(Path(__file__)),
                                 ffmpeg=runtime.pin(FF),release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
