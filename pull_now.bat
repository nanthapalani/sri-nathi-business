@echo off
if exist "%~dp0pull_all.bat" (
    call "%~dp0pull_all.bat" %*
    exit /b %ERRORLEVEL%
)
echo [ERROR] pull_all.bat not found next to pull_now.bat.
pause
exit /b 1
