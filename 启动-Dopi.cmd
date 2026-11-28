@echo off
rem Dopi one-click launcher (Windows)
rem Double-click this file to install missing deps and start the app.
chcp 65001 >nul
title Dopi launcher
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0启动-Dopi.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" goto :eof
echo.
echo [Dopi] Launch failed (exit code %EXIT_CODE%). See the red log above.
pause >nul
