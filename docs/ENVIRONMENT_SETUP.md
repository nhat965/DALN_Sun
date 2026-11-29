# Environment Setup

Status date: 2026-11-29. The Windows workflow below was executed on the current development machine. It establishes environment reproducibility only; raw dataset acquisition and AI model readiness are separate gates.

## Reproducibility boundaries

- **Environment reproducibility:** standard CPython 3.12, project `.venv`, exact dependency lock files, FFmpeg/FFprobe discovery, doctor checks, and synthetic smoke tests.
- **Dataset reproducibility:** not complete. `datasets/raw/` is intentionally ignored and a clean clone cannot run the full Phase 0 dataset gate until approved assets are acquired and verified.
- **AI inference readiness:** optional. OpenCV is available in the `cv` profile. PyTorch is intentionally not installed in `.venv`, and no model weights are downloaded.

## Supported baseline

| Component | Supported requirement |
|---|---|
| Windows | Windows 10/11 x64; current verification used build 22631 |
| Git | Available on `PATH` |
| Node.js | 20 or newer; current verification used 24.16.0 |
| npm | Installed with Node.js; current verification used 11.13.0 |
| Python | Standard CPython `>=3.12,<3.13`; current verification used 3.12.10 |
| FFmpeg/FFprobe | Both executable; current verification used matching Gyan 9.1 essentials |

Python 3.12 is selected because it has a standard Windows installer, remains supported, has compatible OpenCV wheels, and is covered by the current PyTorch compatibility guidance. Portable Python under `.tools` is rejected by the bootstrap and is not part of the reproducible environment.

## Clean-clone setup on Windows

1. Install Git and Node.js 20 or newer.
2. Install standard CPython 3.12 x64 from `https://www.python.org/downloads/`. The Python launcher or `python.exe` must be discoverable; administrator access is not required for a per-user installation.
3. Install an FFmpeg Windows build linked by `https://ffmpeg.org/download.html`. The official FFmpeg page links Gyan and BtbN builds. Do not copy FFmpeg binaries into Git.
4. From the repository root, run:

```powershell
npm ci
& .\scripts\setup_environment.ps1 -Profile cv -DoctorScope all
```

`npm ci` installs the exact Node dependency graph from `package-lock.json`. The PowerShell script manages the Python environment separately.

The script does not change system `PATH`, PowerShell execution policy, GPU drivers, or CUDA. If local policy prevents script execution, follow the organization's approved per-process or signed-script procedure; the script does not modify that policy automatically.

For test-infrastructure verification without raw data, use the `dev` profile and core doctor in a fresh clone-local environment:

```powershell
npm ci
& .\scripts\setup_environment.ps1 -Profile dev -DoctorScope core
npm run env:doctor -- --scope core
npm run test:clean
```

This creates a new ignored `.venv`; do not copy or reuse another checkout's environment. `test:clean` does not require FFmpeg, raw data, GPU, or OpenCV and does not claim full Phase 0 readiness. The separately documented `phase0:verify` still requires the approved Site03 raw assets.

The bootstrap locates a standard Python in this order: `-PythonExecutable`, `SMARTSTORE_PYTHON`, `python` on `PATH`, then the Python launcher for 3.12. It creates `.venv` only when absent. If `.venv` exists but is invalid, it stops without deleting or overwriting it.

## Dependency profiles and locking

| Profile | Installed lock files | Purpose |
|---|---|---|
| `core` | `bootstrap.lock.txt`, `core.lock.txt` | pip and typed data-model foundation |
| `dev` | core plus `dev.lock.txt` | pytest and Ruff; default profile |
| `cv` | dev plus `cv.lock.txt` | NumPy and headless OpenCV; verified P0-02 profile |

Direct dependencies are declared in `pyproject.toml`; exact direct and transitive versions used by the bootstrap are in `requirements/*.lock.txt`. Lock files require binary wheels to avoid an unplanned local source build. Re-running the same profile is idempotent and retains the existing `.venv`.

PyTorch is not pinned or installed by P0-02. Its CPU/CUDA build must be selected in a later AI task using the then-current official PyTorch installation matrix. Pretrained weights are never installed by the bootstrap.

## FFmpeg and FFprobe discovery

Each executable is resolved independently in this order:

1. `SMARTSTORE_FFMPEG_PATH` or `SMARTSTORE_FFPROBE_PATH`.
2. `SMARTSTORE_FFMPEG_DIR`, which must contain both executables.
3. System `PATH`.
4. `.tools/ffmpeg/bin` only when `SMARTSTORE_USE_PROJECT_TOOLS=1` explicitly enables it.

