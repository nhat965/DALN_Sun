"""Model-free regression coverage with synthetic RGB and FFmpeg testsrc."""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import threading
import time
from collections import deque
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

import pytest

from packages.physicalai_source import core as source
from packages.video_decoding import core as decoding

pytestmark = pytest.mark.physicalai_unit

CAMERA = "camera_0361"
WIDTH, HEIGHT = 1920, 1080
FRAME_SIZE = WIDTH * HEIGHT * 3
BUDGET = 10.0
TIMEOUT = "FFMPEG_DECODE_TIMEOUT"
VIDEO = Path("synthetic-unopened.mp4")


class ManualTimer:
    def __init__(self, clock, interval, callback):
        self.clock = clock
        self.due = clock.now + interval
        self.callback = callback
        self.active = False
        self.dispatched = False
        self.joined = False

    def start(self):
        self.active = True
        self.clock.timers.append(self)

    def cancel(self):
        self.active = False

    def dispatch(self):
        self.active = False
        self.dispatched = True
        if not self.clock.defer_callback:
            self.run_callback()

    def run_callback(self):
        self.dispatched = False
        self.callback()

    def join(self):
        # Cancellation cannot recall a callback that has already been dispatched.
        if self.dispatched:
            self.run_callback()
        self.joined = True


class ManualClock:
    def __init__(self):
        self.now = 0.0
        self.timers = []
        self.defer_callback = False

    def monotonic(self):
        return self.now

    def timer(self, interval, callback):
        return ManualTimer(self, interval, callback)

    def next_alarm(self):
        return min((timer.due for timer in self.timers if timer.active), default=float("inf"))

    def advance(self, seconds, *, stop_when=None):
        target = self.now + seconds
        while self.next_alarm() <= target:
            self.now = self.next_alarm()
            timer = next(timer for timer in self.timers if timer.active and timer.due == self.now)
            timer.dispatch()
            if stop_when is not None and stop_when():
                return
        self.now = target

    def wait_for_alarm(self):
        alarm = self.next_alarm()
        assert alarm < float("inf"), "fake FFmpeg blocked without an armed watchdog"
        self.advance(alarm - self.now)


class SyntheticStdout:
    def __init__(self, child, chunks):
        self.child = child
        self.chunks = deque(chunks)
        self.reads = 0
        self.eof = False
        self.closed = False

    def read(self, size):
        assert not self.closed
        self.reads += 1
        if self.child.poll() is not None or self.eof:
            return b""
        clock = self.child.clock
        if not self.chunks:
            clock.wait_for_alarm()
            assert self.child.poll() is not None
            return b""
        delay, data = self.chunks.popleft()
        clock.advance(delay, stop_when=lambda: self.child.poll() is not None)
        if self.child.poll() is not None:
            return b""
        if len(data) > size:
            self.chunks.appendleft((0, data[size:]))
        self.eof = not data
        return data[:size]

    def close(self):
        self.closed = True


class SyntheticChild:
    def __init__(self, clock, chunks, *, exit_at_eof=None, ignore_terminate=False):
        self.clock = clock
        self.exit_at_eof = exit_at_eof
        self.ignore_terminate = ignore_terminate
        self.stdout = SyntheticStdout(self, chunks)
        self.stderr = io.BytesIO(b"synthetic ffmpeg diagnostic")
        self.returncode = None
        self.kills = 0
        self.terminations = 0
        self.reaped = False

    def poll(self):
        return self.returncode

    def kill(self):
        self.kills += 1
        self.returncode = -9

    def terminate(self):
        self.terminations += 1
        if not self.ignore_terminate:
            self.returncode = -15

    def wait(self, timeout=None):
        if self.returncode is None and self.stdout.eof and self.exit_at_eof is not None:
            self.returncode = self.exit_at_eof
        if self.returncode is None:
            if timeout is None:
                self.clock.wait_for_alarm()
            else:
                self.clock.advance(timeout)
                if self.returncode is None:
                    raise subprocess.TimeoutExpired("synthetic-ffmpeg", timeout)
        assert self.returncode is not None
        self.reaped = True
        return self.returncode


