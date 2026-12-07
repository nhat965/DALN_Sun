[CmdletBinding()]
param([Parameter(Mandatory)][string]$RepoRoot, [Parameter(Mandatory)][string]$Out)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $RepoRoot).Path
$generated = Join-Path $root 'reports\generated'
$baseline = Join-Path $generated 'ra-06-retailaction\EVIDENCE\canonical-access-host.json'
$baselinePin = 'de5bf758f411a259d982160c1d83b78b86d3b3b54d5b1bd8084070a9357477c2'
if ((Get-FileHash -LiteralPath $baseline).Hash -ine $baselinePin) { throw 'RA-06 access inventory changed.' }
$previous = Get-Content -Raw -LiteralPath $baseline | ConvertFrom-Json
$targets = @($previous.scopes.generated.blocked.path)
if ($targets.Count -ne 9 -or @($targets | Sort-Object -Unique).Count -ne 9) {
    throw 'Expected precisely nine baseline blockers.'
}
foreach ($target in $targets) {
    if (![IO.Path]::GetFullPath($target).StartsWith($generated + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected target $target"
    }
}
$outPath = [IO.Path]::GetFullPath($Out)
if (Test-Path -LiteralPath $outPath) { throw 'Use a fresh receipt path.' }
$roots = @($generated, (Join-Path $root 'datasets\raw\physicalai-smartspaces'))
foreach ($dir in $roots) {
    if ($outPath.Equals($dir, [StringComparison]::OrdinalIgnoreCase) -or
        $outPath.StartsWith($dir + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Save the read-only probe receipt outside the budget roots.'
    }
}
$probe = @"
import json
import os
import sys

def probe(path, inspect_children):
    result = {"path": path, "listed": False, "children_stat_checked": 0}
    try:
        with os.scandir(path) as entries:
            result["listed"] = True
            for entry in entries:
                if not inspect_children:
                    break
                entry.stat(follow_symlinks=False)
                result["children_stat_checked"] += 1
    except OSError as error:
        result.update(errno=error.errno, winerror=getattr(error, "winerror", None),
                      message=error.strerror, error_path=error.filename)
    return result

print(json.dumps({"root_checks": [probe(path, False) for path in sys.argv[1:3]],
                  "entries": [probe(path, True) for path in sys.argv[3:]]}, ensure_ascii=True))
"@
$python = Join-Path $root '.tools\python-embed\python.exe'
$raw = $probe | & $python -B - @roots @targets
if ($LASTEXITCODE -ne 0) { throw "Read-only syscall probe failed with exit $LASTEXITCODE." }
$observed = $raw | ConvertFrom-Json -AsHashtable
foreach ($row in $observed.entries) {
    try {
        $acl = Get-Acl -LiteralPath $row.path -ErrorAction Stop
        $row.owner = $acl.Owner
        $row.dacl_readable = $true
        $row.inheritance_protected = $acl.AreAccessRulesProtected
        $row.sddl = $acl.Sddl
        $row.rules = @($acl.Access | ForEach-Object {
            [ordered]@{identity=$_.IdentityReference.Value; type=$_.AccessControlType.ToString()
                rights=$_.FileSystemRights.ToString(); inherited=$_.IsInherited}
        })
    } catch {
        $row.owner = $null
        $row.dacl_readable = $false
        $row.dacl_error = $_.Exception.Message
    }
}
$principal = [Security.Principal.WindowsIdentity]::GetCurrent()
$result = [ordered]@{
    asset_class = 'real'
    canonical_root = $root
    principal = $principal.Name
    principal_sid = $principal.User.Value
    recorded_utc = [DateTime]::UtcNow.ToString('o')
    ra06_baseline_sha256 = $baselinePin
    scope = 'Direct enumeration and immediate child stat at nine RA-06 paths; root-only spot checks, not a recursive budget scan.'
    root_checks = $observed.root_checks
    entries = $observed.entries
}
$stream = [IO.File]::Open($outPath, [IO.FileMode]::CreateNew)
try {
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($false))
    try { $writer.WriteLine(($result | ConvertTo-Json -Depth 12)) } finally { $writer.Dispose() }
} finally { $stream.Dispose() }
$denied = @($result.entries | Where-Object { $_.winerror -eq 5 }).Count
Write-Output "$($result.principal) $($result.principal_sid): $denied / $($targets.Count) historical paths denied."
