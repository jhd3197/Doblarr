@echo off
rem Doblarr, portable: everything it needs is in this folder.
rem Doblarr reads config.yaml from the current directory and keeps its data in
rem .\work, so run it from the "config" folder next to this file.
setlocal
set "HERE=%~dp0"
set "PATH=%HERE%ffmpeg;%PATH%"
if not exist "%HERE%config" mkdir "%HERE%config"
cd /d "%HERE%config"
if "%~1"=="" goto serve
"%HERE%python\python.exe" -I -m doblarr %*
exit /b %ERRORLEVEL%
:serve
echo Doblarr is starting on http://127.0.0.1:6363 (close this window to stop it).
start "" /b cmd /c "timeout /t 5 /nobreak >nul & start http://127.0.0.1:6363"
"%HERE%python\python.exe" -I -m doblarr serve
echo.
echo Doblarr stopped.
pause
