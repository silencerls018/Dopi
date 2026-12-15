@echo off
chcp 65001 >nul
call "%~dp0启动-Dopi.cmd" --prepare-only
exit /b %ERRORLEVEL%
