# PrintXpress Windows Print Agent — Windows 10 & 11 Build, Signing & Installation Guide

## 1. Windows Build Machine Prerequisites

Install all of the following on a **Windows 10 x64 (22H2)** or **Windows 11 x64** build workstation:

1. **Python 3.11+ (64-bit / x64)** — ensure `python` and `pip` are in `PATH`.
   ```cmd
   python -c "import sys, struct; print(sys.version, struct.calcsize('P')*8, 'bit')"
   ```
2. **MinGW-w64 (64-bit C & Resource Compiler)** — MSYS2 `mingw-w64-x86_64-gcc` or WinLibs (`x86_64-w64-mingw32-gcc` + `x86_64-w64-mingw32-windres` or 64-bit `gcc` + `windres` in `PATH`).
   ```cmd
   x86_64-w64-mingw32-gcc --version
   x86_64-w64-mingw32-windres --version
   ```
3. **Inno Setup 6 (`ISCC.exe`)** — add `C:\Program Files (x86)\Inno Setup 6` to `PATH`.
4. **Windows 10/11 SDK Signing Tools (`signtool.exe`)** — add `C:\Program Files (x86)\Windows Kits\10\bin\<sdk-version>\x64` to `PATH`.
5. *(Optional)* **SumatraPDF (64-bit `SumatraPDF.exe`)** — copy into `printxpress-agent\bin\SumatraPDF.exe` if you want SumatraPDF silent print fallback bundled alongside native `pypdfium2` + Win32 GDI.

---

## 2. Building the Single Windows 10/11 x64 Release Candidate Installer

Open **Command Prompt** inside `printxpress-agent\`:

### Unsigned Local QA Build
```cmd
cd printxpress-agent
installer\build_windows_agent.bat
```

### Signed Release Candidate Build (Recommended)
Using a certificate in the Windows Certificate Store / EV Hardware Token:
```cmd
cd printxpress-agent
set PX_SIGN_CERT_SHA1=YOUR_40_CHAR_CERT_THUMBPRINT
set PX_SIGN_TIMESTAMP_URL=http://timestamp.digicert.com
installer\build_windows_agent.bat --release
```

Or using a password-protected `.pfx` code-signing file:
```cmd
cd printxpress-agent
set PX_SIGN_PFX=C:\secure\certs\printxpress-codesign.pfx
set PX_SIGN_PFX_PASSWORD=YOUR_PFX_PASSWORD
set PX_SIGN_TIMESTAMP_URL=http://timestamp.digicert.com
installer\build_windows_agent.bat --release
```

What `build_windows_agent.bat` enforces:
1. Confirms Python 3.11+ **64-bit**.
2. Installs `requirements.txt` (`requests`, `PySide6`, `pypdfium2`, `Pillow`, `pystray`, `pywin32`, `win10toast`, `pyinstaller`).
3. Runs `python diagnostics.py --check-env` (OS, GUI, PDFium native DLL, Win32 Spooler, DPAPI, HKCU Startup).
4. Runs `python diagnostics.py --hardware-audit`.
5. Compiles `PrintXpressNative.c` + `PrintXpressResource.rc` with `-lcrypt32` via `installer\build_installer.py --require-native-compile`, writes `PrintXpressTemplate.meta.json`, outputs `dist\PrintXpressNative.exe`, and verifies source/binary SHA-256 + DPAPI symbols (`--verify-only`).
6. Packages `dist\PrintXpressAgent.exe` via PyInstaller (`--onefile --windowed --manifest installer\app.manifest`).
7. Signs & verifies (`signtool verify /pa /v`) `dist\PrintXpressAgent.exe` and `dist\PrintXpressNative.exe`, builds `dist\PrintXpress-Setup.exe` via `iscc installer\PrintXpress-Setup.iss`, signs & verifies `dist\PrintXpress-Setup.exe`, and ONLY then publishes `dist\PrintXpress-Setup.exe` to `..\public\downloads\PrintXpress-Setup.exe` via `--publish-installer` with SHA-256 hash verification (`--verify-published`).

---

## 3. Manual Authenticode Signing & Verification Reference

```cmd
:: Sign inner binaries before Inno Setup builds the installer
signtool sign /sha1 YOUR_40_CHAR_CERT_THUMBPRINT /fd sha256 /tr http://timestamp.digicert.com /td sha256 /d "PrintXpress Windows Desktop Agent" dist\PrintXpressAgent.exe
signtool sign /sha1 YOUR_40_CHAR_CERT_THUMBPRINT /fd sha256 /tr http://timestamp.digicert.com /td sha256 /d "PrintXpress Windows Native Launcher" dist\PrintXpressNative.exe

