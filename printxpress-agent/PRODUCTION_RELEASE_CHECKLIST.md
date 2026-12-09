# PrintXpress Windows Print Agent — Production Release Checklist

## Status Legend
- **Verified on Linux Host (Simulation Mode):** Verified directly in CI/sandbox on Linux.
- **Pending Windows 10/11 & Physical Hardware Execution:** Cannot run on Linux; must be signed off on real Windows hardware before public release.

---

## A. Verified on Linux Host (Simulation Mode & Source Audit)
- [x] **DPAPI & Credential Unification:** `PrintXpressNative.c` (`CryptProtectData`/`CryptUnprotectData` with `CRYPTPROTECT_UI_FORBIDDEN`) and `security_store.py` share `%LOCALAPPDATA%\PrintXpressAgent\credentials.dpapi`; Windows `security_store.py` fails closed (raises on `CryptProtectData`/`CryptUnprotectData` failure, never downgrades to `ENV1:`, defines ctypes `argtypes`/`restype`, frees `LocalFree`, cleans `.dpapi.tmp`); legacy `%LOCALAPPDATA%\PrintXpress\config.ini` is migrated, securely zeroed, and deleted.
- [x] **Auth Revocation & Strict Authenticated Token Rotation (`server.ts` + Agent):** `/api/agent/rotate-key` and `/api/agent/token/rotate` allow rotation ONLY via valid Bearer access token or `deviceId` + matching `refreshToken` (constant-time hash comparison); all fallback paths (`deviceId`-only, `email`-only, first active device) are removed and unauthenticated/expired/revoked requests return HTTP `401`.
- [x] **Cross-Shop Isolation & Atomic DB Writes (`server.ts`):** `db.shops[0]` fallback removed on agent endpoints; job claim and status endpoints enforce shop ownership; `saveDatabase()` writes atomically via temp-file rename; shop deletion purges orphaned devices and pairing codes.
- [x] **Automated E2E & Security Regression Suite (`tests/test_e2e_agent_suite.py`):** Verified in simulation mode against live backend (`python3 printxpress-agent/tests/test_e2e_agent_suite.py`).
- [x] **Static & Build Checks:** `python3 -m py_compile` passed; `tsc --noEmit` and `npm run build` passed.
- [x] **Build Provenance, Signed-Only Public Download & Uninstall Rules:** `build_installer.py` writes only `dist/PrintXpressNative.exe` (never publishing the raw native launcher as `PrintXpress-Setup.exe`), `GET /api/agent/download-installer` refuses unsigned/native binaries, `build_windows_agent.bat` publishes `public/downloads/PrintXpress-Setup.exe` ONLY after Inno Setup build + Authenticode signing + SHA-256 hash verification, and `PrintXpress-Setup.iss` cleans `agent_ledger.sqlite3`, `logs`, `credentials.dpapi`, and legacy `config.ini` on uninstall.

---

## B. Required Windows 10 / 11 Build & Signing Gates (Execute on Windows x64)
- [ ] **Recompile `PrintXpressNative.c` with Crypt32:** Run `python installer\build_installer.py --require-native-compile` using 64-bit MinGW-w64 (`x86_64-w64-mingw32-gcc` + `-lcrypt32` + `windres`). Confirm `python installer\build_installer.py --verify-only` outputs `"ok": true`.
- [ ] **PyInstaller Bundle (`PrintXpressAgent.exe`):** Build with `installer\build_windows_agent.bat --release` (Python 3.11+ x64, `PySide6`, `pywin32`, `pypdfium2`, `Pillow`, optional `bin\SumatraPDF.exe`).
- [ ] **Inno Setup 6 Installer (`PrintXpress-Setup.exe`):** Compile `installer\PrintXpress-Setup.iss` with `ISCC.exe` including both `PrintXpressAgent.exe` and the newly compiled `PrintXpressNative.exe`.
- [ ] **Authenticode Code Signing & Verification:** Sign `PrintXpressAgent.exe`, `PrintXpressNative.exe`, and `PrintXpress-Setup.exe` with a trusted Microsoft Root CA EV/OV certificate (`/fd sha256 /tr http://timestamp.digicert.com /td sha256`) and confirm `signtool verify /pa /v` passes on all three files.
- [ ] **Publish Signed Installer & Verify SHA-256:** Run `python installer\build_installer.py --publish-installer` and `--verify-published` (enforced automatically by `build_windows_agent.bat --release`) so `public/downloads/PrintXpress-Setup.exe` matches the signed `dist/PrintXpress-Setup.exe` SHA-256 hash.

---

## C. Required Windows OS & Physical Printer Sign-Off (Execute on Real Hardware)
- [ ] **Windows 10 x64 Version 22H2 (Build 19045):** `python diagnostics.py --check-env` returns `"ok": true` (DPAPI, Spooler, PySide6, PDFium, Startup Registry all `PASS`).
- [ ] **Windows 11 x64 (22H2 / 23H2 / 24H2):** `python diagnostics.py --check-env` returns `"ok": true`; SmartScreen / Authenticode trust verified.
- [ ] **Physical Printer Discovery (`--hardware-audit`):** USB, Wi-Fi, and Ethernet/LAN physical printers detected accurately; virtual printers excluded.
- [ ] **Physical Test Prints (`HARDWARE_TESTING_GUIDE.md`):**
  - [ ] USB physical printer test print
  - [ ] Wi-Fi physical printer test print
  - [ ] LAN physical printer test print
  - [ ] Black & White (A4)
  - [ ] Colour (A4)
  - [ ] Duplex (2-page front/back)
  - [ ] Multiple copies (3x)
  - [ ] Supported paper sizes (`A4`, `Letter` / `A3`)
- [ ] **Reliability & Lifecycle QA:**
  - [ ] Printer disconnect → `NEEDS_ATTENTION`, reconnect + release → single physical completion
  - [ ] Internet disconnect → automatic reconnect and job completion
  - [ ] App crash/restart → `UNCERTAIN` duplicate-print prevention
  - [ ] Windows reboot → automatic background startup (`HKCU\...\Run`) and live heartbeat
  - [ ] Clean uninstall → `HKCU\...\Run` value, DPAPI credentials, SQLite ledger, logs, and app files removed
