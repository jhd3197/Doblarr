<#
.SYNOPSIS
  Check a built portable bundle: it runs, imports its dependencies, finds ffmpeg and, started with
  no config in an empty folder, answers /api/health (no API key needed) and serves the UI.
#>
param([Parameter(Mandatory)][string]$Root, [int]$Port = 6364)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path $Root).Path
$py = Join-Path $Root "python\python.exe"
if (-not (Test-Path (Join-Path $Root "Doblarr.bat"))) { throw "Doblarr.bat is not in the bundle" }
if (Test-Path (Join-Path $Root "Marcarr.bat")) { throw "Marcarr.bat must not ship in the Doblarr bundle" }
$env:PATH = "$Root\ffmpeg;$env:PATH"
# Doblarr reads config.yaml from, and writes ./work into, the current directory.
$work = Join-Path $env:TEMP "doblarr-smoke"
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $work | Out-Null

Push-Location $work
try {
    & $py -I -m doblarr --version
    if ($LASTEXITCODE) { throw "doblarr --version failed" }
    & $py -I -c "import doblarr, doblarr.server, prompture; print('imports ok')"
    if ($LASTEXITCODE) { throw "an import failed" }
} finally { Pop-Location }
& "$Root\ffmpeg\ffmpeg.exe" -version | Select-Object -First 1
if ($LASTEXITCODE) { throw "ffmpeg does not run" }
& "$Root\ffmpeg\ffprobe.exe" -version | Select-Object -First 1
if ($LASTEXITCODE) { throw "ffprobe does not run" }

$log = Join-Path $env:TEMP "doblarr-smoke.log"
$serve = @("-I", "-m", "doblarr", "serve", "--host", "127.0.0.1", "--port", $Port)
$proc = Start-Process $py -ArgumentList $serve -WorkingDirectory $work -PassThru `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err"
try {
    $health = $null
    for ($i = 0; $i -lt 60 -and -not $health; $i++) {
        Start-Sleep -Seconds 1
        if ($proc.HasExited) { throw "doblarr exited early (code $($proc.ExitCode))" }
        try { $health = Invoke-RestMethod "http://127.0.0.1:$Port/api/health" -TimeoutSec 3 } catch { }
    }
    if (-not $health) { throw "the API did not come up" }
    Write-Host "health: ok=$($health.ok) web_dir=$($health.web_dir)"
    $page = Invoke-WebRequest "http://127.0.0.1:$Port/" -UseBasicParsing
    if ($page.Content -notmatch 'id="root"') { throw "the web UI is not served" }
    Write-Host "smoke ok"
} finally {
    if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
    if (Test-Path "$log.err") { Get-Content "$log.err" -Tail 15 }
}