@pytest.fixture(scope="module")
def rgb_frames():
    return tuple(bytes([value]) * FRAME_SIZE for value in (17, 83, 159))


@pytest.fixture
def fake_ffmpeg(monkeypatch):
    clock = ManualClock()
    threads = []

    def thread(*args, **kwargs):
        worker = threading.Thread(*args, **kwargs)
        threads.append(worker)
        return worker

    monkeypatch.setattr(decoding, "time", SimpleNamespace(monotonic=clock.monotonic))
    monkeypatch.setattr(
        decoding, "threading",
        SimpleNamespace(Timer=clock.timer, Thread=thread, Lock=threading.Lock),
    )
    monkeypatch.setattr(source, "FFMPEG_TIMEOUT_SECONDS", BUDGET)

    def spawn(chunks, *, pts=(0, 512, 1024), **child_options):
        child = SyntheticChild(clock, chunks, **child_options)
        probe = {
            "streams": [{
                "width": WIDTH, "height": HEIGHT, "time_base": "1/15360",
                "r_frame_rate": "30/1", "avg_frame_rate": "30/1",
            }],
            "frames": [{"pts": tick} if tick is not None else {} for tick in pts],
        }
        launches = []

        def popen(args, **kwargs):
            launches.append(args)
            assert kwargs["stdout"] == kwargs["stderr"] == subprocess.PIPE
            return child

        def run(args, **kwargs):
            return subprocess.CompletedProcess(args, 0, json.dumps(probe).encode(), b"")

        monkeypatch.setattr(decoding, "subprocess", SimpleNamespace(Popen=popen, PIPE=subprocess.PIPE))
        monkeypatch.setattr(
            source, "subprocess", SimpleNamespace(run=run, TimeoutExpired=subprocess.TimeoutExpired),
        )
        return child, launches

    yield clock, spawn
    assert all(timer.joined and not timer.active for timer in clock.timers)
    assert all(not worker.is_alive() for worker in threads)


def observations(end=3, *, deadline=None):
    return source.iter_mono_frames(
        VIDEO, CAMERA, "synthetic-ffmpeg", "synthetic-ffprobe", end=end, deadline=deadline,
    )


def assert_rgb(observation, index, expected):
    context = observation["context"]
    status = context["status"]
    assert status == "AVAILABLE", f"frame {index}: {context.get('error_code', status)}"
    assert context["source_frame_index"] == index
    assert observation["rgb"].shape == (HEIGHT, WIDTH, 3)
    assert observation["rgb"].tobytes() == expected


def assert_decode_failed(observation, code=TIMEOUT):
    assert observation["rgb"] is None
    assert observation["context"]["status"] == "DECODE_FAILED"
    assert observation["context"]["error_code"] == code


def assert_cleaned_up(child):
    assert child.poll() is not None and child.reaped
    assert child.stdout.closed and child.stderr.closed


def test_slow_consumer_reads_all_frames_in_order(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(1, pixels) for pixels in rgb_frames])
    with closing(observations()) as frames:
        for index, expected in enumerate(rgb_frames):
            assert_rgb(next(frames), index, expected)
            if index < 2:
                clock.advance(BUDGET + 1)
        assert list(frames) == []
    assert clock.now == 2 * (BUDGET + 1) + 3
    assert child.kills == 0
    assert_cleaned_up(child)


@pytest.mark.parametrize("partial", [b"", b"\x12\x34"], ids=["no-bytes", "partial-rgb"])
def test_stalled_rgb_times_out_and_cleans_up(fake_ffmpeg, partial):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(2, partial)] if partial else [])
    with closing(observations(end=1)) as frames:
        assert_decode_failed(next(frames))
        assert_cleaned_up(child)
    assert clock.now == BUDGET
    assert child.stdout.reads == (2 if partial else 1)
    assert child.kills == 1


