Doblarr for Windows (portable)
==============================

1. Unzip this folder anywhere you can write to (not Program Files).
2. Double-click Doblarr.bat. Your browser opens http://127.0.0.1:6363. The window shows the API key
   the web UI asks for on the first run.
3. Close the window to stop it.

Your settings (config.yaml) and data (work) are in the "config" folder here. To update, unzip the new
version into a new folder and copy "config" across.

Other commands, from a Command Prompt in this folder (file paths must be absolute: commands run
inside the "config" folder):
  Doblarr.bat --help     every command
  Doblarr.bat check      what is configured and reachable

The "python" folder is an embedded Python with Doblarr installed; "ffmpeg" holds ffmpeg and ffprobe
(a GPL build from https://github.com/BtbN/FFmpeg-Builds, its license is in ffmpeg\LICENSE.txt).

https://github.com/jhd3197/Doblarr
