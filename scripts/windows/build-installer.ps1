<#
.SYNOPSIS
  Wrap a portable Windows tree in an Inno Setup installer.
#>
param(
    [Parameter(Mandatory)][string]$SourceDir,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$AppName,
    [string]$AppBranch = "main",
    [string]$Out = "",
    [string]$AppId = "{7e4d19c8-3a6a-4e2b-9c1f-2b8a0d4e6f31}",
    # The reusable workflow always passes "Marcarr.bat" (Marcarr's default, not
    # an override), so that value and an empty one both mean "<AppName>.bat".
    [string]$Launcher = "",
    [string]$Iss = ""
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Iss) { $Iss = Join-Path $here "installer.iss" }
$SourceDir = (Resolve-Path $SourceDir).Path
if (-not $Launcher -or $Launcher -eq "Marcarr.bat") { $Launcher = "$AppName.bat" }
if (-not (Test-Path (Join-Path $SourceDir $Launcher))) { throw "launcher $Launcher is not in $SourceDir" }
if (-not $Out) { $Out = Split-Path $SourceDir -Parent }
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path

$iscc = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles}\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup (ISCC.exe) is not installed" }

$defines = @(
    "/DAppName=$AppName",
    "/DAppVersion=$Version",
    "/DAppBranch=$AppBranch",
    "/DSourceDir=$SourceDir",
    "/DOutputDir=$Out",
    "/DAppId={{$($AppId.TrimStart('{'))}",
    "/DLauncher=$Launcher"
)
& $iscc $defines $Iss
if ($LASTEXITCODE) { throw "ISCC failed" }

$stem = "$AppName.$AppBranch.$Version.win-x64-installer"
$exe = Join-Path $Out "$stem.exe"
if (-not (Test-Path $exe)) { throw "expected installer $exe" }
$hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
# LF-only, no BOM: the release job checks these with sha256sum on Linux.
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $Out) "$stem.exe.sha256"), "$hash  $stem.exe`n", [System.Text.Encoding]::ASCII)
Write-Host "Built $exe ($([math]::Round((Get-Item $exe).Length / 1MB)) MB)"