def test_slow_reads_share_one_budget(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn(list(zip((3, 4, 5), rgb_frames, strict=True)))
    with closing(observations()) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        clock.advance(20)
        assert_rgb(next(frames), 1, rgb_frames[1])
        clock.advance(20)
        assert_decode_failed(next(frames))
    assert clock.now == 40 + BUDGET
    assert child.stdout.reads == 3
    assert child.kills == 1
    assert_cleaned_up(child)


def test_successful_frame_does_not_reset_budget(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(8, rgb_frames[0])])
    with closing(observations(end=2)) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        assert clock.now == 8
        assert_decode_failed(next(frames))
    assert clock.now == BUDGET
    assert_cleaned_up(child)


def test_producer_deadline_leaves_only_remaining_wall_time_after_yield(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0])])
    with closing(observations(end=2, deadline=30)) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        clock.advance(27)
        assert child.poll() is None
        assert_decode_failed(next(frames))
    assert clock.now == 30
    assert child.stdout.reads == 2
    assert_cleaned_up(child)


@pytest.mark.parametrize("pause", [29, 31], ids=["at-deadline", "past-deadline"])
def test_expired_producer_deadline_refuses_next_stdout_read(fake_ffmpeg, rgb_frames, pause):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0]), (0, rgb_frames[1])])
    with closing(observations(end=2, deadline=30)) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        clock.advance(pause)
        assert_decode_failed(next(frames))
        assert_cleaned_up(child)
    assert child.stdout.reads == 1


def test_clean_eof_reports_missing_frame_and_reaps_child(fake_ffmpeg, rgb_frames):
    _, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0]), (0, b"")], exit_at_eof=0)
    with closing(observations(end=2)) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        missing = next(frames)
        assert missing["rgb"] is None
        assert missing["context"]["status"] == "MISSING_DECODED_FRAME"
        assert missing["context"]["error_code"] == "MISSING_DECODED_FRAME"
    assert child.kills == child.terminations == 0
    assert_cleaned_up(child)


def test_stdout_eof_still_times_out_if_child_has_not_exited(fake_ffmpeg):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(2, b"")])
    with closing(observations(end=1)) as frames:
        assert_decode_failed(next(frames))
        assert_cleaned_up(child)
    assert clock.now == BUDGET
    assert child.stdout.eof and child.kills == 1


def test_nonzero_child_exit_is_decode_failed_without_timeout(fake_ffmpeg):
    _, spawn = fake_ffmpeg
    child, _ = spawn([(1, b"")], exit_at_eof=7)
    with closing(observations(end=1)) as frames:
        assert_decode_failed(next(frames), "FFMPEG_DECODE_FAILED")
    assert child.poll() == 7
    assert child.kills == child.terminations == 0
    assert_cleaned_up(child)


def test_inflight_timer_races_with_complete_frame(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    clock.defer_callback = True
    child, _ = spawn([(BUDGET, rgb_frames[0])])
    with closing(observations(end=1)) as frames:
        assert_decode_failed(next(frames))
        assert_cleaned_up(child)
    assert child.kills == 1


def test_close_during_consumer_pause_reaps_child_and_disarms_timer(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0])], ignore_terminate=True)
    with closing(observations(end=2)) as frames:
        assert_rgb(next(frames), 0, rgb_frames[0])
        clock.advance(2 * BUDGET)
        assert child.poll() is None
        frames.close()
        assert_cleaned_up(child)
        clock.advance(2 * BUDGET)
    assert child.stdout.reads == 1
    assert child.terminations == child.kills == 1


def test_non_physicalai_decoder_still_times_out_during_consumer_pause(fake_ffmpeg, rgb_frames):
    clock, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0]), (0, rgb_frames[1])])
    with decoding.RawVideoDecoder(
        ffmpeg_path="synthetic-ffmpeg", asset_path=str(VIDEO), stream_ordinal=0,
        width=WIDTH, height=HEIGHT, timeout_seconds=BUDGET,
    ) as decoder:
        assert next(decoder) == rgb_frames[0]
        clock.advance(BUDGET)
        assert child.kills == 1
        with pytest.raises(decoding.DecodingError) as failure:
            next(decoder)
        assert failure.value.code == TIMEOUT
    assert_cleaned_up(child)


