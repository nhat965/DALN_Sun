@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "ROOT=%~dp0.."
if defined SMARTSTORE_SPATIAL_WORKSPACE set "ROOT=%SMARTSTORE_SPATIAL_WORKSPACE%"
if not exist "%ROOT%\scripts\spatial.mjs" (
  echo Thiếu SmartStore Spatial v1. Kiểm tra SMARTSTORE_SPATIAL_WORKSPACE.
  goto :fail
)
where.exe node >nul 2>nul || goto :runtime
pushd "%ROOT%" || goto :fail
if /i "%~1"=="--check" (
  node scripts\spatial.mjs doctor
) else (
  node scripts\spatial.mjs dev --open
)
if errorlevel 1 (
  popd
  goto :fail
)
popd
exit /b 0
:runtime
echo Cần Node.js 24 hoặc mới hơn.
:fail
if /i not "%~1"=="--check" pause
exit /b 1
