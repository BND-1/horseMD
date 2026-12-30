# The built installer, run as an update runs it (user reports 2026-12-30: a
# HorseMD in C:\Program Files\HorseMD was updated into C:\Program; build/installer.nsh).
# Installs for all users, updates, updates a copy that had gone astray, removes
# it all again. For a computer without that program on it.
param([Parameter(Mandatory)][string]$Installer, [string]$Name = 'HorseMD')
$ErrorActionPreference = 'Stop'
$home_ = "$env:ProgramFiles\$Name"
if ((Test-Path C:\Program) -or (Test-Path $home_)) { throw "C:\Program or $home_ is there already: not touched" }
$Installer = (Resolve-Path $Installer).Path

function Start-Verbatim($file, $arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $file; $info.Arguments = $arguments; $info.UseShellExecute = $false
  $process = [Diagnostics.Process]::Start($info)
  if (-not $process.WaitForExit(180000)) { $process.Kill(); throw "still running: $arguments" }
}
function Assert-Place($what) {
  if (-not (Test-Path "$home_\$Name.exe")) { throw "${what}: not in $home_" }
  if (Test-Path C:\Program) { throw "${what}: C:\Program was made: $((Get-ChildItem C:\Program).Name -join ', ')" }
  Write-Output "ok   $what"
}
try {
  Start-Verbatim $Installer '/S /allusers'
  Assert-Place 'installed for all users'
  Start-Verbatim $Installer "--updated /S /D=$home_"
  Assert-Place 'updated in its folder'
  Start-Verbatim $Installer '--updated /S /D=C:\Program'
  Assert-Place 'an update from C:\Program goes back'
} finally {
  foreach ($folder in $home_, 'C:\Program') {
    if (Test-Path "$folder\Uninstall $Name.exe") { Start-Process "$folder\Uninstall $Name.exe" '/S /allusers' -Wait; Start-Sleep 5 }
  }
}
if (Test-Path $home_) { throw "uninstalled: $home_ is still there: $((Get-ChildItem $home_).Name -join ', ')" }
Write-Output 'ok   uninstalled'
Write-Output 'PASS Windows installer: stays in a folder with a blank in its name'
