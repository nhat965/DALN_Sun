[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RepoRoot,
    [Parameter(Mandatory)][string]$Out
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $RepoRoot).Path
$python = Join-Path $root '.tools\python-embed\python.exe'
$scope = [ordered]@{
    generated = Join-Path $root 'reports\generated'
    physicalai_raw = Join-Path $root 'datasets\raw\physicalai-smartspaces'
}
$outPath = [IO.Path]::GetFullPath($Out)
foreach ($p in $scope.Values) {
    if ($outPath.Equals($p, [StringComparison]::OrdinalIgnoreCase) -or
        $outPath.StartsWith($p + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Save the read-only diagnostic outside the budget roots.'
    }
}
if (Test-Path -LiteralPath $outPath) { throw 'Use a fresh diagnostic output.' }
$probe = @'
import json,os,stat,sys
from pathlib import Path

def audit(root):
    blocked=[]
    visited=0
    regular_bytes=0
    ignored_links=0
    first_guard_error=None
    def report(err, operation):
        nonlocal first_guard_error
        row=dict(path=err.filename, errno=err.errno, winerror=getattr(err,'winerror',None),
                 message=err.strerror, required_operation=operation)
        if first_guard_error is None:
            first_guard_error=row
        blocked.append(row)
    if not root.exists():
        try:
            root.lstat()
        except FileNotFoundError:
            return dict(scope=str(root), root_absent=True, blocked=[], directory_visits=0, regular_bytes=0)
        except OSError as err:
            report(err,'root lstat')
    # Mirrors scan primitive and link exclusion. Continues after errors only to make an inventory.
    for parent,dirs,files in os.walk(root,followlinks=False,onerror=lambda e: report(e,'directory enumeration')):
        visited+=1
        for name in tuple(dirs):
            candidate=Path(parent,name)
            try:
                if candidate.is_symlink() or candidate.is_junction():
                    dirs.remove(name)
                    ignored_links+=1
            except OSError as err:
                report(err,'directory type inspection')
                dirs.remove(name)
        for name in files:
            try:
                info=Path(parent,name).lstat()
                if stat.S_ISREG(info.st_mode):
                    regular_bytes+=info.st_size
            except OSError as err:
                report(err,'file lstat')
    return dict(scope=str(root), root_absent=False, directory_visits=visited, blocked=blocked,
                known_regular_bytes=regular_bytes, link_exclusions=ignored_links,
                first_guard_error=first_guard_error, complete=not blocked)
print(json.dumps({key:audit(Path(value)) for key,value in zip(('generated','physicalai_raw'),sys.argv[1:],strict=True)},ensure_ascii=True))
'@
$resultJson = $probe | & $python -B - $scope.generated $scope.physicalai_raw
if ($LASTEXITCODE -ne 0) { throw "Read-only budget probe failed with exit $LASTEXITCODE." }
$results = $resultJson | ConvertFrom-Json -AsHashtable
foreach ($tree in $results.Values) {
    foreach ($entry in $tree.blocked) {
        try {
            $acl = Get-Acl -LiteralPath $entry.path -ErrorAction Stop
            $entry.owner = $acl.Owner
            $entry.inheritance_protected = $acl.AreAccessRulesProtected
            $entry.rules = @($acl.Access | ForEach-Object {
                [ordered]@{identity=$_.IdentityReference.Value; rights=$_.FileSystemRights.ToString()
                    type=$_.AccessControlType.ToString(); inherited=$_.IsInherited}
            })
        } catch {
            $entry.owner = $null
            $entry.acl_read_error = $_.Exception.Message
        }
    }
}
$principal = [Security.Principal.WindowsIdentity]::GetCurrent()
$result = [ordered]@{
    asset_class = 'real'
    executor = '/root/front'
    principal = $principal.Name
    principal_sid = $principal.User.Value
    canonical_root = $root
    scopes = $results
    test_dependency = 'PhysicalAI detection fixture publication uses authority.directory_bytes/disk_budget.'
    diagnostic_only = $true
}
$json = $result | ConvertTo-Json -Depth 14
$stream = [IO.File]::Open($outPath, [IO.FileMode]::CreateNew)
try {
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($false))
    try { $writer.WriteLine($json) } finally { $writer.Dispose() }
} finally { $stream.Dispose() }
foreach ($name in $results.Keys) {
    Write-Output "$name : $($results[$name].blocked.Count) blocked paths"
}
