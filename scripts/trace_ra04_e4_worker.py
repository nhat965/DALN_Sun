"""Trace the exact registered E4 worker's last Python lines on a native failure."""

import faulthandler
import linecache
import runpy
import sys
from pathlib import Path

RUNNER = Path(__file__).with_name("run_ra04_reliability.py").resolve()


def local_trace(frame, event, _arg):
    if event == "line":
        line = linecache.getline(str(RUNNER), frame.f_lineno).strip()
        print(f"{frame.f_code.co_name}:{frame.f_lineno}: {line}", flush=True)
    return local_trace


def trace(frame, event, _arg):
    if event == "call" and frame.f_code.co_name in ("train_one", "memory") and frame.f_code.co_filename == str(RUNNER):
        return local_trace
    return None


faulthandler.enable()
sys.argv[0] = str(RUNNER)
sys.settrace(trace)
try:
    runpy.run_path(str(RUNNER), run_name="__main__")
finally:
    sys.settrace(None)
