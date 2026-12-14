@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto setup_required
if not exist "dist\conversation.js" goto setup_required
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0." --conversation
exit /b

:setup_required
echo Run setup.ps1 before launching Ren AI Avatar Conversation.
pause
exit /b 1
