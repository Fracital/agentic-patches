@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [apply-patches] ERROR: Node.js is required on PATH.
  exit /b 1
)

echo [apply-patches] Running unified Agentic Patches setup...
node "%~dp0bin\agentic-patches.mjs" apply %*
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
  echo [apply-patches] Done. Everything is set up and ready.
  echo [apply-patches] To inspect status: node "%~dp0bin\agentic-patches.mjs" status
  echo [apply-patches] To undo setup:     node "%~dp0bin\agentic-patches.mjs" apply --rollback
) else (
  echo [apply-patches] Failed with exit code %EXIT_CODE%.
)

if "%~1"=="" pause
exit /b %EXIT_CODE%
