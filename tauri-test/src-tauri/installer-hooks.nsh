; Taking over from the Electron build of TS3 Overlay, so this installer works as an ordinary update for people who
; have it (its updater downloads this and runs it as: <installer> /S --updated --force-run).
; Settings, licence and logs are in %APPDATA%\ts3-overlay and are shared by both builds, so nothing is moved.
!include FileFunc.nsh

!macro NSIS_HOOK_PREINSTALL
  ; Close it (the Electron one is called the same, and so is this one)
  nsExec::Exec 'taskkill /f /im "TS3 Overlay.exe"'
  Sleep 800
  ; Remove the Electron install, waiting for it (_?= runs its uninstaller in place). Its uninstaller leaves the
  ; settings folder alone (deleteAppDataOnUninstall is off).
  IfFileExists "$LOCALAPPDATA\Programs\ts3-overlay\Uninstall TS3 Overlay.exe" 0 tso_no_electron
    ExecWait '"$LOCALAPPDATA\Programs\ts3-overlay\Uninstall TS3 Overlay.exe" /S _?=$LOCALAPPDATA\Programs\ts3-overlay'
    RMDir /r "$LOCALAPPDATA\Programs\ts3-overlay"
  tso_no_electron:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; "Start with Windows" is a shortcut in the Startup folder; if it's there, point it at this install straight away
  IfFileExists "$SMSTARTUP\TS3 Overlay.lnk" 0 tso_no_startup
    CreateShortcut "$SMSTARTUP\TS3 Overlay.lnk" "$INSTDIR\TS3 Overlay.exe" "--autostart" "$INSTDIR\TS3 Overlay.exe" 0 SW_SHOWNORMAL "" "TS3 Overlay"
  tso_no_startup:
  ; Installed by the app's updater: start it again
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--force-run" $R1
  IfErrors tso_no_run 0
    Exec '"$INSTDIR\TS3 Overlay.exe"'
  tso_no_run:
!macroend
