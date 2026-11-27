[CmdletBinding()]
param(
    [ValidateSet("core", "dev", "cv")]
    [string]$Profile = "dev",
    [string]$PythonExecutable,
    [string]$FfmpegDirectory,
    [ValidateSet("core", "video", "ai", "all")]
    [string]$DoctorScope = "all",
    [switch]$SkipDependencies,
    [switch]$SkipDoctor
)

$ErrorActionPreference = "Stop"
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
$env:PIP_PROGRESS_BAR = "off"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$venvRoot = Join-Path $projectRoot ".venv"
$venvPython = Join-Path $venvRoot "Scripts\python.exe"

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Executable,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][string]$Description
    )

    Write-Host "[RUN] $Description"
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Description failed with exit code $LASTEXITCODE."
    }
}

function Resolve-StandardPython {
    $candidates = @()
    if ($PythonExecutable) {
        $candidates += $PythonExecutable
    }
    if ($env:SMARTSTORE_PYTHON) {
        $candidates += $env:SMARTSTORE_PYTHON
    }

    $pythonCommand = Get-Command python -ErrorAction SilentlyContinue
    if ($pythonCommand) {
        $candidates += $pythonCommand.Source
    }

    $launcher = Get-Command py -ErrorAction SilentlyContinue
    if ($launcher) {
        $launcherResult = & $launcher.Source -3.12 -c "import sys; print(sys.executable)" 2>$null
        if ($LASTEXITCODE -eq 0 -and $launcherResult) {
            $candidates += $launcherResult[-1]
        }
    }

    foreach ($candidate in $candidates | Select-Object -Unique) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            continue
        }
        $resolved = (Resolve-Path -LiteralPath $candidate).Path
        $portableRoot = Join-Path $projectRoot ".tools"
        if ($resolved.StartsWith($portableRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            Write-Warning "Ignoring portable project tool: $resolved"
            continue
        }

        $versionJson = & $resolved -c "import json,sys; print(json.dumps({'major':sys.version_info.major,'minor':sys.version_info.minor,'micro':sys.version_info.micro,'executable':sys.executable,'prefix':sys.prefix,'base_prefix':sys.base_prefix}))"
        if ($LASTEXITCODE -ne 0) {
            continue
        }
        $version = $versionJson | ConvertFrom-Json
        if ($version.major -eq 3 -and $version.minor -eq 12 -and $version.prefix -eq $version.base_prefix) {
            return $resolved
        }
    }

    throw "CPython 3.12 standard installation was not found. Install Python 3.12 from python.org or pass -PythonExecutable. Portable interpreters under .tools are intentionally rejected."
}

Set-Location $projectRoot

$python = Resolve-StandardPython
Write-Host "[PASS] Standard Python: $python"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    throw "Node.js 20 or newer is required. Install Node.js and retry."
}
$nodeVersionText = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or $nodeVersionText -notmatch '^v?(\d+)(?:\.|$)' -or [int]$Matches[1] -lt 20) {
    throw "Node.js 20 or newer is required; detected version: $nodeVersionText"
}
Write-Host "[PASS] Node.js: $nodeVersionText"

if ($FfmpegDirectory) {
    $resolvedFfmpegDirectory = (Resolve-Path -LiteralPath $FfmpegDirectory).Path
    foreach ($tool in @("ffmpeg.exe", "ffprobe.exe")) {
        if (-not (Test-Path -LiteralPath (Join-Path $resolvedFfmpegDirectory $tool) -PathType Leaf)) {
            throw "$tool was not found in $resolvedFfmpegDirectory."
        }
    }
    $env:SMARTSTORE_FFMPEG_DIR = $resolvedFfmpegDirectory
    Write-Host "[PASS] FFmpeg directory configured for this process: $resolvedFfmpegDirectory"
}

if (-not (Test-Path -LiteralPath $venvRoot)) {
    Invoke-Checked -Executable $python -Arguments @("-m", "venv", $venvRoot) -Description "Create .venv"
} elseif (-not (Test-Path -LiteralPath $venvPython -PathType Leaf)) {
    throw ".venv exists but Scripts\python.exe is missing. It was not overwritten. Move or repair it manually, then retry."
} else {
    Write-Host "[PASS] Existing .venv retained: $venvRoot"
}

$venvInfo = & $venvPython -c "import json,sys; print(json.dumps({'major':sys.version_info.major,'minor':sys.version_info.minor,'executable':sys.executable,'isolated':sys.prefix != sys.base_prefix}))" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $venvInfo.major -ne 3 -or $venvInfo.minor -ne 12 -or -not $venvInfo.isolated) {
    throw "The existing .venv is not an isolated CPython 3.12 environment. It was not overwritten."
}

if (-not $SkipDependencies) {
    $lockFiles = @("requirements\bootstrap.lock.txt", "requirements\core.lock.txt")
    if ($Profile -in @("dev", "cv")) {
        $lockFiles += "requirements\dev.lock.txt"
    }
    if ($Profile -eq "cv") {
        $lockFiles += "requirements\cv.lock.txt"
    }

    foreach ($lockFile in $lockFiles) {
        $lockPath = Join-Path $projectRoot $lockFile
        Invoke-Checked -Executable $venvPython -Arguments @("-m", "pip", "install", "--disable-pip-version-check", "--no-color", "--progress-bar", "off", "--requirement", $lockPath) -Description "Install $lockFile"
    }
}

Invoke-Checked -Executable $venvPython -Arguments @("-c", "import pydantic; print('pydantic', pydantic.__version__)") -Description "Verify core Python dependency"
if ($Profile -in @("dev", "cv")) {
    Invoke-Checked -Executable $venvPython -Arguments @("-c", "import pytest; print('pytest', pytest.__version__)") -Description "Verify development dependency"
}
if ($Profile -eq "cv") {
    Invoke-Checked -Executable $venvPython -Arguments @("-c", "import cv2,numpy; print('opencv', cv2.__version__); print('numpy', numpy.__version__)") -Description "Verify CV dependencies"
}

if (-not $SkipDoctor) {
    Invoke-Checked -Executable $node.Source -Arguments @("scripts/environment_doctor.mjs", "--scope", $DoctorScope) -Description "Run environment doctor"
}

Write-Host "[PASS] SmartStore environment bootstrap completed with profile '$Profile'."
