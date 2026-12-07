[CmdletBinding()]
param([Parameter(Mandatory)][string]$TorchWheel, [Parameter(Mandatory)][string]$Report)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath 'D:\SmartStore_Envs\ra-gpu').Path
$python = Join-Path $root 'Scripts\python.exe'
$rootInfo = Get-Item -LiteralPath $root
if ($rootInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked environment root' }
if (Test-Path -LiteralPath $Report) { throw 'Use a fresh pip report path' }
if ((Get-Item -LiteralPath $TorchWheel).Length -ne 2817174610 -or
    (Get-FileHash -LiteralPath $TorchWheel -Algorithm SHA256).Hash -ine '80855ec840b7b06372ff43535d01393a8ec101842618d1f9ed629572b52aed71') {
    throw 'Official PyTorch wheel integrity check failed'
}
& $python -B -c "import sys, pathlib; assert sys.version_info[:2] == (3, 12); assert pathlib.Path(sys.prefix) == pathlib.Path(r'D:\SmartStore_Envs\ra-gpu'); assert sys.prefix != sys.base_prefix"
if ($LASTEXITCODE -ne 0) { throw 'Unexpected Python or virtual environment' }
$disk = Get-PSDrive D
if ($disk.Free -lt 38GB) { throw 'Insufficient D: free space for isolated install reserve' }
$temp = Join-Path $root ('ra04-tmp-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temp)
$env:TEMP = $temp
$env:TMP = $temp
$torchvision = 'https://download-r2.pytorch.org/whl/cu118/torchvision-0.22.1%2Bcu118-cp312-cp312-win_amd64.whl#sha256=3e927a3b0b08c7582cfa09e5f16b35435de390a612cfe76eed1418ab7b68d6b6'
& $python -B -m pip --isolated install --require-virtualenv --no-cache-dir --disable-pip-version-check --only-binary=:all: --index-url 'https://pypi.org/simple' --report $Report $TorchWheel $torchvision
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $python -B -m pip --isolated check
exit $LASTEXITCODE
