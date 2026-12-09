# PrintXpress Windows Agent — Physical Printer & Reliability Hardware QA Guide

> **Important:** Automated Linux tests run in `--simulate` mode. **Physical printing and Windows OS behavior are NOT considered verified until every procedure below passes on real Windows 10 x64 (22H2) and Windows 11 x64 hardware with physical printers.**

---

## 1. Pre-Test Environment Check

Run from `printxpress-agent\` on the Windows test PC:
```cmd
python diagnostics.py --check-env
python diagnostics.py --hardware-audit
```
Record from the output table:
- Printer Name, Driver Name, Port Name, Connection Type, Live Status (`ONLINE`/`OFFLINE`), Colour Support, Duplex Support, Paper Sizes (`A4`, `Letter`, `A3`, `Legal`).
- Verify virtual queues (`Microsoft Print to PDF`, `Microsoft XPS Document Writer`, `Fax`, `OneNote`) do **not** appear.

---

## 2. Connection Type Matrix (USB, Wi-Fi, LAN)

Test printer discovery (`python diagnostics.py --hardware-audit`) and at least one real print job (`--test-print`) on each interface:

| Interface | Expected Windows Port / Classification | Pass Criteria |
|---|---|---|
| **USB Printer** | `USB001` / `DOT4_*` → `USB (System Spooler)` | Detected automatically on plug-in; test PDF prints cleanly |
| **Wi-Fi Printer** | `WSD-*` / `IPP` / wireless port → `Wi-Fi / LAN (IPP)` | Discovered without manual IP config; status reflects online/offline |
| **Ethernet / LAN Printer** | `IP_*` / `Standard TCP/IP` → `Ethernet / LAN` | Discovered with driver/capabilities; silent print completes via spooler |
| *(Optional)* **Shared Network** | `\\SERVER\Printer` → `Shared Network` | Enumerated & prints when shared queue is online |

---

## 3. Print Capability Test Commands

Replace `<BW_PRINTER>` and `<COLOR_PRINTER>` with exact names from `--hardware-audit`:

1. **Black & White (A4, 1 copy, simplex):**
   ```cmd
   python diagnostics.py --test-print --printer "<BW_PRINTER>" --color-mode bw --paper-size a4 --copies 1 --sides simplex
   ```
   Verify output is monochrome grayscale on A4 paper with crisp margins and calibration bar.

2. **Colour Printing (A4, 1 copy, simplex):**
   ```cmd
   python diagnostics.py --test-print --printer "<COLOR_PRINTER>" --color-mode color --paper-size a4 --copies 1 --sides simplex
   ```
   Verify red, green, blue, and yellow calibration bars render in full colour.

3. **Duplex (Double-Sided) Printing (2-page test PDF):**
   ```cmd
   python diagnostics.py --test-print --printer "<BW_PRINTER>" --color-mode bw --paper-size a4 --copies 1 --sides duplex
   ```
   Verify a single sheet is printed front-and-back (`Page 1/2` on front, `Page 2/2` on back).

4. **Multiple Copies:**
   ```cmd
   python diagnostics.py --test-print --printer "<BW_PRINTER>" --color-mode bw --paper-size a4 --copies 3 --sides simplex
   ```
   Verify exactly 3 physical copies exit the tray.

5. **Paper Sizes (Letter / A3 / Legal, where supported):**
   ```cmd
   python diagnostics.py --test-print --printer "<BW_PRINTER>" --paper-size letter
   python diagnostics.py --test-print --printer "<BW_PRINTER>" --paper-size a3
   ```

6. **Combined 5-Case Automated Hardware Suite:**
   ```cmd
   python diagnostics.py --test-suite --printer "<BW_PRINTER>" --color-printer "<COLOR_PRINTER>"
   ```

---

## 4. Fault Recovery & Reliability QA Tests

1. **Printer Disconnect & Reconnect:**
   - Unplug USB cable (or power off Wi-Fi/LAN printer).
   - Send a paid job from the website.
   - **Expected:** Website job transitions to `NEEDS_ATTENTION` (never `COMPLETED`), agent stays running.
   - Reconnect printer, wait 15s (or click Refresh Printers), click **Retry / Release** on website.
   - **Expected:** Job completes physically once without duplicates.

2. **Internet Interruption & Reconnect:**
   - Pair station and start polling.
   - Disconnect Wi-Fi / Ethernet on the Windows PC for 60 seconds, submit a paid job from another device, then reconnect internet.
   - **Expected:** Agent backs off cleanly without crashing, automatically resumes heartbeat within ~15s, downloads and prints the queued job once.

3. **Crash / Restart Duplicate Prevention (`UNCERTAIN` Guard):**
   - Kill `PrintXpressAgent.exe` mid-print or inspect `%LOCALAPPDATA%\PrintXpressAgent\agent_ledger.sqlite3`.
   - Restart `PrintXpressAgent.exe`.
   - **Expected:** Any job interrupted in `PRINT_SUBMITTED`/`PRINTING` transitions to `UNCERTAIN` and is **blocked** from automatic reprinting.

4. **Token Rotation & Device Revocation:**
   - Rotate key from website → verify old key immediately rejected, agent pauses cleanly (`HTTP 401`) and scrubs token from `credentials.dpapi`.
   - Revoke device from website → verify agent stops polling immediately, wipes `accessToken`/`refreshToken` from `credentials.dpapi`, and stays unpaired across restarts until re-paired with a new 6-digit code.

5. **Windows Reboot & Automatic Startup:**
   - Reboot Windows PC completely.
   - Log into the desktop (do not launch PrintXpress manually).
   - **Expected:** Within 30 seconds of desktop login, `PrintXpressAgent.exe --background` starts automatically from `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, decrypts `credentials.dpapi` via Windows DPAPI, reports Online heartbeat to the website, and prints a new test order.
