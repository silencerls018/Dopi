@echo off
rem Dopi one-click launcher (Windows)
rem Double-click this file to install missing deps and start the app.
chcp 65001 >nul
title Dopi launcher
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0启动-Dopi.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" goto :eof
echo.
if "%EXIT_CODE%"=="-805306369" (
  echo [Dopi] 程序无响应后已终止（退出码 %EXIT_CODE%）。请重新打开 Dopi，检查最近的编辑是否已保存。
) else (
  echo [Dopi] 未能正常启动或运行（退出码 %EXIT_CODE%）。请查看上方提示。
)
pause >nul
exit /b %EXIT_CODE%
