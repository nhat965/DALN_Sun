"""Measure actual public Parquet reads separately from index and model work."""
import time

import numpy as np
import psutil

from packages.dataset_manifest.freshretail import EVAL, TRAIN, verify_file


def measure_scans(root):
    results = []
    proc = psutil.Process()
    for iteration in range(2):
        rows = decoded = 0
        cpu = proc.cpu_times()
        start = time.perf_counter()
        files = [verify_file(root, item) for item in (TRAIN, EVAL)]
        digest_seconds = time.perf_counter() - start
        durations = []
        for file in files:
            stream = file.iter_batches(batch_size=16384, use_threads=False)
            while True:
                t = time.perf_counter()
                batch = next(stream, None)
                if batch is None:
                    break
                durations.append(1000 * (time.perf_counter() - t))
                rows += batch.num_rows
                decoded += batch.nbytes
        if rows != TRAIN["rows"] + EVAL["rows"]:
            raise ValueError("Incomplete Parquet scan")
        after = proc.cpu_times()
        elapsed = sum(durations) / 1000
        rss = proc.memory_info()
        results.append(dict(iteration=iteration + 1, rows=rows, batches=len(durations),
                            cpuSeconds=after.user+after.system-cpu.user-cpu.system, digestSeconds=digest_seconds,
                            decodedBytes=decoded, seconds=elapsed, rowsPerSecond=rows/elapsed,
                            scanMillisecondsP50P95P99=np.quantile(durations, [.5, .95, .99]).tolist(),
                            rssBytes=rss.rss, peakResidentBytes=getattr(rss, "peak_wset", None)))
    return results
