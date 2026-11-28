@echo off
title oxlyc dependency repair
set "ROOT=%~dp0"
set "APP=%ROOT%oxlyc"

if not exist "%APP%\package.json" (
  echo [ERROR] app dir not found: %APP%
  pause
  exit /b 1
)

cd /d "%APP%"
echo ==========================================================
echo  oxlyc dependency repair
echo  target: %CD%
echo ==========================================================
echo.

echo [1/3] pnpm install --prefer-offline ...
call pnpm install --prefer-offline
if errorlevel 1 (
  echo.
  echo [1/3] retry via npmmirror registry ...
  call pnpm install --registry=https://registry.npmmirror.com
)

echo.
echo [2/3] verify key modules ...
node -e "const fs=require('fs');const m=['yaml','vite','tailwindcss','vitest','@vitejs/plugin-react','electron'];const bad=m.filter(x=>!fs.existsSync('node_modules/'+x));if(bad.length){console.log('MISSING: '+bad.join(', '));process.exit(1)}console.log('all key modules OK')"
if errorlevel 1 (
  echo.
  echo ==========================================================
  echo  FAILED - dependencies are still incomplete.
  echo  If it looks network related, check the v2rayN proxy.
  echo ==========================================================
  pause
  exit /b 1
)

echo.
echo [3/3] cleanup temp files created during diagnosis ...
del /f /q "%APP%\__writetest.txt" 2>nul
del /f /q "%APP%\node_modules\.pnpm\postcss-load-config@6.0.1_j_9ce22d08db7c77304ef8a711bc534d9d\node_modules\postcss-load-config\node_modules\.bin\__probe2.txt" 2>nul
del /f /q "%USERPROFILE%\oxlyc_diag.txt" 2>nul
del /f /q "%USERPROFILE%\oxlyc_diag2.txt" 2>nul
del /f /q "%USERPROFILE%\oxlyc_diag3.txt" 2>nul
del /f /q "%USERPROFILE%\oxlyc_diag4.txt" 2>nul
del /f /q "%ROOT%fix-deps.bat" 2>nul

echo.
echo ==========================================================
echo  DONE - dependencies repaired.
echo  Now double-click the oxlyc launcher again.
echo ==========================================================
pause
exit /b 0
