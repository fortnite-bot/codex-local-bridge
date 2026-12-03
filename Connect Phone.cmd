@powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Connect-Phone.ps1" %*
@if errorlevel 1 pause
