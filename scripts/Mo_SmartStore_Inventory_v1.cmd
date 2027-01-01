@echo off
setlocal
chcp 65001 >nul
set "ROOT=%~dp0.."
if defined SMARTSTORE_INVENTORY_WORKSPACE set "ROOT=%SMARTSTORE_INVENTORY_WORKSPACE%"
if not exist "%ROOT%\scripts\inventory.mjs" set "ROOT=D:\SmartStore_Worktrees\inventory-digital-twin-v1"
if not exist "%ROOT%\scripts\inventory.mjs" (
  echo Khong tim thay workspace. Chon SMARTSTORE_INVENTORY_WORKSPACE.
  goto :fail
)
cd /d "%ROOT%" || goto :fail
where.exe node >nul 2>nul || goto :runtime
where.exe npm >nul 2>nul || goto :runtime
node scripts\inventory.mjs dev --open
if errorlevel 1 goto :fail
exit /b 0
:runtime
echo Can cai Node.js 24 va npm.
:fail
pause
exit /b 1
