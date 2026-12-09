# PrintXpress Windows Agent — Windows 11 x64 Compatibility Guide

## Target OS Specification
- **OS:** Windows 11 Home / Pro / Enterprise **x64** (22H2, 23H2, 24H2+, Build `>= 22000`)
- **Architecture:** Native 64-bit PE32+ (`SectionAlignment = 0x1000`, `FileAlignment = 0x200`, `Machine = 0x8664`) — free of 32-bit Mono/ASLR relocation loader issues (`STATUS_FILE_CORRUPT_ERROR`) on Windows 11.
- **Installer Compatibility:** `PrintXpress-Setup.iss` sets `ArchitecturesInstallIn64BitMode=x64compatible`, `PrivilegesRequired=lowest`, `CloseApplications=force`, and `RestartApplications=yes`.

---

## Verification Commands on Windows 11 x64

1. **OS, Dependency, DPAPI, Spooler & Startup Verification:**
   ```cmd
   python diagnostics.py --check-env
   ```
   Expected JSON fields on Windows 11 x64:
   - `environment.isWindows11 == true`, `environment.is64Bit == true`, `environment.build >= 22000`
   - `checks.os_windows_x64.status == "PASS"`
   - `checks.PySide6_gui.status == "PASS"`
   - `checks.pypdfium2_native_dll.status == "PASS"`
   - `checks.pywin32_spooler.status == "PASS"`
   - `checks.windows_print_spooler.status == "PASS"`
   - `checks.windows_dpapi.status == "PASS"`
   - `checks.windows_startup_registry.status == "PASS"`

2. **Hardware Audit & Test Print Check:**
   ```cmd
   python diagnostics.py --hardware-audit
   python diagnostics.py --test-suite --printer "<BW_PRINTER_NAME>" --color-printer "<COLOR_PRINTER_NAME>"
   ```

3. **Authenticode & SmartScreen Reputation Check (Before Distributing):**
   ```powershell
   Get-AuthenticodeSignature dist\PrintXpressAgent.exe, dist\PrintXpressNative.exe, dist\PrintXpress-Setup.exe |
     Format-Table Path, Status, StatusMessage
   ```
   All three files must show `Status : Valid`.

4. **Windows 11 System Tray & Auto-Startup Check:**
   - Install `PrintXpress-Setup.exe` with the startup task enabled.
   - Verify **Settings → Apps → Startup** shows **PrintXpressDesktopAgent** enabled (via `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`).
   - Reboot Windows 11, sign in, and confirm the tray icon launches cleanly and syncs printers automatically.

---

## Windows 11 Specific Troubleshooting

- **System Tray Icon Hidden in Overflow Flyout:** Windows 11 collapses newly installed tray icons under `^` next to the clock; this is normal OS behavior and the background service continues polling even when collapsed.
- **Windows 11 Smart App Control / Defender SmartScreen:** Unsigned builds or self-signed builds are blocked by Smart App Control on clean Windows 11 installs. Only release builds signed with a Microsoft-trusted EV/OV Code Signing certificate + RFC 3161 SHA-256 timestamp.
- **Windows 11 IPP Class Driver / Protected Print Mode:** If Windows Protected Print Mode (WPP) is enabled in 24H2, verify installed physical printers still enumerate under `EnumPrinters(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS)` using `python diagnostics.py --hardware-audit`.
