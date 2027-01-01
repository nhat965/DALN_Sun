"""Cross-process exclusion for Inventory v1 writers only. Readers remain lock-free."""
from __future__ import annotations

import atexit
from contextlib import ExitStack
import os
from pathlib import Path
import threading

from .freshretail import require

_lock = threading.Lock()
_held = {}
_exit = ExitStack()
atexit.register(_exit.close)


def _acquire(folder: Path, stack):
    path = folder / ".inventory-v1.lock"
    require(not path.is_symlink() and not path.is_junction(), "Linked lock file")
    # Persistent, zero-byte file. The operating system releases the lock even on process death.
    stream = stack.enter_context(path.open("a+b"))
    require(path.is_file() and os.fstat(stream.fileno()).st_nlink == 1 and not path.stat().st_size,
            "Unexpected lock file")
    stream.seek(0)
    if os.name == "nt":
        import msvcrt
        msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    return stream


def hold_writer(data: Path, study: Path):
    """Keep both roots locked from the first reservation until the writer process exits.

    The supported jobs are single-writer CLIs. When another job owns either root,
    fail before creating payloads. A retry never has to delete a stale lock file.
    """
    with _lock, ExitStack() as acquired:
        try:
            fresh = {path: _acquire(path, acquired) for path in (data, study) if path not in _held}
        except OSError as exc:
            raise ValueError("Inventory storage busy or not writable. Retry after the active job finishes.") from exc
        if fresh:
            _exit.enter_context(acquired.pop_all())
            _held.update(fresh)