:: Build Inno Setup installer
iscc installer\PrintXpress-Setup.iss

:: Sign final installer
signtool sign /sha1 YOUR_40_CHAR_CERT_THUMBPRINT /fd sha256 /tr http://timestamp.digicert.com /td sha256 /d "PrintXpress Windows Desktop Agent Setup" dist\PrintXpress-Setup.exe

:: Verify all signatures and publish to public\downloads\PrintXpress-Setup.exe with SHA-256 verification
signtool verify /pa /v dist\PrintXpressAgent.exe
signtool verify /pa /v dist\PrintXpressNative.exe
signtool verify /pa /v dist\PrintXpress-Setup.exe
python installer\build_installer.py --publish-installer
python installer\build_installer.py --verify-published
```

PowerShell verification:
```powershell
Get-AuthenticodeSignature dist\PrintXpressAgent.exe, dist\PrintXpressNative.exe, dist\PrintXpress-Setup.exe |
  Format-List Path, Status, StatusMessage, SignerCertificate, TimeStamperCertificate
```

---

## 4. Shop Counter Installation & Pairing Flow

1. Run `PrintXpress-Setup.exe` (keep **Start PrintXpress automatically when Windows starts** checked).
2. On first launch, the agent generates a 6-digit pairing code (valid for 5 minutes) and lists detected physical USB/Wi-Fi/LAN printers.
3. Log into the PrintXpress web shop dashboard and enter the 6-digit code in **Connect Desktop App**.
4. Credentials are stored encrypted with **Windows DPAPI** at:
   `%LOCALAPPDATA%\PrintXpressAgent\credentials.dpapi`
5. Local print history/duplicate-guard SQLite ledger is stored at:
   `%LOCALAPPDATA%\PrintXpressAgent\agent_ledger.sqlite3`

---

## 5. Uninstallation & Legacy Cleanup

Uninstall from **Windows Settings → Apps → Installed apps → PrintXpress Desktop App** (or silent uninstaller):
```cmd
"%LOCALAPPDATA%\Programs\PrintXpress\unins000.exe" /SILENT
```
Uninstallation removes:
- Installed binaries in `{app}`
- Startup entry `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\PrintXpressDesktopAgent`
- Encrypted DPAPI file `%LOCALAPPDATA%\PrintXpressAgent\credentials.dpapi`
- SQLite ledger `%LOCALAPPDATA%\PrintXpressAgent\agent_ledger.sqlite3`
- Rotating logs `%LOCALAPPDATA%\PrintXpressAgent\logs`
- Any legacy `%LOCALAPPDATA%\PrintXpress\config.ini`

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `build_installer.py` fails on `--require-native-compile` | MinGW-w64 missing or outdated `PrintXpressTemplate.bin` | Install 64-bit MinGW-w64 (`x86_64-w64-mingw32-gcc` & `windres`), verify PATH, rerun `build_windows_agent.bat` |
| `signtool verify /pa` fails | Missing RFC 3161 timestamp or untrusted test/self-signed cert | Sign with a Microsoft-trusted EV/OV certificate + `/tr http://timestamp.digicert.com /td sha256` |
| Physical printer not listed | Printer uses virtual port (`PORTPROMPT:`, `FILE:`, `NUL:`) or Spooler stopped | Verify `net start spooler` and check port in Printer Properties → Ports |
| Device revoked / `HTTP 401` | Shop owner rotated key or revoked station from web dashboard | Re-pair using a fresh 6-digit code in the desktop app (tokens are automatically cleared on 401) |
