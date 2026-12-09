"""
PrintXpress Windows Desktop Agent — Background Printing Station & System Tray Service
Runs continuously in the background even when the main GUI window is closed:
- Automatically detects physical Windows printers (USB, Wi-Fi, Ethernet/LAN, Shared Network) on startup
- Excludes all virtual/software printers (Microsoft Print to PDF, XPS, OneNote, Fax, etc.)
- Sends heartbeats every 15 seconds to POST /api/agent/heartbeat and syncs newly connected/disconnected printers
- Polls GET /api/agent/jobs/next every 3 seconds
- Claims jobs atomically via POST /api/agent/jobs/:id/claim
- Downloads PDF via short-lived signed URL, verifies %PDF header & SHA-256
- Routes B&W jobs to mainPrinter, Colour jobs to colorPrinter, or honours assignedPrinterName
- Prevents duplicate printing via LocalJobLedger
- Deletes temporary PDF files immediately after completion
- Registers Windows auto-startup in HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run
"""

import logging
from logging.handlers import RotatingFileHandler
import os
import platform
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from http_client import http_requests as requests

from ledger import LocalJobLedger
from pdf_engine import print_pdf_silently, verify_pdf_file
from printer_discovery import discover_windows_printers, is_virtual_printer
from security_store import SecureCredentialStore, get_agent_data_dir, mask_secret_key

AGENT_VERSION = "3.8.2"


def _setup_agent_logger() -> logging.Logger:
    log = logging.getLogger("PrintXpressAgent")
    if log.handlers:
        return log
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")
    try:
        log_dir = get_agent_data_dir() / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        fh = RotatingFileHandler(
            str(log_dir / "agent.log"),
            maxBytes=2 * 1024 * 1024,
            backupCount=5,
            encoding="utf-8",
        )
        fh.setFormatter(fmt)
        log.addHandler(fh)
    except Exception:
        pass
    return log


logger = _setup_agent_logger()


def _resolve_startup_command(executable_path: Optional[str] = None) -> str:
    if executable_path:
        return executable_path
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}" --background'
    main_py = Path(__file__).resolve().parent / "main.py"
    py_exe = Path(sys.executable)
    pythonw_exe = py_exe.with_name("pythonw.exe")
    interp = str(pythonw_exe) if pythonw_exe.exists() else str(py_exe)
    return f'"{interp}" "{main_py}" --background'


def is_windows_startup_enabled() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg  # type: ignore

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ) as reg_key:
            val, _ = winreg.QueryValueEx(reg_key, "PrintXpressDesktopAgent")
            return bool(str(val or "").strip())
    except Exception:
        return False


def register_windows_startup(executable_path: Optional[str] = None, enable: bool = True) -> bool:
    """
    Registers or unregisters the PrintXpress Agent in Windows Startup (HKCU Run)
    so it starts automatically when Windows boots.
    """
    if os.name != "nt":
        return True
    try:
        import winreg  # type: ignore

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        app_name = "PrintXpressDesktopAgent"
        exe_cmd = _resolve_startup_command(executable_path)
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_SET_VALUE
        ) as reg_key:
            if enable:
                winreg.SetValueEx(reg_key, app_name, 0, winreg.REG_SZ, exe_cmd)
            else:
                try:
                    winreg.DeleteValue(reg_key, app_name)
                except FileNotFoundError:
                    pass
        return True
    except Exception as exc:
        logger.warning("Failed to update Windows startup registry: %s", exc)
        return False


def is_secure_server_url(url: str) -> bool:
    clean = (url or "").strip().lower()
    if clean.startswith("https://"):
        return True
    if (
        clean.startswith("http://127.0.0.1")
        or clean.startswith("http://localhost")
        or clean.startswith("http://[::1]")
    ):
        return True
    return False