def verified_timestamp(ticks):
    return {
        "status": "AVAILABLE", "source": "PRESENTATION_TIMESTAMP",
        "ticks": ticks, "timebase": {"numerator": 1, "denominator": 15360, "unit": "second"},
    }


def test_verified_pts_survives_decode_timeout(fake_ffmpeg, rgb_frames):
    _, spawn = fake_ffmpeg
    child, _ = spawn([(1, rgb_frames[0])])
    available, failed = list(observations(end=2))
    assert_rgb(available, 0, rgb_frames[0])
    assert available["context"]["timestamp"] == verified_timestamp(0)
    assert_decode_failed(failed)
    assert failed["context"]["timestamp"] == verified_timestamp(512)
    assert_cleaned_up(child)


def test_missing_pts_keeps_unknown_provenance_and_never_spawns_decoder(fake_ffmpeg):
    _, spawn = fake_ffmpeg
    _, launches = spawn([], pts=(0, None))
    results = list(observations(end=2))
    assert len(results) == 2
    for index, observation in enumerate(results):
        context = observation["context"]
        assert context["source_frame_index"] == index
        assert context["status"] == "TIMESTAMP_PROBE_FAILED"
        assert context["error_code"] == "SOURCE_TIMESTAMP_MISSING"
        assert context["timestamp"] == {"status": "MISSING", "source": "UNKNOWN"}
        assert observation["rgb"] is None
    assert launches == []


def ffmpeg_tool(name):
    binary = name + (".exe" if os.name == "nt" else "")
    explicit = os.environ.get(f"SMARTSTORE_{name.upper()}_PATH")
    directory = os.environ.get("SMARTSTORE_FFMPEG_DIR")
    if explicit or directory:
        path = Path(explicit) if explicit else Path(directory) / binary
        assert path.is_file(), f"configured {name} binary does not exist: {path}"
        return str(path.resolve())
    local = source.ROOT / ".tools" / "ffmpeg" / "bin" / binary
    if local.is_file():
        return str(local)
    executable = shutil.which(name)
    if executable is None:
        pytest.skip(f"{name} is needed for the synthetic testsrc regression")
    return executable


@pytest.mark.synthetic
def test_slow_consumer_decodes_real_ffmpeg_testsrc_in_order(tmp_path, monkeypatch):
    ffmpeg, ffprobe = ffmpeg_tool("ffmpeg"), ffmpeg_tool("ffprobe")
    video = tmp_path / "synthetic-testsrc.mp4"
    subprocess.run(
        [ffmpeg, "-v", "error", "-f", "lavfi", "-i",
         f"testsrc=size={WIDTH}x{HEIGHT}:rate=30", "-frames:v", "3",
         "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
         "-video_track_timescale", "15360", str(video)],
        check=True, capture_output=True, timeout=30,
    )
    reference = subprocess.run(
        [ffmpeg, "-v", "error", "-i", str(video), "-map", "0:v:0",
         "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"],
        check=True, capture_output=True, timeout=30,
    ).stdout
    assert len(reference) == 3 * FRAME_SIZE
    expected = [reference[i : i + FRAME_SIZE] for i in range(0, len(reference), FRAME_SIZE)]
    assert len(set(expected)) == 3

    budget = 2.0
    monkeypatch.setattr(source, "FFMPEG_TIMEOUT_SECONDS", budget)
    with closing(source.iter_mono_frames(video, CAMERA, ffmpeg, ffprobe, end=3)) as frames:
        first = next(frames)
        assert_rgb(first, 0, expected[0])
        assert first["context"]["timestamp"] == verified_timestamp(0)
        # An unread full RGB frame exceeds pipe capacity and keeps baseline FFmpeg alive.
        time.sleep(budget + 0.25)
        for index in (1, 2):
            observation = next(frames)
            assert_rgb(observation, index, expected[index])
            assert observation["context"]["timestamp"] == verified_timestamp(index * 512)
        assert list(frames) == []
