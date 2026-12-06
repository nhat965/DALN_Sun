[CmdletBinding()]
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath 'D:\Đồ án liên ngành').Path
$generated = Join-Path $root 'reports\generated'
$python = Join-Path $root '.tools\python-embed\python.exe'
if (Test-Path -LiteralPath $Out) { throw 'Use a fresh evidence file.' }
$probe = @"
import json, os, sys
from pathlib import Path
root = Path(sys.argv[1])
denied = []
def retain(error):
    denied.append(dict(path=error.filename, winerror=getattr(error,'winerror',None), message=error.strerror))
for parent, dirs, files in os.walk(root,followlinks=False,onerror=retain):
    for entry in tuple(dirs):
        path = Path(parent,entry)
        try:
            if path.is_symlink() or path.is_junction():
                dirs.remove(entry)
        except OSError as exc:
            retain(exc)
    for entry in files:
        try:
            Path(parent,entry).lstat()
        except OSError as exc:
            retain(exc)
print(json.dumps(denied, ensure_ascii=True))
"@
$paths = @($probe | & $python -B - $generated | ConvertFrom-Json)
if ($LASTEXITCODE -ne 0) { throw "Canonical directory probe failed with code $LASTEXITCODE." }
$entries = foreach ($entry in $paths) {
 if ($null -eq $entry) { continue }
 $owner = $null
 $protected = $null
 $aclError = $null
 $rules = @()
 try {
   $acl = Get-Acl -LiteralPath $entry.path
   $owner = $acl.Owner
   $protected = $acl.AreAccessRulesProtected
   $rules = @($acl.Access | ForEach-Object {
     [ordered]@{identity=$_.IdentityReference.Value; rights=$_.FileSystemRights.ToString(); type=$_.AccessControlType.ToString(); inherited=$_.IsInherited}
   })
 } catch { $aclError = $_.Exception.Message }
 [ordered]@{path=$entry.path;winerror=$entry.winerror;message=$entry.message;owner=$owner;inheritance_protected=$protected;rules=$rules;acl_read_error=$aclError}
}
$result = [ordered]@{asset_class='real';principal=[Security.Principal.WindowsIdentity]::GetCurrent().Name;scope=$generated;denied=@($entries)}
$result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $Out -Encoding utf8
$result | ConvertTo-Json -Depth 8