For a non-PATH installation:

```powershell
$env:SMARTSTORE_FFMPEG_DIR = 'C:\path\to\ffmpeg\bin'
npm run env:doctor -- --scope video
```

The project never commits FFmpeg binaries. Verify encode, probe, and decode using a temporary synthetic video:

```powershell
npm run env:ffmpeg-smoke
```

This smoke test uses a Unicode path, labels the video `synthetic`, deletes it afterward, and is not evidence that Perceive footage has been decoded correctly.

P0-07 real decoding additionally requires the `cv` profile because the Python worker uses locked NumPy/OpenCV for explicit RGB arrays, stereo views, and preview encoding. It discovers tools through the same policy and never requires ignored project tools:

```powershell
$env:SMARTSTORE_FFMPEG_DIR = 'C:\trusted\ffmpeg\bin' # preferred clean-clone example
npm run test:decoding
npm run decode:videos
```

The current machine used ignored `.tools/ffmpeg/bin` only after explicit `SMARTSTORE_USE_PROJECT_TOOLS=1`. This is a local configuration, not a portable dependency. The earlier task observation named FFmpeg 9.0.1, but that binary was no longer discoverable; a reduced Remotion n7.1 build was rejected after smoke-test failure, and the final P0-06/P0-07 tool pair is 9.1 essentials.

## Environment doctor

```powershell
npm run env:doctor
npm run env:doctor -- --scope core
npm run env:doctor -- --scope video
npm run env:doctor -- --scope ai
npm run env:doctor -- --json
npm run env:doctor -- --json --output reports/generated/environment-doctor.json
```

`core` checks Git, Node/npm, project Python, pip, Pydantic, pytest, and Ruff. `video` includes the core checks plus required FFmpeg/FFprobe. `ai` includes core plus optional OpenCV, PyTorch, GPU, and CUDA observations. `all` is the default and requires core plus video; missing future AI packages do not fail it.

Statuses are `PASS`, `WARNING`, `FAIL`, `OPTIONAL`, and `NOT INSTALLED`. Exit code `1` means at least one selected required dependency failed; exit code `2` means CLI/configuration usage failed. JSON contains component, scope, requirement level, version, executable path, error, and remediation without dumping environment variables or secrets.

## CPU and GPU interpretation

CPU execution is the correctness baseline. NVIDIA GPU discovery alone does not prove PyTorch CUDA inference. The doctor checks project PyTorch separately from system Python. A system-level PyTorch smoke test is reported as an external observation and never substitutes for a pinned project dependency.

## Troubleshooting

- **Unicode or spaces in the repository path:** the bootstrap forces Python UTF-8 I/O and disables pip's progress renderer. Do not relocate the repository merely to avoid Vietnamese characters.
- **Wrong Python selected:** pass `-PythonExecutable C:\path\to\python.exe`; it must be a standard CPython 3.12 interpreter outside `.tools`.
- **Broken existing `.venv`:** the script deliberately stops. Move or repair the environment manually; it never deletes it.
- **FFmpeg found but fails:** run `ffmpeg -version` and `ffprobe -version`, then configure the explicit environment variables above.
- **Doctor reports project PyTorch as `NOT INSTALLED`:** expected for P0-02. Do not install an arbitrary CUDA wheel merely to make the status green.
- **Full Phase 0 gate fails on a clean clone:** acquire the approved Perceive assets according to the manifest first. Environment setup does not redistribute dataset files.
- **Security suite reports a file-symlink skip with `EPERM`:** first query Developer Mode without changing it: `reg query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock" /v AllowDevelopmentWithoutDevLicense`, then inspect the current token with `whoami /priv`. A value of `0x0` together with no `SeCreateSymbolicLinkPrivilege` explains why a non-elevated process cannot create the required file symlink. Enable Developer Mode manually in Windows **Settings → Privacy & security → For developers**, or use an organization-approved process with the privilege, then restart Codex/terminal. Do not edit the registry automatically, weaken the fixture, or treat a junction-only run as acceptance. On the P0-07.1 acceptance host, the user-enabled value `0x1`, a restarted process, and the documented real-symlink preflight preceded a 33/33 zero-skip security run.
- **Symlink preflight:** after the restart, run the temporary Node smoke shown in `docs/TESTING.md`. It must prove `lstat().isSymbolicLink()` and canonical `realpath` before `npm run test:security`. Preflight success does not replace the required security test.
