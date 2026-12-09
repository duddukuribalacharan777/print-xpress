# PrintXpress Windows Agent — Windows 10 x64 (Version 22H2) Compatibility Guide

## Target OS Specification
- **OS:** Windows 10 Home / Pro / Enterprise **x64 Version 22H2** (Build `19045`, build range `10240 <= build < 22000`)
- **Architecture:** 64-bit (`AMD64` / `x86_64`) — `PrintXpressAgent.exe` and `PrintXpressNative.exe` are native 64-bit PE32+ binaries (`Machine = 0x8664`) with `<supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}" />` in `installer/app.manifest`.
- **Execution Level:** `asInvoker` (`PrivilegesRequired=lowest` in `PrintXpress-Setup.iss`) — installs cleanly under standard non-admin shop counter accounts as well as administrator accounts.

---

## Verification Commands on Windows 10 x64 22H2

Run inside `printxpress-agent\` (or using `PrintXpressAgent.exe` after install):

1. **OS, Runtime, Spooler, DPAPI, and Startup Check:**
   ```cmd
   python diagnostics.py --check-env
   ```
   Expected JSON fields on Windows 10 x64 22H2:
   - `environment.isWindows10 == true`, `environment.is64Bit == true`, `environment.build == 19045`
   - `checks.os_windows_x64.status == "PASS"`
   - `checks.PySide6_gui.status == "PASS"`
   - `checks.pypdfium2_native_dll.status == "PASS"`
   - `checks.pywin32_spooler.status == "PASS"`
   - `checks.windows_print_spooler.status == "PASS"`
   - `checks.windows_dpapi.status == "PASS"` (`CryptProtectData`/`CryptUnprotectData` round-trip)
   - `checks.windows_startup_registry.status == "PASS"` (`HKCU\...\Run` accessible)

2. **Physical Printer Enumeration Audit:**
   ```cmd
   python diagnostics.py --hardware-audit
   ```
   Confirms USB, WSD/Wi-Fi, Standard TCP/IP LAN, and Shared UNC printers appear while `Microsoft Print to PDF`, `Microsoft XPS Document Writer`, `Fax`, and `OneNote` are excluded.

3. **DPAPI File Verification:**
   Confirm credentials are encrypted on disk (never plaintext JSON or `config.ini`):
   ```powershell
   Get-Content "$env:LOCALAPPDATA\PrintXpressAgent\credentials.dpapi" -Raw
   ```
   Output must start with `DPAPI:` followed by Base64 ciphertext, and `%LOCALAPPDATA%\PrintXpress\config.ini` must not exist.

4. **Automatic Startup Verification:**
   ```cmd
   reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v PrintXpressDesktopAgent
   ```
   Reboot Windows 10, log back in, and verify `PrintXpressAgent.exe --background` starts silently in the system tray and sends heartbeats to the website.

---

## Windows 10 22H2 Specific Troubleshooting

- **Missing Visual C++ Runtime for PySide6 / PDFium:** Install Microsoft Visual C++ Redistributable 2015–2022 (x64) if `PySide6` or `pypdfium2` reports missing `vcruntime140_1.dll`.
- **USB / WSD Printer Status Stuck as Offline:** Open **Control Panel → Devices and Printers**, uncheck **Use Printer Offline**, and verify **Print Spooler (`Spooler`)** service startup type is **Automatic**.
- **SmartScreen Warning on Unsigned Test Builds:** Expected until `PrintXpressAgent.exe`, `PrintXpressNative.exe`, and `PrintXpress-Setup.exe` are Authenticode-signed with a trusted OV/EV Code Signing certificate.
