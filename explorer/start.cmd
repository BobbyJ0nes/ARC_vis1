@echo off
cd /d "%~dp0"
echo ARC / Fieldnotes
echo Open http://127.0.0.1:8765 in your browser.
echo Close this window or press Ctrl+C to stop the server.
python server.py
pause
