@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel% equ 0 (
  py -3 launch.py
) else (
  python launch.py
)
if errorlevel 1 (
  echo.
  echo Install Python 3 from python.org, then run start.cmd again.
  pause
)
