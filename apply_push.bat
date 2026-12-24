@echo off
setlocal DisableDelayedExpansion

rem Usage: apply_push.bat "file.patch" "commit message"

if not "%~3"=="" goto :usage

set "PATCH=%~1"
set "MSG=%~2"

if not defined PATCH set /p "PATCH=Patch file: "
if not defined MSG set /p "MSG=Commit message: "
if not defined PATCH goto :usage
if not defined MSG goto :usage

set "PATCH=%PATCH:"=%"
set "MSG=%MSG:"=%"

for %%I in ("%PATCH%") do set "PATCH=%%~fI"
if not exist "%PATCH%" (echo ERROR: Patch file not found. & exit /b 1)

set "ROOT="
for /f "delims=" %%I in ('git rev-parse --show-toplevel 2^>nul') do set "ROOT=%%I"
if not defined ROOT (echo ERROR: Run this inside a git repository. & exit /b 1)
cd /d "%ROOT%"

set "BRANCH="
for /f "delims=" %%I in ('git branch --show-current') do set "BRANCH=%%I"
if not "%BRANCH%"=="main" (echo ERROR: You are not on the main branch. & exit /b 1)

git diff --cached --quiet || (echo ERROR: You already have staged changes. Commit or unstage them first. & exit /b 1)

echo Applying patch and staging its changes...
git apply --index "%PATCH%" || (echo ERROR: Patch did not apply. Nothing was changed or deleted. & exit /b 1)

echo Deleting patch file...
del "%PATCH%"

echo Committing...
git commit -m "%MSG%" || (echo ERROR: Commit failed. The changes are still staged. & exit /b 1)

echo Pushing to main...
git push origin main || (echo ERROR: Push failed. Your commit is saved locally. & exit /b 1)

echo Done.
exit /b 0

:usage
echo Usage: %~nx0 "file.patch" "commit message"
exit /b 1
