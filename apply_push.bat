@echo off
setlocal DisableDelayedExpansion

rem Usage: apply_push.bat "file.patch" "commit message"
rem You can also double-click it, or drag a patch file onto it.

rem Detect a double-click or drag-and-drop, so the window can stay open.
set "KEEP_OPEN="
setlocal EnableDelayedExpansion
set "CALLER=!cmdcmdline!"
if not "!CALLER:%~nx0=!"=="!CALLER!" (endlocal & set "KEEP_OPEN=1") else endlocal

rem When launched from Explorer, work in the folder that holds this script.
if defined KEEP_OPEN cd /d "%~dp0"

set "RC=1"
if not "%~3"=="" goto :usage

set "PATCH=%~1"
set "MSG=%~2"

if not defined PATCH set /p "PATCH=Patch file: "
if not defined PATCH goto :usage
if not defined MSG set /p "MSG=Commit message: "
if not defined MSG goto :usage

set "PATCH=%PATCH:"=%"
set "MSG=%MSG:"=%"
if not defined PATCH goto :usage
if not defined MSG goto :usage

for %%I in ("%PATCH%") do set "PATCH=%%~fI"
if not exist "%PATCH%" (
    echo ERROR: Patch file not found: "%PATCH%"
    goto :end
)

where git >nul 2>&1 || (
    echo ERROR: Git is not installed or not in PATH.
    goto :end
)

set "ROOT="
for /f "delims=" %%I in ('git rev-parse --show-toplevel 2^>nul') do set "ROOT=%%I"
if not defined ROOT (
    echo ERROR: Run this inside a git repository.
    goto :end
)
cd /d "%ROOT%" || (
    echo ERROR: Cannot open the repository folder.
    goto :end
)

set "BRANCH="
for /f "delims=" %%I in ('git branch --show-current') do set "BRANCH=%%I"
if not "%BRANCH%"=="main" (
    echo ERROR: You are not on the main branch.
    goto :end
)

git diff --cached --quiet || (
    echo ERROR: You already have staged changes. Commit or unstage them first.
    goto :end
)

echo Checking origin/main...
git fetch origin main || (
    echo ERROR: Could not fetch from origin. Nothing was changed.
    goto :end
)
git merge-base --is-ancestor origin/main HEAD || (
    echo ERROR: origin/main has commits you do not have. Run "git pull" first.
    goto :end
)

echo Applying patch and staging its changes...
git apply --index "%PATCH%" || (
    echo ERROR: Patch did not apply. Nothing was changed or deleted.
    goto :end
)

echo Committing...
git commit -m "%MSG%" || (
    echo ERROR: Commit failed. The changes are still staged. The patch was kept.
    goto :end
)

echo Pushing to main...
git push origin main || (
    echo ERROR: Push failed. Your commit is saved locally. The patch was kept.
    echo Retry with: git push origin main
    goto :end
)

echo Deleting patch file...
del "%PATCH%"
if exist "%PATCH%" echo WARNING: Could not delete "%PATCH%"

set "RC=0"
echo Done.
goto :end

:usage
echo Usage: %~nx0 "file.patch" "commit message"

:end
if not defined KEEP_OPEN exit /b %RC%
echo.
echo This window will stay open. Type exit to close it.
cmd /k
