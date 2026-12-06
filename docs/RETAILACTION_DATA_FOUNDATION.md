# RetailAction archive access

RA02-01 provides read-only access to RetailAction at revision `49cb590723db921a4bd5a38adea92f6abd3f7a00`. The source assets and derived sample index are `real` research evidence. The test fixtures are `synthetic`.

## Local index and verification

The SQLite index records each regular TAR member's split, path, payload offset and byte size, along with archive revision, LFS SHA-256 and filesystem identity. The seven publisher sidecars are indexed for reconciliation and cannot be selected for extraction. The build seeks over payloads, validates uncompressed TAR headers and rejects unexpected member names or entry types. PAX attributes for times, extended attributes and flags are ignored. PAX attributes that override paths, sizes, link targets or storage layout fail indexing.

Keep the SQLite file under the ignored generated report directory. Treat the index and both RA-01 evidence inputs as trusted local artifacts. The builder checks the dataset HEAD and each pinned Git LFS pointer against the RA-01 verified archive manifest. RA-01 performed the full archive hash pass. RA02-01 checks the current file size and identity and reconciles all sample payloads with the RA-01 member inventory. Each selected payload must pass its own SHA-256 before it is returned or written. Rebuilding the index requires a fresh output filename. An archive replacement or filesystem identity change invalidates indexed access. On Windows the signature uses size, modification time, device and inode.

## Python interface

- `build_index(root, index_path, verified_manifest, evidence_index)` creates the index and returns provenance fingerprints and per-split counts.
- `RetailActionSource(root, index_path, verified_manifest, evidence_index=None)` opens the index read-only. Supply the evidence index to verify its fingerprint against the one recorded at build time.
- `inspect_sample(split, sample_id)` returns the sample namespace, archive and metadata lineage, verbatim action labels, raw segment information and rank-level metadata availability. `read_metadata(split, sample_id)` returns the verified publisher JSON bytes.
- `read_pair(split, sample_id)` returns a dictionary of two verified encoded byte strings, keyed by `rank0` and `rank1`. Each member is capped at 32 MiB. `extract_sample(split, sample_id, output_root)` writes the fixed, verified triplet to a new `output_root/split/sample_id` directory.

Use the dataset revision, split and six-digit ID together. Each rank refers to a crop in the clip. Inspection retains normalized action intervals and image contact points, empty action arrays, absent and null timestamps or poses, null pose elements and variable counts. A timestamp status of `count_match` only confirms cardinality. A status of `count_mismatch`, `missing`, `null` or `frame_count_unavailable` prevents a frame-to-source-timestamp join. The reader exposes counts and raw source intervals. Physical synchronization, the interpretation of annotation endpoints and pose pair order remain unresolved.

## Reproduce on the Windows project installation

Run from the integrated repository root. Use a unique index path or reuse the existing local index for inspection and probing.

```powershell
$repo = (Get-Location).Path
$python = Join-Path $repo '.tools/python-embed/python.exe'
$previous = Join-Path $repo 'reports/generated/ra-01-retailaction'
$current = Join-Path $repo 'reports/generated/ra-02-retailaction'
$sourceArgs = @(
  '--root', 'D:/RetailAction',
  '--index', "$current/data/retailaction.sqlite3",
  '--manifest', "$previous/VERIFIED_ARCHIVE_MANIFEST.json",
  '--evidence-index', "$previous/EVIDENCE/sample_index.jsonl"
)
& $python -B scripts/retailaction_source.py @sourceArgs index
& $python -B scripts/retailaction_source.py @sourceArgs inspect validation 000785
& $python -B scripts/retailaction_source.py @sourceArgs probe validation 000000 000002 000013 000027 000028 000359 000785 --decode
& $python -B -m pytest -q -p no:cacheprovider tests/python/test_retailaction_source.py::test_verified_triplet
& $python -B -m pytest -q -p no:cacheprovider tests/python/test_retailaction_source.py
```

The probe temporarily extracts one sample at a time. FFprobe reports container stream information. Optional FFmpeg decoding uses one selected video stream, one thread per decoder/encoder, a four-megapixel input limit, a 30-second process timeout and a 256-frame stop. Reaching the frame stop is a failure because EOF was not confirmed. The probe fails on a decoder error or disagreement with the RA-01 frame count.

## Executed checks

The local index reconciled 17,222 train, 1,277 validation and 2,501 test samples with 63,007 regular members. The source suite passed 20 synthetic tests. Probe and decode succeeded on all 14 views across the fixed seven validation samples, totaling 487 frames. These checks cover source integrity and encoded-video behavior. Model inference and scientific performance were outside this data-foundation task.

| Validation sample | Observed evidence |
| --- | --- |
| `000000` | 32 frames and 32 timestamps in both ranks |
| `000002` | 30 frames and null timestamps in both ranks |
| `000013` | Empty action array |
| `000027` | Two actions and absent poses in rank0 |
| `000028` | Two actions |
| `000359` | 54 frames in both ranks and an empty action array |
| `000785` | Rank0 has 31 frames and 32 timestamps. Rank1 has 32 of each. |

Evidence paths are relative to the generated [RA02-01 report directory](../reports/generated/ra-02-retailaction/AGENT_HANDOFFS/RA02-01/TASK_REPORT.md).
