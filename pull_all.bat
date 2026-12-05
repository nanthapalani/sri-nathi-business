@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Sri Nathi Enterprise - Pull All Repositories & Sync IIS
color 0A

set "GIT_TERMINAL_PROMPT=0"
set "NO_PAUSE=0"
if /I "%~1"=="--nopause" set "NO_PAUSE=1"
if /I "%~2"=="--nopause" set "NO_PAUSE=1"

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not exist "C:\SriNathi\logs" mkdir "C:\SriNathi\logs" >nul 2>&1
set "LOG_FILE=C:\SriNathi\logs\pull_all.log"

echo ============================================================
echo   Sri Nathi Enterprise - Unified Git Pull ^& IIS Sync
echo ============================================================
echo [%DATE% %TIME%] === Unified pull_all.bat started from %SCRIPT_DIR% ===>>"%LOG_FILE%"

set "BACKEND_URL=https://github.com/nanthapalani/sri-nathi-backend.git"
set "SALES_URL=https://github.com/nanthapalani/sri-nathi-operations.git"
set "BIZ_URL=https://github.com/nanthapalani/sri-nathi-business.git"

REM --- 1. Discover IIS PhysicalPaths dynamically ---
set "IIS_SALES_PATH="
set "IIS_BIZ_PATH="
set "IIS_TMP=%TEMP%\sn_iis_paths_%RANDOM%.txt"
echo.
echo [1/5] Inspecting IIS sites...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Import-Module WebAdministration -ErrorAction SilentlyContinue; if (Get-Command Get-Website -ErrorAction SilentlyContinue) { Get-Website | ForEach-Object { $p=[Environment]::ExpandEnvironmentVariables($_.PhysicalPath).TrimEnd('\'); $n=$_.Name.ToLower(); $b=($_.Bindings.Collection.bindingInformation -join ';').ToLower(); if ($n.Contains('sales') -or $n.Contains('operations') -or $b.Contains('web.srinathi.in')) { 'SALES|' + $p } elseif ($n.Contains('business') -or $b.Contains('business') -or $b.Contains('console')) { 'BIZ|' + $p } } }" > "%IIS_TMP%" 2>nul
if exist "%IIS_TMP%" (
    for /f "usebackq tokens=1,* delims=|" %%A in ("%IIS_TMP%") do (
        if /I "%%A"=="SALES" set "IIS_SALES_PATH=%%B"
        if /I "%%A"=="BIZ" set "IIS_BIZ_PATH=%%B"
    )
    del "%IIS_TMP%" >nul 2>&1
)
if defined IIS_SALES_PATH echo   IIS Sales Path    : !IIS_SALES_PATH!
if defined IIS_BIZ_PATH   echo   IIS Business Path : !IIS_BIZ_PATH!

REM --- 2. Resolve & Pull Backend ---
echo.
echo [2/5] Updating Backend (sri-nathi-backend)...
set "BACKEND_DIR="
call :DETECT_IF_URL "%SCRIPT_DIR%" "sri-nathi-backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "C:\SriNathi\backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "C:\sri-nathi-backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "C:\inetpub\wwwroot\sri-nathi-backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "C:\SriNathi" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "%SCRIPT_DIR%\..\sri-nathi-backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "%USERPROFILE%\Desktop\sri-nathi-backend" BACKEND_DIR
if not defined BACKEND_DIR call :FIND_GIT "%USERPROFILE%\Desktop\sri-nathi\split_repositories\sri-nathi-backend" BACKEND_DIR

if defined BACKEND_DIR (
    call :PULL_REPO "!BACKEND_DIR!" "Backend" "%BACKEND_URL%" "safe"
) else (
    echo   [NOTICE] Backend repository not found at standard paths.
)

REM --- 3. Resolve, Pull & Mirror Sales Portal ---
echo.
echo [3/5] Updating Sales Portal (sri-nathi-operations / sri-nathi-sales)...
set "SALES_DIR="
if defined IIS_SALES_PATH call :FIND_GIT "!IIS_SALES_PATH!" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\inetpub\wwwroot\sri-nathi-sales" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\sri-nathi-sales" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\SriNathi\sales" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\inetpub\wwwroot\sales" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "%SCRIPT_DIR%\..\sri-nathi-sales" SALES_DIR
if not defined SALES_DIR call :DETECT_IF_URL "%SCRIPT_DIR%" "sri-nathi-operations" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\inetpub\wwwroot\sri-nathi-operations" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\sri-nathi-operations" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "C:\SriNathi\operations" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "%SCRIPT_DIR%\..\sri-nathi-operations" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "%USERPROFILE%\Desktop\sri-nathi-sales" SALES_DIR
if not defined SALES_DIR call :FIND_GIT "%USERPROFILE%\Desktop\sri-nathi-operations" SALES_DIR

if not defined SALES_DIR (
    set "SALES_DIR=C:\inetpub\wwwroot\sri-nathi-sales"
    echo   [INFO] Cloning Sales Portal repository into !SALES_DIR!...
    git clone "%SALES_URL%" "!SALES_DIR!"
)

call :PULL_REPO "!SALES_DIR!" "Sales Portal" "%SALES_URL%" "hard"

REM Mirror Sales Portal assets to C:\inetpub\wwwroot and IIS_SALES_PATH if distinct
call :MIRROR_DIR "!SALES_DIR!" "C:\inetpub\wwwroot"
if defined IIS_SALES_PATH (
    call :MIRROR_DIR "!SALES_DIR!" "!IIS_SALES_PATH!"
)

REM --- 4. Resolve & Pull Business Console ---
echo.
echo [4/5] Updating Business Console (sri-nathi-business)...
set "BIZ_DIR="
if defined IIS_BIZ_PATH call :FIND_GIT "!IIS_BIZ_PATH!" BIZ_DIR
if not defined BIZ_DIR call :DETECT_IF_URL "%SCRIPT_DIR%" "sri-nathi-business" BIZ_DIR
if not defined BIZ_DIR call :FIND_GIT "C:\inetpub\wwwroot\sri-nathi-business" BIZ_DIR
if not defined BIZ_DIR call :FIND_GIT "C:\sri-nathi-business" BIZ_DIR
if not defined BIZ_DIR call :FIND_GIT "C:\SriNathi\business" BIZ_DIR
if not defined BIZ_DIR call :FIND_GIT "%SCRIPT_DIR%\..\sri-nathi-business" BIZ_DIR
if not defined BIZ_DIR call :FIND_GIT "%USERPROFILE%\Desktop\sri-nathi-business" BIZ_DIR

if defined BIZ_DIR (
    call :PULL_REPO "!BIZ_DIR!" "Business Console" "%BIZ_URL%" "hard"
    if defined IIS_BIZ_PATH (
        call :MIRROR_DIR "!BIZ_DIR!" "!IIS_BIZ_PATH!"
    ) else (
        icacls "!BIZ_DIR!" /grant "IIS_IUSRS":(OI)(CI)F /T >nul 2>&1
    )
) else (
    echo   [NOTICE] Business Console repository not found at standard paths.
)

REM --- 5. Scan for any additional .git folders with valid GitHub remotes ---
echo.
echo [5/5] Checking additional repository folders ^& restarting services...
for %%R in ("C:\inetpub\wwwroot" "C:\SriNathi" "C:\sri-nathi" "C:\sri-nathi\split_repositories" "%SCRIPT_DIR%\..") do (
    if exist "%%~R" (
        for /d %%D in ("%%~R\*") do (
            set "CUR=%%~fD"
            if exist "!CUR!\.git" (
                set "ALREADY=0"
                if /I "!CUR!"=="!BACKEND_DIR!" set "ALREADY=1"
                if /I "!CUR!"=="!SALES_DIR!"   set "ALREADY=1"
                if /I "!CUR!"=="!BIZ_DIR!"     set "ALREADY=1"
                if "!ALREADY!"=="0" (
                    set "REM_URL="
                    for /f "usebackq delims=" %%U in (`git -C "!CUR!" remote get-url origin 2^>nul`) do set "REM_URL=%%U"
                    if defined REM_URL (
                        git -C "!CUR!" ls-remote --exit-code origin HEAD >nul 2>&1
                        if !ERRORLEVEL! EQU 0 (
                            call :PULL_REPO "!CUR!" "%%~nxD" "!REM_URL!" "safe"
                        ) else (
                            echo   [SKIP] %%~nxD ^(!CUR!^) - local-only ^(no reachable GitHub remote^)
                        )
                    )
                )
            )
        )
    )
)

REM --- Restart Backend Windows Service & Recycle IIS ---
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { if (Get-Service SriNathiBackend -ErrorAction SilentlyContinue) { Restart-Service SriNathiBackend -Force; exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    echo   [OK] Windows Service SriNathiBackend restarted.
) else if exist "C:\nssm\nssm.exe" (
    "C:\nssm\nssm.exe" restart SriNathiBackend
) else (
    where nssm >nul 2>&1
    if !ERRORLEVEL! EQU 0 (
        nssm restart SriNathiBackend
    ) else (
        echo   [NOTICE] Restart your start_backend.bat console window manually if not running as a service.
    )
)

iisreset /noforce >nul 2>&1
if !ERRORLEVEL! EQU 0 (
    echo   [OK] IIS recycled successfully.
) else (
    echo   [NOTICE] iisreset returned non-zero ^(run as Administrator if IIS permissions failed^).
)

echo.
echo ============================================================
echo   Unified Update Summary
echo ============================================================
if defined BACKEND_DIR echo   Backend  : !BACKEND_DIR!
if defined SALES_DIR   echo   Sales    : !SALES_DIR!
if exist "C:\inetpub\wwwroot\sales.html" (
    echo   IIS Root : C:\inetpub\wwwroot\sales.html READY
) else (
    echo   IIS Root : C:\inetpub\wwwroot\sales.html MISSING - run as Administrator
)
if defined BIZ_DIR     echo   Business : !BIZ_DIR!
echo   Log File : %LOG_FILE%
echo ============================================================

if "%NO_PAUSE%"=="0" pause
exit /b 0

REM ===================== SUBROUTINES =====================

:FIND_GIT
set "%~2="
if exist "%~1\.git" (
    for %%I in ("%~1") do set "%~2=%%~fI"
)
exit /b 0

:DETECT_IF_URL
set "%~3="
if not exist "%~1\.git" exit /b 0
set "U="
for /f "usebackq delims=" %%X in (`git -C "%~1" remote get-url origin 2^>nul`) do set "U=%%X"
echo !U! | findstr /I "%~2" >nul
if !ERRORLEVEL! EQU 0 (
    for %%I in ("%~1") do set "%~3=%%~fI"
)
exit /b 0

:PULL_REPO
set "R_DIR=%~1"
set "R_NAME=%~2"
set "R_URL=%~3"
set "R_MODE=%~4"
if not exist "%R_DIR%\.git" exit /b 1
echo   -^> Syncing %R_NAME% at %R_DIR%...
if not "%R_URL%"=="" git -C "%R_DIR%" remote set-url origin "%R_URL%" >nul 2>&1
git -C "%R_DIR%" fetch origin main
if /I "%R_MODE%"=="hard" (
    git -C "%R_DIR%" reset --hard origin/main
) else (
    git -C "%R_DIR%" pull --ff-only origin main
)
if !ERRORLEVEL! NEQ 0 (
    echo      [WARN] Pull had non-zero exit code on %R_NAME% ^(%R_DIR%^).
    echo [%DATE% %TIME%] [WARN] %R_NAME% (%R_DIR%) failed to fast-forward.>>"%LOG_FILE%"
    exit /b 1
)
set "R_COMMIT="
for /f "usebackq delims=" %%C in (`git -C "%R_DIR%" log -1 --oneline 2^>nul`) do set "R_COMMIT=%%C"
echo      [OK] %R_NAME% : !R_COMMIT!
echo [%DATE% %TIME%] [OK] %R_NAME% (%R_DIR%) -> !R_COMMIT!>>"%LOG_FILE%"
exit /b 0

:MIRROR_DIR
set "SRC=%~1"
set "DST=%~2"
if "%SRC%"=="" exit /b 0
if "%DST%"=="" exit /b 0
if /I "%SRC%"=="%DST%" exit /b 0
if not exist "%SRC%" exit /b 0
if not exist "%DST%" mkdir "%DST%" >nul 2>&1
echo   -^> Mirroring %SRC% to %DST%...
robocopy "%SRC%" "%DST%" /E /XD .git /R:1 /W:1 >nul
if !ERRORLEVEL! LSS 8 (
    icacls "%DST%" /grant "IIS_IUSRS":(OI)(CI)F /T >nul 2>&1
    echo      [OK] Mirrored to %DST%
    echo [%DATE% %TIME%] [MIRROR OK] %SRC% -> %DST%>>"%LOG_FILE%"
) else (
    echo      [ERROR] robocopy failed copying %SRC% to %DST% ^(code !ERRORLEVEL!^)
    echo [%DATE% %TIME%] [MIRROR ERR !ERRORLEVEL!] %SRC% -> %DST%>>"%LOG_FILE%"
)
exit /b 0