class PrintXpressStationWorker:
    def __init__(
        self,
        server_url: str,
        store: Optional[SecureCredentialStore] = None,
        ledger: Optional[LocalJobLedger] = None,
        simulation_mode: bool = False,
        poll_interval_sec: float = 3.0,
        heartbeat_interval_sec: float = 15.0,
        on_event: Optional[Callable[[str, Dict[str, Any]], None]] = None,
        allow_insecure_http: bool = False,
    ):
        cleaned_url = server_url.strip().rstrip("/")
        if not allow_insecure_http and not is_secure_server_url(cleaned_url):
            raise ValueError(
                f'Insecure non-localhost HTTP URL rejected ("{cleaned_url}"). Use HTTPS in production.'
            )
        self.server_url = cleaned_url
        self.allow_insecure_http = allow_insecure_http
        self.store = store or SecureCredentialStore()
        self.ledger = ledger or LocalJobLedger()
        self.simulation_mode = simulation_mode
        self.poll_interval_sec = poll_interval_sec
        self.heartbeat_interval_sec = heartbeat_interval_sec
        self.on_event = on_event

        self.computer_name = os.environ.get("COMPUTERNAME") or platform.node() or "WINDOWS-PC"
        self.os_version = f"{platform.system()} {platform.release()} ({platform.machine()})"
        self.printers: List[Dict[str, Any]] = discover_windows_printers()
        self.main_printer: str = self.printers[0]["name"] if self.printers else ""
        color_candidates = [p["name"] for p in self.printers if p.get("supportsColor")]
        self.color_printer: str = (
            color_candidates[0]
            if color_candidates
            else (self.printers[1]["name"] if len(self.printers) > 1 else self.main_printer)
        )
        self.main_printer_status: str = "ONLINE" if self.main_printer else "OFFLINE"
        self.color_printer_status: str = "ONLINE" if self.color_printer else "OFFLINE"
        self.simulate_printer_offline: bool = False

        self.station_running: bool = False
        self.auth_revoked: bool = False
        self.current_activity: str = "Ready"
        self._stop_event = threading.Event()
        self._poll_thread: Optional[threading.Thread] = None
        self._heartbeat_thread: Optional[threading.Thread] = None
        self._last_printer_signature: str = ""

        self._load_saved_config()
        self._update_selected_printer_statuses()
        # Recover any interrupted jobs from previous crash/power loss
        self._recovered_uncertain_jobs = self.ledger.recover_interrupted_jobs()

    def _load_saved_config(self) -> None:
        creds = self.store.load_credentials()
        if creds:
            saved_main = str(creds.get("mainPrinter") or "").strip()
            saved_color = str(creds.get("colorPrinter") or "").strip()
            if saved_main and not is_virtual_printer(saved_main):
                self.main_printer = saved_main
            if saved_color and not is_virtual_printer(saved_color):
                self.color_printer = saved_color
            if creds.get("serverUrl"):
                saved_url = str(creds["serverUrl"]).strip().rstrip("/")
                if self.allow_insecure_http or is_secure_server_url(saved_url):
                    self.server_url = saved_url

    def _update_selected_printer_statuses(self) -> None:
        by_name = {str(p.get("name") or "").lower(): p for p in self.printers}
        if self.main_printer:
            p_info = by_name.get(self.main_printer.lower())
            self.main_printer_status = (
                str(p_info.get("status") or "ONLINE").upper() if p_info else "OFFLINE"
            )
        else:
            self.main_printer_status = "OFFLINE"

        if self.color_printer:
            c_info = by_name.get(self.color_printer.lower())
            self.color_printer_status = (
                str(c_info.get("status") or "ONLINE").upper() if c_info else "OFFLINE"
            )
        else:
            self.color_printer_status = "OFFLINE"

    def _emit(self, event_type: str, payload: Dict[str, Any]) -> None:
        if self.on_event:
            try:
                self.on_event(event_type, payload)
            except Exception:
                pass

    def get_credentials(self) -> Optional[Dict[str, Any]]:
        return self.store.load_credentials()

    def is_paired(self) -> bool:
        creds = self.get_credentials()
        return bool(creds and creds.get("accessToken") and creds.get("deviceId"))

    def refresh_printers(
        self,
        simulated_printers: Optional[List[Dict[str, Any]]] = None,
        sync_to_server: bool = False,
    ) -> List[Dict[str, Any]]:
        """
        Re-scans physical Windows printers, preserves existing mainPrinter/colorPrinter
        selections whenever still present, and optionally synchronizes with the PrintXpress website.
        """
        discovered = discover_windows_printers(simulated_printers=simulated_printers)
        self.printers = discovered
        names = [p["name"] for p in self.printers]
        lower_to_exact = {n.lower(): n for n in names}

        # Preserve existing main_printer if still present; otherwise pick first online physical printer
        if self.main_printer and self.main_printer.lower() in lower_to_exact:
            self.main_printer = lower_to_exact[self.main_printer.lower()]
        elif names:
            online_names = [
                p["name"]
                for p in self.printers
                if str(p.get("status") or "ONLINE").upper() == "ONLINE"
            ]
            self.main_printer = online_names[0] if online_names else names[0]
        elif simulated_printers is not None:
            self.main_printer = ""

        # Preserve existing color_printer if still present; otherwise pick first color-capable physical printer
        if self.color_printer and self.color_printer.lower() in lower_to_exact:
            self.color_printer = lower_to_exact[self.color_printer.lower()]
        elif names:
            color_list = [p["name"] for p in self.printers if p.get("supportsColor")]
            self.color_printer = color_list[0] if color_list else self.main_printer
        elif simulated_printers is not None:
            self.color_printer = ""

        self._update_selected_printer_statuses()

        sig = "|".join(
            f"{p.get('name')}:{p.get('status')}:{p.get('connectionType')}" for p in self.printers
        )
        changed = sig != self._last_printer_signature
        self._last_printer_signature = sig

        if (sync_to_server or changed) and self.is_paired():
            try:
                self.sync_printers_to_server()
            except Exception:
                pass

        return self.printers

    def sync_printers_to_server(self) -> Dict[str, Any]:
        headers = self._auth_headers()
        if not headers:
            return {"ok": False, "error": "Not paired."}
        creds = self.store.load_credentials() or {}
        resp = requests.post(
            f"{self.server_url}/api/agent/printers",
            headers=headers,
            json={
                "deviceId": creds.get("deviceId"),
                "mainPrinter": self.main_printer,
                "colorPrinter": self.color_printer,
                "mainPrinterStatus": self.main_printer_status,
                "colorPrinterStatus": self.color_printer_status,
                "discoveredPrinters": [p["name"] for p in self.printers],
                "printerDetails": self.printers,
            },
            timeout=10,
        )
        if resp.status_code == 401:
            self._handle_auth_revoked("Printer sync rejected with HTTP 401 (revoked or rotated token).")
            return {"ok": False, "status_code": 401, "error": "Unauthorized or revoked token."}
        return resp.json() if resp.ok else {"ok": False, "status_code": resp.status_code}

    def request_six_digit_pairing_code(self) -> Dict[str, Any]:
        """
        Requests a 6-digit pairing code valid for 5 minutes from POST /api/agent/pairing-code.
        """
        self.refresh_printers(sync_to_server=False)
        resp = requests.post(
            f"{self.server_url}/api/agent/pairing-code",
            json={
                "computerName": self.computer_name,
                "deviceName": self.computer_name,
                "osVersion": self.os_version,
                "agentVersion": AGENT_VERSION,
                "mainPrinter": self.main_printer,
                "colorPrinter": self.color_printer,
                "discoveredPrinters": [p["name"] for p in self.printers],
                "printerDetails": self.printers,
            },
            timeout=10,
        )
        data = resp.json()
        if not resp.ok:
            return {"ok": False, "error": data.get("error", "Failed to generate pairing code.")}
        return {
            "ok": True,
            "code": data.get("code"),
            "expiresAt": data.get("expiresAt"),
            "expiresInSeconds": data.get("expiresInSeconds", 300),
        }

    def check_pairing_code_claimed(self, code: str) -> Dict[str, Any]:
        """
        Polls GET /api/agent/pairing-status/:code to check if the shop owner entered the 6-digit
        code in the PrintXpress web dashboard ("Connect desktop app").
        """
        resp = requests.get(
            f"{self.server_url}/api/agent/pairing-status/{code.strip()}",
            timeout=10,
        )
        data = resp.json()
        if resp.ok and data.get("status") == "paired" and data.get("accessToken"):
            creds = {
                "serverUrl": self.server_url,
                "deviceId": data["deviceId"],
                "computerName": self.computer_name,
                "shopId": data.get("shopId"),
                "shopName": data.get("shopName"),
                "shopEmail": data.get("shopEmail"),
                "stationCode": data.get("stationCode"),
                "accessToken": data["accessToken"],
                "refreshToken": data.get("refreshToken"),
                "maskedKey": data.get("maskedKey") or mask_secret_key(data["accessToken"]),
                "mainPrinter": self.main_printer,
                "colorPrinter": self.color_printer,
            }
            self.store.save_credentials(creds)
            try:
                self.sync_printers_to_server()
            except Exception:
                pass
            self._emit("paired", creds)
        return data

    def pair_directly_with_code(
        self, code: str, email: Optional[str] = None, replace_existing: bool = False
    ) -> Dict[str, Any]:
        """
        Pairs via POST /api/agent/pair, then claims one-time credentials from GET /api/agent/pairing-status/:code
        and saves encrypted DPAPI credentials.
        """
        self.refresh_printers(sync_to_server=False)
        resp = requests.post(
            f"{self.server_url}/api/agent/pair",
            json={
                "code": code,
                "email": email,
                "replaceExisting": replace_existing,
                "computerName": self.computer_name,
                "deviceName": self.computer_name,
                "osVersion": self.os_version,
                "agentVersion": AGENT_VERSION,
                "mainPrinter": self.main_printer,
                "colorPrinter": self.color_printer,
                "discoveredPrinters": [p["name"] for p in self.printers],
                "printerDetails": self.printers,
                "simulationMode": self.simulation_mode,
            },
            timeout=10,
        )
        data = resp.json()
        if not resp.ok:
            return {"ok": False, "status_code": resp.status_code, "error": data.get("error")}

        claim = self.check_pairing_code_claimed(code)
        if claim.get("status") != "paired" or not self.is_paired():
            return {
                "ok": False,
                "status_code": 409,
                "error": claim.get("error", "Failed to retrieve one-time pairing credentials."),
            }
        return {"ok": True, **data, **claim}

    def select_printers(
        self,
        main_printer: str,
        color_printer: Optional[str] = None,
        main_status: str = "ONLINE",
        color_status: str = "ONLINE",
    ) -> Dict[str, Any]:
        self.main_printer = main_printer
        self.color_printer = color_printer or main_printer
        self.main_printer_status = main_status
        self.color_printer_status = color_status

        creds = self.store.load_credentials() or {}
        if creds:
            creds["mainPrinter"] = self.main_printer
            creds["colorPrinter"] = self.color_printer
            self.store.save_credentials(creds)

        headers = self._auth_headers()
        if not headers:
            return {"ok": True, "localOnly": True}

        return self.sync_printers_to_server()

    def _auth_headers(self) -> Optional[Dict[str, str]]:
        creds = self.store.load_credentials()
        if not creds or not creds.get("accessToken"):
            return None
        return {"Authorization": f"Bearer {creds['accessToken']}"}

    def send_heartbeat(self) -> Dict[str, Any]:
        headers = self._auth_headers()
        if not headers:
            return {"ok": False, "error": "Not paired."}

        # Automatically detect any newly connected or disconnected physical printers on Windows
        if os.name == "nt" and not self.simulation_mode:
            self.refresh_printers(sync_to_server=False)
        else:
            self._update_selected_printer_statuses()

        completed_count = len(self.ledger.list_jobs_by_states(["COMPLETED"], limit=500))
        failed_count = len(
            self.ledger.list_jobs_by_states(["FAILED", "NEEDS_ATTENTION", "UNCERTAIN"], limit=500)
        )

        resp = requests.post(
            f"{self.server_url}/api/agent/heartbeat",
            headers=headers,
            json={
                "computerName": self.computer_name,
                "agentName": f"Desktop app · {self.computer_name}",
                "osVersion": self.os_version,
                "agentVersion": AGENT_VERSION,
                "mainPrinter": self.main_printer,
                "colorPrinter": self.color_printer,
                "mainPrinterStatus": "OFFLINE" if self.simulate_printer_offline else self.main_printer_status,
                "colorPrinterStatus": self.color_printer_status,
                "discoveredPrinters": [p["name"] for p in self.printers],
                "printerDetails": self.printers,
                "stationRunning": self.station_running,
                "currentActivity": self.current_activity,
                "simulationMode": self.simulation_mode,
                "completedJobsCount": completed_count,
                "failedJobsCount": failed_count,
            },
            timeout=10,
        )
        if resp.status_code == 401:
            self._handle_auth_revoked("Heartbeat rejected with HTTP 401 (revoked or rotated token).")
            return {"ok": False, "status_code": 401, "error": "Unauthorized or revoked token."}
        if resp.ok:
            data = resp.json()
            # Preserve any server-side printer selection changes made from the website
            srv_main = str(data.get("mainPrinter") or "").strip()
            srv_color = str(data.get("colorPrinter") or "").strip()
            if srv_main and not is_virtual_printer(srv_main):
                self.main_printer = srv_main
            if srv_color and not is_virtual_printer(srv_color):
                self.color_printer = srv_color
            return data
        return {"ok": False, "status_code": resp.status_code}

    def _handle_auth_revoked(self, reason: str) -> None:
        self.auth_revoked = True
        self.station_running = False
        self.current_activity = "Device authorization revoked or rotated — re-pair required"
        self._stop_event.set()
        try:
            self.store.clear_auth_tokens()
        except Exception:
            pass
        logger.warning(reason)
        self._emit("auth_revoked", {"reason": reason})

    def sync_uncertain_jobs_to_server(self) -> int:
        if not self.is_paired():
            return 0
        uncertain_rows = self.ledger.list_jobs_by_states(["UNCERTAIN"], limit=50)
        synced = 0
        for row in uncertain_rows:
            self._report_job_status(
                row["job_id"],
                "UNCERTAIN",
                row.get("error_message")
                or "Agent restarted while job was in Windows spooler; marked UNCERTAIN to prevent duplicate printing.",
                row.get("printer_name") or self.main_printer or "Unassigned",
                row.get("spooler_job_id"),
            )
            synced += 1
        return synced

    def poll_and_process_once(self) -> Dict[str, Any]:
        """
        Polls GET /api/agent/jobs/next once, and if an eligible job is available:
        1. Checks LocalJobLedger to prevent duplicate printing
        2. Atomically claims the job via POST /api/agent/jobs/:id/claim
        3. Downloads the PDF via the short-lived signed URL
        4. Verifies %PDF header and SHA-256
        5. Routes to assignedPrinterName (if specified) or B&W -> main_printer, Colour -> color_printer
        6. Prints silently through the real Windows printing system and updates job status
        7. Cleans up temporary PDF file
        """
        headers = self._auth_headers()
        if not headers:
            return {"ok": False, "error": "Agent is not paired."}

        poll_resp = requests.get(
            f"{self.server_url}/api/agent/jobs/next",
            headers=headers,
            timeout=10,
        )
        if poll_resp.status_code == 401:
            self._handle_auth_revoked("Job poll rejected with HTTP 401 (revoked or rotated token).")
            return {"ok": False, "status_code": 401, "error": "Unauthorized or revoked token."}
        if not poll_resp.ok:
            return {"ok": False, "status_code": poll_resp.status_code}

        poll_data = poll_resp.json()
        job = poll_data.get("job")
        if not job:
            self.current_activity = "Station active — polling print queue"
            return {"ok": True, "processed": False, "reason": "no_eligible_jobs"}

        job_id = job["jobId"]
        file_name = job.get("fileName", f"{job_id}.pdf")
        queue_token = job.get("queueToken", job_id)
        options = job.get("options") or {}
        color_mode = str(options.get("colorMode") or "bw").lower()
        assigned_printer = str(job.get("assignedPrinterName") or "").strip()
        self.ledger.reconcile_backend_ready(
            job_id, str(job.get("agentState") or "")
        )

        if assigned_printer and not is_virtual_printer(assigned_printer):
            target_printer = assigned_printer
        else:
            target_printer = (
                self.color_printer if color_mode == "color" else self.main_printer
            )

        # Duplicate print guard: never reprint a job already submitted to Windows spooler
        if self.ledger.is_job_already_printed_or_submitted(job_id):
            existing_state = self.ledger.get_job_state(job_id) or "COMPLETED"
            logger.warning(
                "Duplicate print blocked for job %s (local ledger state=%s).",
                job_id,
                existing_state,
            )
            if existing_state == "UNCERTAIN":
                self._report_job_status(
                    job_id,
                    "UNCERTAIN",
                    "Blocked duplicate automatic print after crash/uncertain spooler state.",
                    target_printer or self.main_printer or "Unassigned",
                )
            return {
                "ok": True,
                "processed": False,
                "duplicatePrevented": True,
                "jobId": job_id,
                "ledgerState": existing_state,
                "reason": "already_printed_in_local_ledger",
            }

        # Step 1: Atomic Claim
        claim_resp = requests.post(
            f"{self.server_url}/api/agent/jobs/{job_id}/claim",
            headers=headers,
            timeout=10,
        )
        if claim_resp.status_code == 401:
            self._handle_auth_revoked("Job claim rejected with HTTP 401 (revoked or rotated token).")
            return {
                "ok": False,
                "status_code": 401,
                "error": "Unauthorized or revoked token.",
            }
        if not claim_resp.ok:
            return {
                "ok": False,
                "status_code": claim_resp.status_code,
                "error": claim_resp.json().get("error", "Failed to claim job."),
            }

        claim_data = claim_resp.json()
        download_path = claim_data["downloadUrl"]
        expected_sha256 = claim_data.get("sha256")
        full_download_url = (
            download_path
            if download_path.startswith("http")
            else f"{self.server_url}{download_path}"
        )

        if not self.ledger.reserve_job(
            job_id=job_id,
            queue_token=queue_token,
            file_name=file_name,
            printer_name=target_printer,
            color_mode=color_mode,
            paper_size=str(options.get("paperSize") or "a4"),
            copies=int(options.get("copies") or 1),
        ):
            existing_state = self.ledger.get_job_state(job_id)
            logger.warning(
                "Job reservation rejected for %s (local ledger state=%s).",
                job_id,
                existing_state,
            )
            return {
                "ok": False,
                "processed": False,
                "duplicatePrevented": True,
                "jobId": job_id,
                "ledgerState": existing_state,
                "reason": "already_reserved_or_blocked_in_local_ledger",
            }

        if not target_printer:
            err_msg = "No physical Windows printer is selected or connected. Connect a USB, Wi-Fi, or LAN printer and select it on PrintXpress."
            self.ledger.record_job_state(job_id, "FAILED", error_message=err_msg)
            self._report_job_status(job_id, "FAILED", err_msg, "Unassigned")
            return {"ok": False, "state": "FAILED", "error": err_msg}

        matched_printer_info = next(
            (p for p in self.printers if str(p.get("name") or "").lower() == target_printer.lower()),
            None,
        )
        effective_offline = self.simulate_printer_offline or (
            matched_printer_info is not None
            and str(matched_printer_info.get("status") or "").upper() == "OFFLINE"
        )

        temp_dir = Path(tempfile.mkdtemp(prefix="pxa_job_", dir=str(get_agent_data_dir())))
        temp_pdf = temp_dir / f"{job_id}.pdf"

        try:
            # Step 2: Download PDF via short-lived signed URL
            dl_resp = requests.get(full_download_url, timeout=20)
            if not dl_resp.ok:
                err_msg = f"Signed URL download failed with status {dl_resp.status_code}"
                self.ledger.record_job_state(job_id, "FAILED", error_message=err_msg)
                self._report_job_status(job_id, "FAILED", err_msg, target_printer)
                return {"ok": False, "state": "FAILED", "error": err_msg}

            temp_pdf.write_bytes(dl_resp.content)

            # Step 3: Verify PDF header & SHA-256
            validation = verify_pdf_file(temp_pdf, expected_sha256)
            if not validation["ok"]:
                err_msg = validation["error"]
                self.ledger.record_job_state(job_id, "FAILED", error_message=err_msg)
                self._report_job_status(job_id, "FAILED", err_msg, target_printer)
                return {"ok": False, "state": "FAILED", "error": err_msg}

            # Step 4: Execute Silent Print & Monitor Spooler
            def on_spool_state(state: str, message: str, spooler_id: Optional[int]) -> None:
                self.current_activity = f"{state}: {file_name} ({target_printer})"
                self.ledger.record_job_state(
                    job_id=job_id,
                    state=state,
                    sha256=validation["sha256"],
                    printer_name=target_printer,
                    spooler_job_id=spooler_id,
                    error_message=message if state in ("FAILED", "NEEDS_ATTENTION", "UNCERTAIN") else None,
                )
                self._report_job_status(job_id, state, message, target_printer, spooler_id)
                self._emit("job_state", {"jobId": job_id, "state": state, "message": message})

            print_result = print_pdf_silently(
                pdf_path=temp_pdf,
                printer_name=target_printer,
                options=options,
                simulation_mode=self.simulation_mode,
                simulate_printer_offline=effective_offline,
                status_callback=on_spool_state,
            )

            return {
                "ok": print_result["ok"],
                "processed": True,
                "jobId": job_id,
                "printerName": target_printer,
                "state": print_result["state"],
                "settingsApplied": print_result.get("settingsApplied"),
                "error": print_result.get("error"),
            }
        except Exception as exc:
            cur_state = self.ledger.get_job_state(job_id)
            if cur_state in ("PRINT_SUBMITTED", "PRINTING"):
                err_msg = f"Uncertain print spooler outcome after submission: {exc}"
                logger.error("Job %s interrupted after submission: %s", job_id, exc)
                self.ledger.record_job_state(job_id, "UNCERTAIN", error_message=err_msg)
                self._report_job_status(job_id, "UNCERTAIN", err_msg, target_printer)
                self._emit("job_state", {"jobId": job_id, "state": "UNCERTAIN", "message": err_msg})
                return {
                    "ok": False,
                    "processed": True,
                    "jobId": job_id,
                    "printerName": target_printer,
                    "state": "UNCERTAIN",
                    "error": err_msg,
                }
            err_msg = f"Download or print preparation error: {exc}"
            logger.error("Job %s failed before spooler submission: %s", job_id, exc)
            self.ledger.record_job_state(job_id, "FAILED", error_message=err_msg)
            self._report_job_status(job_id, "FAILED", err_msg, target_printer)
            self._emit("job_state", {"jobId": job_id, "state": "FAILED", "message": err_msg})
            return {
                "ok": False,
                "processed": True,
                "jobId": job_id,
                "printerName": target_printer,
                "state": "FAILED",
                "error": err_msg,
            }
        finally:
            # Always clean up temporary downloaded PDF files
            try:
                if temp_pdf.exists():
                    temp_pdf.unlink()
                if temp_dir.exists():
                    temp_dir.rmdir()
            except Exception:
                pass

    def _report_job_status(
        self,
        job_id: str,
        state: str,
        message: str,
        printer_name: str,
        spooler_job_id: Optional[int] = None,
    ) -> None:
        headers = self._auth_headers()
        if not headers:
            return
        try:
            resp = requests.post(
                f"{self.server_url}/api/agent/jobs/{job_id}/status",
                headers=headers,
                json={
                    "state": state,
                    "message": message,
                    "printerName": printer_name,
                    "spoolerJobId": spooler_job_id,
                },
                timeout=10,
            )
            if resp.status_code == 401:
                self._handle_auth_revoked("Job status update rejected with HTTP 401 (revoked or rotated token).")
        except Exception:
            pass

    def start_station(self) -> None:
        """
        Starts continuous background polling (every 3s) and heartbeat reporting (every 15s).
        Immediately synchronizes detected physical printers with the PrintXpress website.
        """
        if self.station_running:
            return
        self.auth_revoked = False
        self.station_running = True
        self._stop_event.clear()
        self.current_activity = "Station active — polling print queue"

        try:
            self.sync_uncertain_jobs_to_server()
            self.refresh_printers(sync_to_server=True)
            if self.is_paired():
                self.send_heartbeat()
        except Exception:
            pass

        def _poll_loop() -> None:
            backoff = self.poll_interval_sec
            while not self._stop_event.is_set():
                try:
                    if self.is_paired():
                        self.poll_and_process_once()
                    backoff = self.poll_interval_sec
                except Exception as exc:
                    self.current_activity = f"Reconnecting to backend ({exc})..."
                    backoff = min(15.0, backoff * 1.5)
                self._stop_event.wait(backoff)

        def _heartbeat_loop() -> None:
            while not self._stop_event.is_set():
                try:
                    if self.is_paired():
                        self.send_heartbeat()
                except Exception:
                    pass
                self._stop_event.wait(self.heartbeat_interval_sec)

        self._poll_thread = threading.Thread(target=_poll_loop, daemon=True, name="PXA-PollThread")
        self._heartbeat_thread = threading.Thread(
            target=_heartbeat_loop, daemon=True, name="PXA-HeartbeatThread"
        )
        self._poll_thread.start()
        self._heartbeat_thread.start()
        self._emit("station_started", {"running": True})

    def stop_station(self) -> None:
        self.station_running = False
        self._stop_event.set()
        self.current_activity = "Station paused by shop operator"
        try:
            if self.is_paired():
                self.send_heartbeat()
        except Exception:
            pass
        self._emit("station_stopped", {"running": False})
