@echo off
setlocal enabledelayedexpansion

echo ============================================================================
echo PrintXpress Windows Desktop Agent — Environment & Installer Build Script
echo ============================================================================

cd /d "%~dp0.."

set "PYTHON_EXE=C:\printxpress\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
    echo [ERROR] Project Python environment not found: %PYTHON_EXE%
    exit /b 1
)

"%PYTHON_EXE%" -c "import sys, struct; assert sys.version_info >= (3, 12) and struct.calcsize('P') * 8 == 64, 'Need Python 3.12+ x64, got ' + sys.version + ' (' + str(struct.calcsize('P') * 8) + '-bit)'" || (
    echo [ERROR] Project Python must be Python 3.12+ 64-bit ^(x64^).
    exit /b 1
)

set "ISCC_EXE="
if exist "%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not defined ISCC_EXE if exist "C:\Users\duddu\AppData\Local\Programs\Inno Setup 7\ISCC.exe" set "ISCC_EXE=C:\Users\duddu\AppData\Local\Programs\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 7\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 7\ISCC.exe"
if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not defined ISCC_EXE (
    for /f "delims=" %%I in ('where ISCC.exe 2^>nul') do if not defined ISCC_EXE set "ISCC_EXE=%%I"
)
if not defined ISCC_EXE (
    echo [ERROR] Inno Setup 6 or 7 compiler ISCC.exe was not found.
    exit /b 1
)
if not exist "%ISCC_EXE%" (
    echo [ERROR] Inno Setup compiler path does not exist: %ISCC_EXE%
    exit /b 1
)

set "ISCC_VERSION_FILE=%TEMP%\printxpress-iscc-%RANDOM%.txt"
"%ISCC_EXE%" /? > "%ISCC_VERSION_FILE%" 2>&1
findstr /C:"Inno Setup 6" /C:"Inno Setup 7" "%ISCC_VERSION_FILE%" >nul
if errorlevel 1 (
    del /f /q "%ISCC_VERSION_FILE%" >nul 2>nul
    echo [ERROR] ISCC.exe is not recognized as Inno Setup 6 or 7: %ISCC_EXE%
    exit /b 1
)
del /f /q "%ISCC_VERSION_FILE%" >nul 2>nul

echo [INFO] Using project Python: %PYTHON_EXE%
echo [INFO] Using Inno Setup compiler: %ISCC_EXE%

if /I "%~1"=="--release" set "PX_REQUIRE_SIGNING=1"

echo [1/8] Installing required Python dependencies...
"%PYTHON_EXE%" -m pip install --upgrade pip
"%PYTHON_EXE%" -m pip install -r requirements.txt
if errorlevel 1 (
    echo [ERROR] Failed to install Python dependencies from requirements.txt.
    exit /b 1
)

echo [2/8] Running Windows 10/11 compatibility and dependency verification...
"%PYTHON_EXE%" diagnostics.py --check-env
if errorlevel 1 (
    echo [ERROR] Windows compatibility check reported missing required dependencies.
    exit /b 1
)

echo [3/8] Auditing installed physical Windows printers...
"%PYTHON_EXE%" diagnostics.py --hardware-audit

echo [4/8] Compiling PrintXpressNative.c with Crypt32 DPAPI & verifying binary match...
"%PYTHON_EXE%" installer\build_installer.py --require-native-compile
if errorlevel 1 (
    echo [ERROR] Failed to compile or verify PrintXpressTemplate.bin from PrintXpressNative.c.
    echo         Install MinGW-w64 ^(x86_64-w64-mingw32-gcc and windres^) so updated DPAPI binaries are never skipped.
    exit /b 1
)
"%PYTHON_EXE%" installer\build_installer.py --verify-only
if errorlevel 1 (
    echo [ERROR] Source-to-binary verification failed for PrintXpressTemplate.bin.
    exit /b 1
)

echo [5/8] Bundling standalone PrintXpressAgent.exe via PyInstaller...
set "EXTRA_DATA="
if exist "bin\SumatraPDF.exe" (
    echo [INFO] Bundling optional bin\SumatraPDF.exe engine...
    set "EXTRA_DATA=--add-data bin\SumatraPDF.exe;bin"
)

"%PYTHON_EXE%" -m PyInstaller --noconfirm --onefile --windowed ^
    --name PrintXpressAgent ^
    --icon installer\app.ico ^
    --manifest installer\app.manifest ^
    --collect-all pypdfium2 ^
    --hidden-import win32timezone ^
    --hidden-import diagnostics ^
    %EXTRA_DATA% ^
    main.py
