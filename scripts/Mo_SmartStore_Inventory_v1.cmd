@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "ROOT=%~dp0.."
if defined SMARTSTORE_INVENTORY_WORKSPACE set "ROOT=%SMARTSTORE_INVENTORY_WORKSPACE%"
if not exist "%ROOT%\scripts\inventory.mjs" (
  echo Không tìm thấy workspace. Đặt SMARTSTORE_INVENTORY_WORKSPACE tới thư mục chứa package.json.
  goto :fail
)
where.exe node >nul 2>nul || goto :runtime
where.exe npm >nul 2>nul || goto :runtime
pushd "%ROOT%" || goto :fail
if /i "%~1"=="--check" (
  node scripts\inventory.mjs doctor
) else (
  node scripts\inventory.mjs dev --open
)
if errorlevel 1 (
  popd
  goto :fail
)
popd
exit /b 0
:runtime
echo Cần cài Node.js 24 và npm.
:fail
if /i not "%~1"=="--check" pause
exit /b 1
