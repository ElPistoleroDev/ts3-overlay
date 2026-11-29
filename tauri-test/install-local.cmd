@echo off
rem Installs the Tauri build on this PC the way the Electron updater will: silently, then it starts itself.
set L=%~dp0install-log.txt
echo start %date% %time% > "%L%"
taskkill /f /im ts3-overlay-tauri-test.exe >nul 2>&1
if exist "%LOCALAPPDATA%\TS3 Overlay Tauri Test\uninstall.exe" (
  "%LOCALAPPDATA%\TS3 Overlay Tauri Test\uninstall.exe" /S
  echo removed old prototype >> "%L%"
)
rem the newest installer built
for /f "delims=" %%i in ('dir /b /o:d "%~dp0src-tauri\target\release\bundle\nsis\*-setup.exe"') do set SETUP=%%i
echo installing %SETUP% >> "%L%"
"%~dp0src-tauri\target\release\bundle\nsis\%SETUP%" /S --updated --force-run
echo installer exit code %errorlevel% >> "%L%"
timeout /t 8 >nul
if exist "%LOCALAPPDATA%\Programs\ts3-overlay" (echo electron folder still there >> "%L%") else (echo electron removed >> "%L%")
if exist "%LOCALAPPDATA%\TS3 Overlay\TS3 Overlay.exe" (echo tauri installed >> "%L%") else (echo tauri NOT installed >> "%L%")
tasklist /fi "imagename eq TS3 Overlay.exe" /fo csv /nh >> "%L%"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup')+'\TS3 Overlay.lnk'); 'startup shortcut -> ' + $s.TargetPath + ' ' + $s.Arguments" >> "%L%"
echo done %date% %time% >> "%L%"