if errorlevel 1 (
    echo [ERROR] PyInstaller build failed.
    exit /b 1
)

if not defined PX_SIGN_TIMESTAMP_URL set "PX_SIGN_TIMESTAMP_URL=http://timestamp.digicert.com"

set "SIGN_CONFIGURED=0"
if defined PX_SIGN_CERT_SHA1 set "SIGN_CONFIGURED=1"
if defined PX_SIGN_PFX set "SIGN_CONFIGURED=1"

echo [6/8] Signing component executables ^(PrintXpressAgent.exe and PrintXpressNative.exe^)...
if "%SIGN_CONFIGURED%"=="1" (
    call :SignBinary "dist\PrintXpressAgent.exe" || exit /b 1
    call :SignBinary "dist\PrintXpressNative.exe" || exit /b 1
) else if "%PX_REQUIRE_SIGNING%"=="1" (
    echo [ERROR] --release / PX_REQUIRE_SIGNING=1 requires PX_SIGN_CERT_SHA1 or PX_SIGN_PFX.
    exit /b 1
) else (
    echo [WARN] Skipping component Authenticode signing ^(no PX_SIGN_CERT_SHA1 or PX_SIGN_PFX set^).
)

echo [7/8] Building Inno Setup 6/7 installer ^(dist\PrintXpress-Setup.exe^)...
if exist "dist\PrintXpress-Setup.exe" del /f /q "dist\PrintXpress-Setup.exe"
"%ISCC_EXE%" installer\PrintXpress-Setup.iss
if errorlevel 1 (
    echo [ERROR] Inno Setup compilation failed.
    exit /b 1
)

echo [8/8] Signing final installer, publishing to public\downloads, and verifying SHA-256...
if "%SIGN_CONFIGURED%"=="1" (
    call :SignBinary "dist\PrintXpress-Setup.exe" || exit /b 1
    "%PYTHON_EXE%" installer\build_installer.py --publish-installer
    if errorlevel 1 (
        echo [ERROR] Failed to publish signed installer or SHA-256 verification failed.
        exit /b 1
    )
    "%PYTHON_EXE%" installer\build_installer.py --verify-published
    if errorlevel 1 (
        echo [ERROR] Published installer SHA-256/signature verification failed.
        exit /b 1
    )
    echo [OK] Signed, published, and SHA-256 verified: ..\public\downloads\PrintXpress-Setup.exe
) else (
    echo [WARN] No signing credentials configured; unsigned installer remains only at dist\PrintXpress-Setup.exe.
    if "%PX_REQUIRE_SIGNING%"=="1" (
        echo [ERROR] Signing is required but no PX_SIGN_CERT_SHA1 or PX_SIGN_PFX is configured.
        exit /b 1
    )
)

echo Done.
endlocal
exit /b 0

:SignBinary
set "TARGET_EXE=%~1"
where signtool >nul 2>nul
if errorlevel 1 (
    echo [ERROR] signtool.exe not found in PATH ^(install Windows 10/11 SDK Signing Tools^).
    exit /b 1
)
if defined PX_SIGN_CERT_SHA1 (
    signtool sign /sha1 "%PX_SIGN_CERT_SHA1%" /fd sha256 /tr "%PX_SIGN_TIMESTAMP_URL%" /td sha256 /d "PrintXpress Windows Desktop Agent" "%TARGET_EXE%"
) else (
    if defined PX_SIGN_PFX_PASSWORD (
        signtool sign /f "%PX_SIGN_PFX%" /p "%PX_SIGN_PFX_PASSWORD%" /fd sha256 /tr "%PX_SIGN_TIMESTAMP_URL%" /td sha256 /d "PrintXpress Windows Desktop Agent" "%TARGET_EXE%"
    ) else (
        signtool sign /f "%PX_SIGN_PFX%" /fd sha256 /tr "%PX_SIGN_TIMESTAMP_URL%" /td sha256 /d "PrintXpress Windows Desktop Agent" "%TARGET_EXE%"
    )
)
if errorlevel 1 (
    echo [ERROR] Authenticode signing failed for %TARGET_EXE%.
    exit /b 1
)
signtool verify /pa /v "%TARGET_EXE%"
if errorlevel 1 (
    echo [ERROR] Authenticode verification failed for %TARGET_EXE%.
    exit /b 1
)
exit /b 0
