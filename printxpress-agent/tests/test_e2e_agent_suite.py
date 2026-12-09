#!/usr/bin/env python3
"""
PrintXpress Windows Desktop Print Agent — Comprehensive End-to-End Verification Suite
Verifies:
- All 16 core E2E requirements against the live PrintXpress backend using a legitimately
  subscribed active shop (no subscription bypass)
- Multi-printer routing (B&W + Colour + Paper sizes + Copies + Duplex + Page ranges)
- Offline printer handling, disconnect/reconnect recovery, job retry via release,
  UNCERTAIN crash recovery + strict duplicate-print blocking, and CLI/packaging checks.
"""

import hashlib
import json
import os
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

AGENT_DIR = Path(__file__).resolve().parent.parent


def _alloc_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _stop_proc_tree(proc: subprocess.Popen) -> None:
    try:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:
        try:
            proc.terminate()
        except Exception:
            pass
    try:
        proc.wait(timeout=5)
    except Exception:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
sys.path.insert(0, str(AGENT_DIR))

from http_client import http_requests as requests  # noqa: E402
from background_service import PrintXpressStationWorker, is_secure_server_url  # noqa: E402
from diagnostics import (  # noqa: E402
    audit_physical_printers,
    check_windows_environment,
    run_hardware_test_print,
    run_hardware_test_suite,
)
from ledger import LocalJobLedger  # noqa: E402
import security_store as security_store_mod  # noqa: E402
from security_store import SecureCredentialStore, mask_secret_key  # noqa: E402

sys.path.insert(0, str(AGENT_DIR / "installer"))
from build_installer import (  # noqa: E402
    _validate_installer_server_url,
    build_installer,
    has_embedded_authenticode_signature,
    publish_signed_installer,
    verify_native_template,
    verify_published_installer,
)

BASE_URL = os.environ.get("PRINTXPRESS_SERVER_URL", "http://127.0.0.1:3000")


def run_all_tests() -> int:
    print("=" * 78)
    print("PRINTXPRESS WINDOWS DESKTOP AGENT — FULL E2E & RELIABILITY VERIFICATION")
    print("=" * 78)

    temp_root = Path(tempfile.mkdtemp(prefix="pxa_e2e_test_"))
    store_pc1 = SecureCredentialStore(temp_root / "pc1_creds.dpapi")
    ledger_pc1 = LocalJobLedger(temp_root / "pc1_ledger.sqlite3")

    worker_pc1 = PrintXpressStationWorker(
        server_url=BASE_URL,
        store=store_pc1,
        ledger=ledger_pc1,
        simulation_mode=True,
    )
    worker_pc1.computer_name = "LAPTOP-8KLP110A"

    ts = int(time.time() * 1000)
    shop_email = f"e2e.verify.{ts}@printxpress.test"
    created_shop_id = None
    created_job_ids = []

    try:
        # Step 0: Provision a legitimately verified active Monthly Plan shop (no subscription bypass)
        order_resp = requests.post(
            f"{BASE_URL}/api/subscription/create-order",
            json={"email": shop_email, "planType": "monthly"},
            timeout=10,
        )
        assert order_resp.status_code == 200 and order_resp.json().get("ok"), (
            f"Subscription create-order failed: {order_resp.text}"
        )
        order_data = order_resp.json()

        verify_resp = requests.post(
            f"{BASE_URL}/api/subscription/verify-payment",
            json={
                "email": shop_email,
                "orderId": order_data["orderId"],
                "signatureToken": order_data["signatureToken"],
                "paymentMethod": "upi",
                "outcome": "success",
                "transactionId": f"E2E-PAY-{ts}",
            },
            timeout=10,
        )
        assert verify_resp.status_code == 200 and verify_resp.json().get("ok"), (
            f"Subscription verify-payment failed: {verify_resp.text}"
        )

        reg_resp = requests.post(
            f"{BASE_URL}/api/auth/register",
            json={
                "email": shop_email,
                "password": "e2ePassword123!",
                "shopName": f"E2E Authorized Print Shop {ts}",
                "location": "Lab Counter 1",
                "upiId": "e2eshop@upi",
                "planName": "Monthly Plan",
            },
            timeout=10,
        )
        assert reg_resp.status_code == 201, f"Authorized shop registration failed: {reg_resp.text}"
        shop_obj = reg_resp.json()["shop"]
        created_shop_id = shop_obj["id"]
        station_code = shop_obj["shopSettings"]["stationCode"]
        assert shop_obj["subscription"]["status"] == "monthly_active", (
            f"Expected active monthly subscription, got {shop_obj['subscription']}"
        )

        passed = 0
        total = 40

        def ok(num: int, title: str, detail: str = "") -> None:
            nonlocal passed
            passed += 1
            print(f"[PASS {num:02d}/{total:02d}] {title} {('— ' + detail) if detail else ''}")

        # 1. Pair a new computer using a valid six-digit code
        code_res = worker_pc1.request_six_digit_pairing_code()
        assert code_res.get("ok") and len(str(code_res.get("code", ""))) == 6, (
            f"Expected 6-digit code: {code_res}"
        )
        six_digit_code = str(code_res["code"])

        web_pair_resp = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={
                "code": " ".join(list(six_digit_code)),
                "email": shop_email,
                "replaceExisting": False,
            },
            timeout=10,
        )
        assert web_pair_resp.status_code == 201, f"Pair failed: {web_pair_resp.text}"
        poll_status = worker_pc1.check_pairing_code_claimed(six_digit_code)
        assert poll_status.get("status") == "paired" and worker_pc1.is_paired(), (
            f"Agent did not receive token: {poll_status}"
        )
        worker_pc1.station_running = True
        device_id = worker_pc1.get_credentials()["deviceId"]
        ok(1, "Pair a new computer using a valid 6-digit code", f"Code={six_digit_code}, Device={device_id}")

        # 2. Reject an invalid pairing code
        invalid_resp = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": "000000", "email": shop_email},
            timeout=10,
        )
        assert invalid_resp.status_code == 404, f"Expected 404 for invalid code, got {invalid_resp.status_code}"
        ok(2, "Reject an invalid 6-digit pairing code", f"HTTP {invalid_resp.status_code}")

        # 3. Reject an expired pairing code
        exp_code_res = worker_pc1.request_six_digit_pairing_code()
        exp_resp = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": exp_code_res["code"], "email": shop_email, "simulateExpired": True},
            timeout=10,
        )
        assert exp_resp.status_code == 410, f"Expected 410 for expired code, got {exp_resp.status_code}"
        ok(3, "Reject an expired 6-digit pairing code", f"HTTP {exp_resp.status_code}")

        # 4. Detect only physical printers (filtering out virtual PDF/XPS/OneNote/Fax) & prevent duplicates
        raw_windows_spooler_feed = [
            {
                "name": "Microsoft Print to PDF",
                "driverName": "Microsoft Print To PDF",
                "portName": "PORTPROMPT:",
                "status": "ONLINE",
            },
            {
                "name": "Microsoft XPS Document Writer",
                "driverName": "Microsoft XPS Document Writer v4",
                "portName": "XPSPort:",
                "status": "ONLINE",
            },
            {
                "name": "Send To OneNote 16",
                "driverName": "Send to Microsoft OneNote 16 Driver",
                "portName": "nul:",
                "status": "ONLINE",
            },
            {
                "name": "Fax",
                "driverName": "Microsoft Shared Fax Driver",
                "portName": "SHRFAX:",
                "attributes": 0x00004000,
                "status": "ONLINE",
            },
            {
                "name": "iR2945(2)",
                "driverName": "Canon Generic Plus UFR II",
                "portName": "USB001",
                "status": "ONLINE",
                "isDefault": True,
                "supportsColor": False,
                "supportsDuplex": True,
                "paperSizes": ["a4", "a3", "letter", "legal"],
            },
            {
                "name": "iR2945(2)",
                "driverName": "Canon Generic Plus UFR II",
                "portName": "USB001",
                "status": "ONLINE",
            },
            {
                "name": "Canon PIXMA G3010 Color",
                "driverName": "Canon G3010 series Printer",
                "portName": "WSD-4891A.001",
                "status": "ONLINE",
                "isDefault": False,
                "supportsColor": True,
                "supportsDuplex": False,
                "paperSizes": ["a4", "letter"],
            },
        ]
        printers = worker_pc1.refresh_printers(simulated_printers=raw_windows_spooler_feed)
        printer_names = [p["name"] for p in printers]
        assert len(printers) == 2, f"Expected 2 deduplicated physical printers, got: {printer_names}"
        assert "Microsoft Print to PDF" not in printer_names
        assert "Microsoft XPS Document Writer" not in printer_names
        assert "Send To OneNote 16" not in printer_names
        assert "Fax" not in printer_names
        assert any(p.get("supportsColor") for p in printers)
        ok(4, "Detect only physical printers, exclude virtual printers & deduplicate", f"Physical={printer_names}")

        # 5. Select main B&W printer and colour printer
        sel_res = worker_pc1.select_printers("iR2945(2)", "Canon PIXMA G3010 Color")
        assert sel_res.get("ok"), f"Select printers failed: {sel_res}"
        ok(5, "Select main B&W printer and colour printer", "Main=iR2945(2), Colour=Canon PIXMA G3010 Color")

        # 6. Perform a test print
        tp_resp = requests.post(
            f"{BASE_URL}/api/agent/test-print",
            json={"email": shop_email, "printerName": "iR2945(2)", "colorMode": "bw"},
            timeout=10,
        )
        assert tp_resp.status_code == 201, f"Test print creation failed: {tp_resp.text}"
        tp_job_id = tp_resp.json()["job"]["id"]
        created_job_ids.append(tp_job_id)
        tp_proc = worker_pc1.poll_and_process_once()
        assert tp_proc.get("ok") and tp_proc.get("jobId") == tp_job_id and tp_proc.get("state") == "COMPLETED", (
            f"Test print failed: {tp_proc}"
        )
        ok(6, "Perform a test print end-to-end", f"Job={tp_job_id} -> {tp_proc['state']} on {tp_proc['printerName']}")

        # 7 & 8. Receive a real print job from the website and print PDF automatically in simulation mode
        real_job_id = f"PX-REAL-{ts % 1000000}"
        created_job_ids.append(real_job_id)
        create_job_resp = requests.post(
            f"{BASE_URL}/api/jobs",
            json={
                "id": real_job_id,
                "stationId": station_code,
                "pickupCode": real_job_id,
                "queueToken": real_job_id,
                "fileName": "Engineering_Thesis_Final.pdf",
                "fileSize": 245760,
                "fileType": "pdf",
                "pageCount": 4,
                "samplePages": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "status": "printing",
                "options": {
                    "colorMode": "color",
                    "paperSize": "a4",
                    "orientation": "portrait",
                    "sides": "duplex",
                    "copies": 2,
                    "pageRange": "1-4",
                    "effectivePages": 4,
                    "paperWeight": "75gsm",
                },
                "pricing": {
                    "perPageRate": 8.0,
                    "pagesCost": 64.0,
                    "paperSurcharge": 0.0,
                    "subtotal": 64.0,
                    "total": 64.0,
                },
                "payment": {
                    "method": "upi",
                    "status": "paid",
                    "paidAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "verifiedByServer": True,
                },
                "customer": {"name": "Aarav Sharma", "phone": "9876543210"},
            },
            timeout=10,
        )
        assert create_job_resp.status_code == 201, f"Real job creation failed: {create_job_resp.text}"
        ok(7, "Receive a real paid print job from the website (active subscription)", f"Job={real_job_id}")

        real_proc = worker_pc1.poll_and_process_once()
        assert (
            real_proc.get("ok")
            and real_proc.get("jobId") == real_job_id
            and real_proc.get("printerName") == "Canon PIXMA G3010 Color"
            and "paper=a4,color,duplex,portrait,2x,1-4" in str(real_proc.get("settingsApplied"))
        ), f"Unexpected real job print result: {real_proc}"
        ok(8, "Print PDF automatically in simulation mode with Colour/Duplex/Copies routing", f"Printer={real_proc['printerName']}, Settings=[{real_proc['settingsApplied']}]")

        # 9. Handle offline printer errors
        offline_job_id = f"PX-OFFLINE-{ts % 1000000}"
        created_job_ids.append(offline_job_id)
        off_create = requests.post(
            f"{BASE_URL}/api/jobs",
            json={
                "id": offline_job_id,
                "stationId": station_code,
                "pickupCode": offline_job_id,
                "fileName": "Offline_Printer_Test.pdf",
                "fileSize": 40960,
                "fileType": "pdf",
                "pageCount": 1,
                "samplePages": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "status": "printing",
                "options": {
                    "colorMode": "bw",
                    "paperSize": "a4",
                    "orientation": "portrait",
                    "sides": "simplex",
                    "copies": 1,
                    "pageRange": "All",
                    "effectivePages": 1,
                    "paperWeight": "75gsm",
                },
                "pricing": {"perPageRate": 2, "pagesCost": 2, "paperSurcharge": 0, "subtotal": 2, "total": 2},
                "payment": {"method": "upi", "status": "paid", "verifiedByServer": True},
                "customer": {"name": "Walk-in", "phone": ""},
            },
            timeout=10,
        )
        assert off_create.status_code == 201, f"Offline job creation failed: {off_create.text}"
        worker_pc1.simulate_printer_offline = True
        offline_proc = worker_pc1.poll_and_process_once()
        worker_pc1.simulate_printer_offline = False
        assert not offline_proc.get("ok") and offline_proc.get("state") == "NEEDS_ATTENTION", (
            f"Expected NEEDS_ATTENTION: {offline_proc}"
        )
        ok(9, "Handle offline printer errors gracefully", f"State={offline_proc['state']}")

        # 10. Handle internet disconnection and automatic recovery
        saved_url = worker_pc1.server_url
        worker_pc1.server_url = "http://127.0.0.1:59999"
        disconnected_failed = False
        try:
            worker_pc1.send_heartbeat()
        except Exception:
            disconnected_failed = True
        worker_pc1.server_url = saved_url
        hb_recovered = worker_pc1.send_heartbeat()
        assert disconnected_failed and hb_recovered.get("ok"), "Should recover cleanly when internet reconnects"
        ok(10, "Handle internet disconnection & automatic reconnection", "Heartbeat recovered after connection restored")

        # 11. Recover after agent restart (jobs in PRINT_SUBMITTED marked UNCERTAIN)
        crash_job_id = f"PX-CRASH-{ts % 1000000}"
        ledger_pc1.record_job_state(
            crash_job_id, "PRINT_SUBMITTED", file_name="InFlight_Job.pdf", printer_name="iR2945(2)"
        )
        recovered_list = ledger_pc1.recover_interrupted_jobs()
        assert any(r["job_id"] == crash_job_id for r in recovered_list)
        assert ledger_pc1.get_job_state(crash_job_id) == "UNCERTAIN"
        ok(11, "Recover after agent restart without duplicating in-flight spooler jobs", f"{crash_job_id} -> UNCERTAIN")

        # 12. Prevent duplicate printing (LocalJobLedger + atomic backend claim lock)
        assert ledger_pc1.is_job_already_printed_or_submitted(real_job_id) is True
        assert ledger_pc1.is_job_already_printed_or_submitted(crash_job_id) is True
        ok(12, "Prevent duplicate printing via local SQLite ledger & atomic claim lock", f"Blocked duplicate print for {real_job_id}")

        # 13. Display accurate agent health on the website
        state_resp = requests.get(f"{BASE_URL}/api/state?email={shop_email}", timeout=10).json()
        devices = state_resp.get("shop", {}).get("agentDevices", [])
        pc1_health = next((d for d in devices if d["deviceId"] == device_id), None)
        assert pc1_health is not None, "Paired device missing from /api/state"
        assert pc1_health["status"] == "online"
        assert pc1_health["agentName"] == "Desktop app · LAPTOP-8KLP110A"
        assert pc1_health["agentVersion"] == "3.8.2"
        assert pc1_health["mainPrinter"] == "iR2945(2)"
        assert pc1_health["colorPrinter"] == "Canon PIXMA G3010 Color"
        assert pc1_health["maskedKey"].startswith("pxa_") and pc1_health["maskedKey"].endswith("...")
        ok(13, "Display accurate live agent health on the website", f"{pc1_health['agentName']} | Key={pc1_health['maskedKey']}")

        # 17 (before key rotation/revocation). Multi-printer routing + A3/Letter/Landscape/3x/Duplex
        bw_multi_id = f"PX-MULTI-BW-{ts % 1000000}"
        created_job_ids.append(bw_multi_id)
        bw_create = requests.post(
            f"{BASE_URL}/api/jobs",
            json={
                "id": bw_multi_id,
                "stationId": station_code,
                "pickupCode": bw_multi_id,
                "fileName": "Circuit_Blueprint_A3.pdf",
                "fileSize": 102400,
                "fileType": "pdf",
                "pageCount": 5,
                "samplePages": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "status": "printing",
                "options": {
                    "colorMode": "bw",
                    "paperSize": "a3",
                    "orientation": "landscape",
                    "sides": "duplex",
                    "copies": 3,
                    "pageRange": "1-2,5",
                    "effectivePages": 3,
                    "paperWeight": "75gsm",
                },
                "pricing": {"perPageRate": 3, "pagesCost": 27, "paperSurcharge": 0, "subtotal": 27, "total": 27},
                "payment": {"method": "upi", "status": "paid", "verifiedByServer": True},
                "customer": {"name": "Meera Nair", "phone": ""},
            },
            timeout=10,
        )
        assert bw_create.status_code == 201
        bw_proc = worker_pc1.poll_and_process_once()
        assert (
            bw_proc.get("ok")
            and bw_proc.get("printerName") == "iR2945(2)"
            and "paper=a3,monochrome,duplex,landscape,3x,1-2,5" in str(bw_proc.get("settingsApplied"))
        ), f"Multi-printer B&W A3 Duplex check failed: {bw_proc}"
        ok(14, "Multi-printer routing (B&W A3 Landscape Duplex 3x -> iR2945(2))", f"Settings=[{bw_proc['settingsApplied']}]")

        # 15. Printer disconnect/offline -> reconnect recovery
        offline_feed = [
            {**p, "status": "OFFLINE"} if p["name"] == "iR2945(2)" else p
            for p in raw_windows_spooler_feed
        ]
        worker_pc1.refresh_printers(simulated_printers=offline_feed, sync_to_server=True)
        assert worker_pc1.main_printer_status == "OFFLINE"

        # Job sent while main printer is disconnected must report NEEDS_ATTENTION
        disc_job_id = f"PX-DISC-{ts % 1000000}"
        created_job_ids.append(disc_job_id)
        requests.post(
            f"{BASE_URL}/api/jobs",
            json={
                "id": disc_job_id,
                "stationId": station_code,
                "pickupCode": disc_job_id,
                "fileName": "Reconnect_Retry_Doc.pdf",
                "fileSize": 32768,
                "fileType": "pdf",
                "pageCount": 1,
                "samplePages": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "status": "printing",
                "options": {
                    "colorMode": "bw",
                    "paperSize": "letter",
                    "orientation": "portrait",
                    "sides": "simplex",
                    "copies": 1,
                    "pageRange": "All",
                    "effectivePages": 1,
                    "paperWeight": "75gsm",
                },
                "pricing": {"perPageRate": 2, "pagesCost": 2, "paperSurcharge": 0, "subtotal": 2, "total": 2},
                "payment": {"method": "upi", "status": "paid", "verifiedByServer": True},
                "customer": {"name": "Kiran", "phone": ""},
            },
            timeout=10,
        )
        disc_proc = worker_pc1.poll_and_process_once()
        assert not disc_proc.get("ok") and disc_proc.get("state") == "NEEDS_ATTENTION"
        ok(15, "Printer disconnect detection -> NEEDS_ATTENTION without false success", f"Job={disc_job_id}")

        # 16. Reconnect printer -> sync ONLINE -> release/retry job -> completes cleanly
        worker_pc1.refresh_printers(simulated_printers=raw_windows_spooler_feed, sync_to_server=True)
        assert worker_pc1.main_printer_status == "ONLINE"
        rel_resp = requests.post(f"{BASE_URL}/api/jobs/{disc_job_id}/release", json={}, timeout=10)
        assert rel_resp.status_code == 200 and rel_resp.json().get("ok"), f"Release failed: {rel_resp.text}"
        retry_proc = worker_pc1.poll_and_process_once()
        assert retry_proc.get("ok") and retry_proc.get("state") == "COMPLETED", f"Retry failed: {retry_proc}"
        ok(16, "Printer reconnect & job retry after admin release", f"Job={disc_job_id} -> COMPLETED on {retry_proc['printerName']}")

        # 17. Verify UNCERTAIN crash job is NEVER auto-reprinted even if server offers it
        uncertain_srv_id = f"PX-UNCERTAIN-{ts % 1000000}"
        created_job_ids.append(uncertain_srv_id)
        requests.post(
            f"{BASE_URL}/api/jobs",
            json={
                "id": uncertain_srv_id,
                "stationId": station_code,
                "pickupCode": uncertain_srv_id,
                "fileName": "Crash_Guarded.pdf",
                "fileSize": 20480,
                "fileType": "pdf",
                "pageCount": 1,
                "samplePages": [],
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "status": "printing",
                "options": {
                    "colorMode": "bw",
                    "paperSize": "a4",
                    "orientation": "portrait",
                    "sides": "simplex",
                    "copies": 1,
                    "pageRange": "All",
                    "effectivePages": 1,
                    "paperWeight": "75gsm",
                },
                "pricing": {"perPageRate": 2, "pagesCost": 2, "paperSurcharge": 0, "subtotal": 2, "total": 2},
                "payment": {"method": "upi", "status": "paid", "verifiedByServer": True},
                "customer": {"name": "Safe Guard", "phone": ""},
            },
            timeout=10,
        )
        ledger_pc1.record_job_state(uncertain_srv_id, "PRINT_SUBMITTED", file_name="Crash_Guarded.pdf", printer_name="iR2945(2)")
        ledger_pc1.recover_interrupted_jobs()
        dup_guard_res = worker_pc1.poll_and_process_once()
        assert dup_guard_res.get("duplicatePrevented") is True and dup_guard_res.get("ledgerState") == "UNCERTAIN", (
            f"UNCERTAIN duplicate guard failed: {dup_guard_res}"
        )
        synced_uncertain = worker_pc1.sync_uncertain_jobs_to_server()
        assert synced_uncertain >= 1, f"Expected UNCERTAIN job sync >= 1, got {synced_uncertain}"
        ok(17, "Block duplicate print & sync UNCERTAIN crash-recovered jobs on startup", f"Job={uncertain_srv_id} blocked & synced ({synced_uncertain})")

        # 14 -> 18. Rotate agent credentials WITH valid Bearer authentication and confirm old credentials stop working immediately
        old_token = worker_pc1.get_credentials()["accessToken"]
        rot_resp = requests.post(
            f"{BASE_URL}/api/agent/rotate-key",
            headers={"Authorization": f"Bearer {old_token}"},
            json={"deviceId": pc1_health["deviceId"], "email": shop_email},
            timeout=10,
        )
        assert rot_resp.status_code == 200 and rot_resp.json().get("ok"), f"Key rotation failed: {rot_resp.text}"
        new_token = rot_resp.json()["accessToken"]
        old_token_check = requests.post(
            f"{BASE_URL}/api/agent/heartbeat",
            headers={"Authorization": f"Bearer {old_token}"},
            json={},
            timeout=10,
        )
        assert old_token_check.status_code == 401
        new_token_check = requests.post(
            f"{BASE_URL}/api/agent/heartbeat",
            headers={"Authorization": f"Bearer {new_token}"},
            json={},
            timeout=10,
        )
        assert new_token_check.status_code == 200
        ok(18, "Rotate agent credentials with Bearer auth & invalidate old token", f"Old -> 401, New ({rot_resp.json()['maskedKey']}) -> 200")

        # 15 -> 19. Revoke a device and confirm access is blocked immediately
        rev_resp = requests.post(
            f"{BASE_URL}/api/agent/revoke",
            json={"deviceId": pc1_health["deviceId"], "email": shop_email},
            timeout=10,
        )
        assert rev_resp.status_code == 200 and rev_resp.json().get("ok"), f"Revoke failed: {rev_resp.text}"
        revoked_check = requests.post(
            f"{BASE_URL}/api/agent/heartbeat",
            headers={"Authorization": f"Bearer {new_token}"},
            json={},
            timeout=10,
        )
        assert revoked_check.status_code == 401
        ok(19, "Revoke a device & confirm access is blocked immediately", f"Revoked {pc1_health['deviceId']} -> HTTP 401")

        # 16 -> 20. Verify installer download refuses unsigned/native binaries & validates signed Inno Setup manifest
        public_setup_path = AGENT_DIR.parent / "public" / "downloads" / "PrintXpress-Setup.exe"
        dist_setup_path = AGENT_DIR / "dist" / "PrintXpress-Setup.exe"
        native_exe_path = AGENT_DIR / "dist" / "PrintXpressNative.exe"
        template_bin_path = AGENT_DIR / "installer" / "PrintXpressTemplate.bin"

        dl_inst = requests.get(f"{BASE_URL}/api/agent/download-installer", timeout=10)
        if public_setup_path.exists():
            assert dl_inst.status_code == 200, f"Published signed installer download failed: {dl_inst.status_code}"
            assert dl_inst.content[:2] == b"MZ" and b"PE\x00\x00" in dl_inst.content[:256]
            assert "PrintXpress-Setup.exe" in dl_inst.headers.get("Content-Disposition", "")
            ok_sig, sig_msg = has_embedded_authenticode_signature(public_setup_path)
            assert ok_sig, f"Published public installer is unsigned: {sig_msg}"
            pub_sha = hashlib.sha256(dl_inst.content).hexdigest()
            for non_inst in (native_exe_path, template_bin_path):
                if non_inst.exists():
                    assert hashlib.sha256(non_inst.read_bytes()).hexdigest() != pub_sha, (
                        f"Public download must NEVER equal raw native launcher {non_inst}"
                    )
            if dist_setup_path.exists():
                assert hashlib.sha256(dist_setup_path.read_bytes()).hexdigest() == pub_sha
            dl_detail = f"Signed PE size={len(dl_inst.content)} bytes"
        else:
            # On Linux (without Windows Inno Setup + Authenticode signing), endpoint must refuse serving native/unsigned binary
            assert dl_inst.status_code in (404, 503), (
                f"Expected 404/503 when signed Inno Setup installer is not published yet, got {dl_inst.status_code}"
            )
            assert not (dist_setup_path.exists() and not has_embedded_authenticode_signature(dist_setup_path)[0]), (
                "Unsigned PrintXpress-Setup.exe must not be staged as final installer"
            )
            dl_detail = f"Unsigned/native download blocked cleanly (HTTP {dl_inst.status_code})"

        iss_text = (AGENT_DIR / "installer" / "PrintXpress-Setup.iss").read_text(encoding="utf-8")
        for req_file in ("main.py", "gui_app.py", "background_service.py", "printer_discovery.py", "pdf_engine.py", "ledger.py", "security_store.py", "http_client.py", "diagnostics.py", "requirements.txt"):
            assert req_file in iss_text, f"Missing {req_file} in PrintXpress-Setup.iss"
        ok(20, "Verify signed-only installer download guard & Inno Setup manifest", dl_detail)

        # 21. Verify CLI entry point & credential encryption fallback without external pip deps
        cli_proc = subprocess.run(
            [sys.executable, str(AGENT_DIR / "main.py"), "--list-printers"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert cli_proc.returncode == 0 and '"ok": true' in cli_proc.stdout, (
            f"CLI --list-printers failed: {cli_proc.stderr}"
        )
        assert mask_secret_key("pxa_1234567890abcdef") == "pxa_12..."
        assert store_pc1.load_credentials()["deviceId"] == device_id
        ok(21, "Verify CLI (--list-printers) & encrypted credential store round-trip", "No missing imports")

        # 22. Verify honest environment compatibility check & 7-field physical printer hardware audit
        env_res = check_windows_environment()
        assert "checks" in env_res and "os_windows_x64" in env_res["checks"]
        if sys.platform != "win32":
            assert env_res["environment"]["status"] == "NON_WINDOWS_ENV"
            assert env_res["checks"]["windows_dpapi"]["status"] == "SKIPPED_NON_WINDOWS"
            assert env_res["checks"]["windows_print_spooler"]["status"] == "SKIPPED_NON_WINDOWS"

        audit_res = audit_physical_printers(simulated_printers=raw_windows_spooler_feed)
        assert audit_res["ok"] and audit_res["physicalPrinterCount"] == 2
        for prow in audit_res["printers"]:
            for field in ("name", "driver", "port", "connectionType", "status", "supportsColor", "supportsDuplex", "paperSizes", "isDefault"):
                assert field in prow, f"Missing hardware audit field {field}"
        ok(22, "Verify honest Windows compatibility check & 7-field physical printer audit", f"OS={env_res['environment']['status']}, Printers={audit_res['physicalPrinterCount']}")

        # 23. Verify diagnostics 5-case print test suite & virtual/non-Windows failure safety
        suite_res = run_hardware_test_suite(
            bw_printer="iR2945(2)",
            color_printer="Canon PIXMA G3010 Color",
            simulation_mode=True,
            simulated_printers=raw_windows_spooler_feed,
        )
        assert suite_res["ok"] and len(suite_res["cases"]) == 5, f"Hardware test suite failed: {suite_res}"

        virt_reject = run_hardware_test_print("Microsoft Print to PDF", simulation_mode=True)
        assert not virt_reject["ok"] and "virtual printer" in str(virt_reject.get("error", "")).lower()

        if sys.platform != "win32":
            real_hw_refusal = run_hardware_test_print("iR2945(2)", simulation_mode=False)
            assert not real_hw_refusal["ok"], "Non-Windows OS must not report fake physical print success"
        ok(23, "Verify B&W/Colour/A4/2x-Copies/Duplex suite & virtual/non-Windows safety guards", "5/5 suite cases + guards verified")

        # 24. Verify production HTTPS URL enforcement in worker and installer builder + diagnostics CLI flags
        assert is_secure_server_url("https://printxpress.ai.studio") is True
        assert is_secure_server_url("http://127.0.0.1:3000") is True
        assert is_secure_server_url("http://printxpress.ai.studio") is False

        rejected_insecure = False
        try:
            PrintXpressStationWorker("http://example.com", store=store_pc1, ledger=ledger_pc1)
        except ValueError:
            rejected_insecure = True
        assert rejected_insecure, "Worker must reject non-localhost http:// URLs"

        rejected_installer_http = False
        try:
            _validate_installer_server_url("http://example.com")
        except ValueError:
            rejected_installer_http = True
        assert rejected_installer_http, "Installer builder must reject non-localhost http:// URLs"
        assert _validate_installer_server_url("https://custom-host.run.app") == "https://custom-host.run.app"

        hw_cli = subprocess.run(
            [sys.executable, str(AGENT_DIR / "main.py"), "--hardware-audit"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert hw_cli.returncode == 0 and '"physicalPrinterCount"' in hw_cli.stdout
        sim_tp_cli = subprocess.run(
            [sys.executable, str(AGENT_DIR / "main.py"), "--test-print", "--printer", "iR2945(2)", "--simulate"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert sim_tp_cli.returncode == 0 and '"state": "COMPLETED"' in sim_tp_cli.stdout
        ok(24, "Verify production HTTPS enforcement & diagnostics CLI flags", "HTTP rejected; CLI flags verified")

        # 25. Verify agent pauses polling cleanly (auth_revoked=True) and scrubs tokens on HTTP 401
        synced_creds = store_pc1.load_credentials() or {}
        synced_creds["accessToken"] = new_token
        store_pc1.save_credentials(synced_creds)

        worker_pc1.station_running = True
        worker_pc1.auth_revoked = False
        hb_401 = worker_pc1.send_heartbeat()
        assert not hb_401.get("ok") and hb_401.get("status_code") == 401, f"Expected 401 heartbeat, got {hb_401}"
        assert worker_pc1.auth_revoked is True and worker_pc1.station_running is False
        assert not worker_pc1.is_paired(), "Revoked heartbeat must scrub local accessToken"

        synced_creds["accessToken"] = new_token
        store_pc1.save_credentials(synced_creds)
        worker_pc1.station_running = True
        worker_pc1.auth_revoked = False
        poll_401 = worker_pc1.poll_and_process_once()
        assert not poll_401.get("ok") and poll_401.get("status_code") == 401, f"Expected 401 poll, got {poll_401}"
        assert worker_pc1.auth_revoked is True and worker_pc1.station_running is False
        assert not worker_pc1.is_paired(), "Revoked poll must scrub local accessToken"
        ok(25, "Verify agent pauses station (auth_revoked=True) & scrubs tokens on HTTP 401", "Heartbeat + poll 401 verified")

        # 26. Verify main.py --check-env reports honest diagnostics status
        env_cli = subprocess.run(
            [sys.executable, str(AGENT_DIR / "main.py"), "--check-env"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert '"os_windows_x64"' in env_cli.stdout and '"windows_dpapi"' in env_cli.stdout
        ok(26, "Verify main.py --check-env CLI diagnostic output", f"Exit={env_cli.returncode} (expected non-zero on Linux)")

        # 27. Security Regression: Revoked, rotated, and forged tokens + metadata-only recovery MUST be rejected (HTTP 401)
        recovery_payload = {
            "computerName": "LAPTOP-8KLP110A",
            "mainPrinter": "iR2945(2)",
            "colorPrinter": "Canon PIXMA G3010 Color",
            "discoveredPrinters": ["iR2945(2)", "Canon PIXMA G3010 Color"],
        }
        for label, bad_tok in (
            ("revoked", new_token),
            ("rotated-old", old_token),
            ("forged", f"pxa_restored_{ts}_fake"),
        ):
            r_hb = requests.post(
                f"{BASE_URL}/api/agent/heartbeat",
                headers={"Authorization": f"Bearer {bad_tok}"},
                json=recovery_payload,
                timeout=10,
            )
            assert r_hb.status_code == 401 and r_hb.json().get("ok") is False, (
                f"Token ({label}) bypassed heartbeat rejection: {r_hb.status_code} {r_hb.text}"
            )
            if label == "revoked":
                assert r_hb.json().get("revoked") is True, f"Expected revoked=True flag, got {r_hb.json()}"

        for ep, body in (
            ("/api/agent/printers", {"discoveredPrinters": ["iR2945(2)"]}),
            ("/api/agent/refresh-printers", {"email": shop_email}),
            ("/api/agent/test-print", {"email": shop_email, "printerName": "iR2945(2)"}),
            ("/api/agent/rotate-key", {"deviceId": device_id, "email": shop_email}),
        ):
            r_ep = requests.post(
                f"{BASE_URL}{ep}",
                headers={"Authorization": f"Bearer {new_token}"},
                json=body,
                timeout=10,
            )
            assert r_ep.status_code == 401, f"Revoked bearer allowed on {ep}: {r_ep.status_code} {r_ep.text}"

        pr_state = requests.get(f"{BASE_URL}/api/agent/printers?email={shop_email}", timeout=10)
        assert pr_state.status_code == 200 and pr_state.json().get("deviceId") is None, (
            f"Revoked device unexpectedly active after recovery attempts: {pr_state.json()}"
        )
        ok(27, "Reject revoked/rotated/forged token recovery & block revoked Bearer across endpoints", "All bypass vectors -> 401")

        # 28. Security Regression: DPAPI store corrupted/truncated/non-dict resilience & token scrubbing
        import base64
        corrupt_store_path = temp_root / "corrupt_test.dpapi"
        corrupt_store = SecureCredentialStore(corrupt_store_path)
        for bad_raw in (
            b"",
            b"PLAINTEXT_NOT_ENCRYPTED",
            b"DPAPI:not_valid_base64!!!",
            b"DPAPI:" + base64.b64encode(b"too-short"),
            b"OBF1:" + base64.b64encode(b"corrupted-cipher"),
        ):
            corrupt_store_path.write_bytes(bad_raw)
            assert corrupt_store.load_credentials() is None, f"Corrupt blob should return None: {bad_raw!r}"

        roundtrip_store = SecureCredentialStore(temp_root / "roundtrip.dpapi")
        roundtrip_store.save_credentials(
            {
                "serverUrl": BASE_URL,
                "shopName": "Test Shop",
                "deviceId": "DEV-RT-1",
                "accessToken": "pxa_secret_token_value",
                "refreshToken": "pxr_secret_refresh_value",
                "maskedKey": "pxa_se...",
                "mainPrinter": "iR2945(2)",
                "colorPrinter": "Canon PIXMA G3010 Color",
                "autoStart": True,
            }
        )
        assert not (temp_root / "roundtrip.dpapi.tmp").exists()
        loaded_rt = roundtrip_store.load_credentials()
        assert loaded_rt and loaded_rt["accessToken"] == "pxa_secret_token_value"
        roundtrip_store.clear_auth_tokens()
        after_scrub = roundtrip_store.load_credentials()
        assert after_scrub and not after_scrub.get("accessToken") and not after_scrub.get("refreshToken")
        assert "deviceId" not in after_scrub and "maskedKey" not in after_scrub
        assert after_scrub["mainPrinter"] == "iR2945(2)" and after_scrub["serverUrl"] == BASE_URL

        from security_store import _dpapi_encrypt
        corrupt_store_path.write_bytes(_dpapi_encrypt(b'["not-a-dict"]'))
        assert corrupt_store.load_credentials() is None, "Non-dict decrypted payload must return None"
        ok(28, "Verify DPAPI store handles corrupted/truncated blobs & atomic token scrub safely", "6 corrupt cases + scrub verified")

        # 29. Security Regression: Native C launcher DPAPI unification & legacy config.ini removal check
        native_c = (AGENT_DIR / "installer" / "PrintXpressNative.c").read_text(encoding="utf-8")
        build_py = (AGENT_DIR / "installer" / "build_installer.py").read_text(encoding="utf-8")
        for req_symbol in (
            "<wincrypt.h>",
            "CryptProtectData",
            "CryptUnprotectData",
            "CRYPTPROTECT_UI_FORBIDDEN",
            "\\\\PrintXpressAgent",
            "credentials.dpapi",
            "SecureWipeAndDeleteFile",
            "IsSecureServerUrlA",
            "PerformWinHttpRequestEx",
            "WM_CLOUD_UNPAIRED",
        ):
            assert req_symbol in native_c, f"Missing security symbol {req_symbol} in PrintXpressNative.c"
        assert "-lcrypt32" in build_py, "build_installer.py must link -lcrypt32 for Windows DPAPI"
        ok(29, "Verify native C launcher DPAPI integration, legacy wipe & Crypt32 linkage", "All security primitives present")

        # 30. Security Regression: Restarted worker remains safely paused after 401 revocation
        worker_restarted = PrintXpressStationWorker(
            server_url=BASE_URL,
            store=store_pc1,
            ledger=ledger_pc1,
            simulation_mode=True,
        )
        assert not worker_restarted.is_paired(), "Restarted worker must remain unpaired after 401 token scrub"
        restart_poll = worker_restarted.poll_and_process_once()
        assert not restart_poll.get("ok"), f"Unpaired restarted worker should not poll queue: {restart_poll}"
        ok(30, "Verify restarted agent stays safely unpaired/paused after auth revocation", "Queue polling blocked until re-pair")

        # 31. Release Hardening: Installer manifests, provenance verification, uninstall cleanup & RC documentation
        iss_full = (AGENT_DIR / "installer" / "PrintXpress-Setup.iss").read_text(encoding="utf-8")
        bat_full = (AGENT_DIR / "installer" / "build_windows_agent.bat").read_text(encoding="utf-8")
        assert "[UninstallDelete]" in iss_full and "credentials.dpapi" in iss_full
        assert "agent_ledger.sqlite3" in iss_full and "PrintXpressNative.exe" in iss_full
        assert "signtool" in bat_full and "PX_SIGN_CERT_SHA1" in bat_full and "--require-native-compile" in bat_full
        assert "--verify-only" in bat_full and "signtool verify /pa /v" in bat_full
        for req_doc in (
            "WINDOWS_INSTALLATION_GUIDE.md",
            "WINDOWS_10_COMPATIBILITY.md",
            "WINDOWS_11_COMPATIBILITY.md",
            "HARDWARE_TESTING_GUIDE.md",
            "PRODUCTION_RELEASE_CHECKLIST.md",
        ):
            doc_path = AGENT_DIR / req_doc
            assert doc_path.exists() and doc_path.stat().st_size > 200, f"Missing/empty RC doc {req_doc}"

        # Confirm verify_native_template never silently accepts an outdated pre-DPAPI template
        ver_state = verify_native_template(require_match=False)
        if not ver_state["ok"]:
            refused_stale = False
            try:
                verify_native_template(require_match=True)
            except RuntimeError:
                refused_stale = True
            assert refused_stale, "verify_native_template(require_match=True) must reject unverified/outdated template"
        for req_asset in ("app.manifest", "PrintXpressResource.rc", "app.ico"):
            assert (AGENT_DIR / "installer" / req_asset).exists(), f"Missing installer asset {req_asset}"
        ok(31, "Verify installer completeness, source/binary provenance guard & RC docs", "ISS + BAT + 5 RC docs verified")

        # 32. Security Regression: Unauthenticated / fallback token rotation vectors MUST all return 401 and preserve stored token hashes
        store_pc2 = SecureCredentialStore(temp_root / "pc2_creds.dpapi")
        ledger_pc2 = LocalJobLedger(temp_root / "pc2_ledger.sqlite3")
        worker_pc2 = PrintXpressStationWorker(
            server_url=BASE_URL,
            store=store_pc2,
            ledger=ledger_pc2,
            simulation_mode=True,
        )
        worker_pc2.computer_name = "COUNTER-PC-ROT-SEC"
        c2_res = worker_pc2.request_six_digit_pairing_code()
        assert c2_res.get("ok"), f"PC2 code gen failed: {c2_res}"
        c2_code = str(c2_res["code"])
        pair2 = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": c2_code, "email": shop_email, "replaceExisting": False},
            timeout=10,
        )
        assert pair2.status_code == 201, f"PC2 pair failed: {pair2.text}"
        claim2 = worker_pc2.check_pairing_code_claimed(c2_code)
        assert claim2.get("status") == "paired", f"PC2 claim failed: {claim2}"
        creds2 = worker_pc2.get_credentials()
        dev_id_2 = creds2["deviceId"]
        acc_tok_1 = creds2["accessToken"]
        ref_tok_1 = creds2["refreshToken"]

        for rot_endpoint in ("/api/agent/rotate-key", "/api/agent/token/rotate"):
            bad_cases = [
                ("empty_body", {}, {}),
                ("deviceId_only", {}, {"deviceId": dev_id_2}),
                ("email_only", {}, {"email": shop_email}),
                ("deviceId_and_email_no_auth", {}, {"deviceId": dev_id_2, "email": shop_email}),
                ("invalid_refreshToken", {}, {"deviceId": dev_id_2, "refreshToken": "pxr_invalid_999999"}),
                ("missing_deviceId_with_refresh", {}, {"refreshToken": ref_tok_1}),
                ("forged_bearer", {"Authorization": "Bearer pxa_forged_bad_token"}, {"deviceId": dev_id_2}),
                ("mismatched_deviceId_bearer", {"Authorization": f"Bearer {acc_tok_1}"}, {"deviceId": "DEV-WRONG-PC"}),
            ]
            for label, hdrs, body in bad_cases:
                r_bad = requests.post(
                    f"{BASE_URL}{rot_endpoint}",
                    headers=hdrs,
                    json=body,
                    timeout=10,
                )
                assert r_bad.status_code == 401, (
                    f"{rot_endpoint} accepted {label} (expected 401, got {r_bad.status_code}): {r_bad.text}"
                )

        # Confirm failed rotation attempts did NOT overwrite stored token hashes
        hb_intact = requests.post(
            f"{BASE_URL}/api/agent/heartbeat",
            headers={"Authorization": f"Bearer {acc_tok_1}"},
            json={},
            timeout=10,
        )
        assert hb_intact.status_code == 200, f"Original Bearer token altered by failed rotations: {hb_intact.text}"
        ok(32, "Reject unauthenticated/invalid rotation across both endpoints & preserve hashes", "16 attack vectors -> 401; hash intact")

        # 33. Security Regression: Valid Method B (deviceId+refreshToken) & Method A (Bearer) rotation + old token invalidation + revoked rejection
        rot_ref_res = requests.post(
            f"{BASE_URL}/api/agent/rotate-key",
            json={"deviceId": dev_id_2, "refreshToken": ref_tok_1},
            timeout=10,
        )
        assert rot_ref_res.status_code == 200 and rot_ref_res.json().get("ok"), (
            f"Valid deviceId+refreshToken rotation failed: {rot_ref_res.text}"
        )
        acc_tok_2 = rot_ref_res.json()["accessToken"]
        ref_tok_2 = rot_ref_res.json()["refreshToken"]

        # Old accessToken and old refreshToken must now both return 401
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/heartbeat",
                headers={"Authorization": f"Bearer {acc_tok_1}"},
                json={},
                timeout=10,
            ).status_code
            == 401
        )
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/rotate-key",
                json={"deviceId": dev_id_2, "refreshToken": ref_tok_1},
                timeout=10,
            ).status_code
            == 401
        )

        # Method A on /api/agent/token/rotate with acc_tok_2 -> 200
        rot_bearer_res = requests.post(
            f"{BASE_URL}/api/agent/token/rotate",
            headers={"Authorization": f"Bearer {acc_tok_2}"},
            json={},
            timeout=10,
        )
        assert rot_bearer_res.status_code == 200 and rot_bearer_res.json().get("ok"), (
            f"Valid Bearer /api/agent/token/rotate failed: {rot_bearer_res.text}"
        )
        acc_tok_3 = rot_bearer_res.json()["accessToken"]
        ref_tok_3 = rot_bearer_res.json()["refreshToken"]

        # Previous acc_tok_2 and ref_tok_2 now rejected (401), acc_tok_3 active (200)
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/token/rotate",
                headers={"Authorization": f"Bearer {acc_tok_2}"},
                json={},
                timeout=10,
            ).status_code
            == 401
        )
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/heartbeat",
                headers={"Authorization": f"Bearer {acc_tok_3}"},
                json={},
                timeout=10,
            ).status_code
            == 200
        )

        # Revoke PC2 and verify BOTH Bearer and refreshToken rotation fail with 401
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/revoke",
                json={"deviceId": dev_id_2, "email": shop_email},
                timeout=10,
            ).status_code
            == 200
        )
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/rotate-key",
                headers={"Authorization": f"Bearer {acc_tok_3}"},
                json={},
                timeout=10,
            ).status_code
            == 401
        )
        assert (
            requests.post(
                f"{BASE_URL}/api/agent/token/rotate",
                json={"deviceId": dev_id_2, "refreshToken": ref_tok_3},
                timeout=10,
            ).status_code
            == 401
        )
        ok(33, "Verify valid refreshToken & Bearer rotation, old-token & revoked-device 401", "Method A + B + revocation verified")

        # 34. Security Regression: Expired access token rotation MUST return HTTP 401 (isolated test instance)
        iso_data_dir = temp_root / "isolated_expired_db"
        iso_data_dir.mkdir(parents=True, exist_ok=True)
        expired_tok = f"pxa_expired_{ts}"
        expired_tok_hash = hashlib.sha256(expired_tok.encode("utf-8")).hexdigest()
        expired_ref_hash = hashlib.sha256(f"pxr_expired_{ts}".encode("utf-8")).hexdigest()
        iso_db = {
            "platformSettings": {
                "planPaymentUpiId": "printxpress@upi",
                "adminEmail": "admin@printxpress.test",
                "adminPassword": "testpassword",
                "testClockOffsetMs": 0,
            },
            "shops": [
                {
                    "id": "SHOP-EXP-TEST",
                    "email": "expired.test@printxpress.test",
                    "password": "hashed_test_password",
                    "shopSettings": {"shopName": "Isolated Test Shop", "stationCode": "ISO-01"},
                    "pricingConfig": {},
                    "printers": [],
                    "subscription": {
                        "userId": "SHOP-EXP-TEST",
                        "email": "expired.test@printxpress.test",
                        "currentPlan": "monthly",
                        "planDisplayName": "Monthly Plan",
                        "priceInr": 149,
                        "status": "monthly_active",
                        "trialUsed": True,
                        "subscriptionStartAt": "2025-01-01T00:00:00.000Z",
                        "subscriptionEndAt": "2099-01-01T00:00:00.000Z",
                        "updatedAt": "2025-01-01T00:00:00.000Z",
                    },
                    "createdAt": "2025-01-01T00:00:00.000Z",
                }
            ],
            "jobs": [],
            "usedTrialEmails": ["expired.test@printxpress.test"],
            "transactions": [],
            "processedTransactionIds": [],
            "pendingOrders": [],
            "agentPairingCodes": [],
            "agentDevices": [
                {
                    "deviceId": "DEV-EXPIRED-1",
                    "shopId": "SHOP-EXP-TEST",
                    "shopEmail": "expired.test@printxpress.test",
                    "stationCode": "ISO-01",
                    "computerName": "EXPIRED-TEST-PC",
                    "status": "online",
                    "revoked": False,
                    "accessTokenHash": expired_tok_hash,
                    "refreshTokenHash": expired_ref_hash,
                    "previousAccessTokenHashes": [],
                    "accessTokenExpiresAt": "2020-01-01T00:00:00.000Z",
                    "maskedKey": "pxa_ex...",
                }
            ],
        }
        (iso_data_dir / "printxpress-db.json").write_text(json.dumps(iso_db, indent=2), encoding="utf-8")
        iso_port = _alloc_free_port()
        iso_env = os.environ.copy()
        iso_env["PORT"] = str(iso_port)
        iso_env["NODE_ENV"] = "production"
        iso_env["PRINTXPRESS_DATA_DIR"] = str(iso_data_dir)
        iso_proc = subprocess.Popen(
            ["npx", "tsx", "server.ts"],
            cwd=str(AGENT_DIR.parent),
            env=iso_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        try:
            iso_ready = False
            for _ in range(30):
                if iso_proc.poll() is not None:
                    break
                try:
                    hc = requests.get(f"http://127.0.0.1:{iso_port}/api/state", timeout=1)
                    if hc.status_code == 200:
                        iso_ready = True
                        break
                except Exception:
                    time.sleep(0.25)
            assert iso_ready, f"Isolated test server did not become ready on port {iso_port}"

            for ep in ("/api/agent/rotate-key", "/api/agent/token/rotate"):
                r_exp = requests.post(
                    f"http://127.0.0.1:{iso_port}{ep}",
                    headers={"Authorization": f"Bearer {expired_tok}"},
                    json={"deviceId": "DEV-EXPIRED-1"},
                    timeout=5,
                )
                assert r_exp.status_code == 401, (
                    f"Expired accessToken allowed on {ep}: {r_exp.status_code} {r_exp.text}"
                )
        finally:
            _stop_proc_tree(iso_proc)
        ok(34, "Verify expired accessToken rotation returns HTTP 401", "Isolated server test -> 401 on both routes")

        # 35. Security Regression: Windows DPAPI failure MUST fail closed (never fall back to ENV1:) & clean .dpapi.tmp
        dpapi_fail_path = temp_root / "win_fail_closed.dpapi"
        dpapi_fail_store = SecureCredentialStore(dpapi_fail_path)

        class _FakeWinFunc:
            def __init__(self, impl):
                self._impl = impl
                self.argtypes = None
                self.restype = None

            def __call__(self, *args, **kwargs):
                return self._impl(*args, **kwargs)

        fake_kernel32_fail = mock.MagicMock()
        fake_kernel32_fail.LocalFree = _FakeWinFunc(lambda ptr: 0)
        fake_kernel32_fail.GetLastError = _FakeWinFunc(lambda: 5)

        fake_crypt32_fail = mock.MagicMock()
        fake_crypt32_fail.CryptProtectData = _FakeWinFunc(lambda *args: 0)
        fake_crypt32_fail.CryptUnprotectData = _FakeWinFunc(lambda *args: 0)

        fake_windll_fail = mock.MagicMock()
        fake_windll_fail.crypt32 = fake_crypt32_fail
        fake_windll_fail.kernel32 = fake_kernel32_fail

        with mock.patch.object(security_store_mod.os, "name", "nt"), mock.patch.object(
            security_store_mod.ctypes, "windll", fake_windll_fail, create=True
        ):
            failed_dpapi_exc = None
            try:
                security_store_mod._dpapi_encrypt(b'{"accessToken":"pxa_secret"}')
            except RuntimeError as exc:
                failed_dpapi_exc = exc
            assert failed_dpapi_exc is not None, "Windows DPAPI CryptProtectData failure must raise RuntimeError"

            save_failed_exc = None
            try:
                dpapi_fail_store.save_credentials({"accessToken": "pxa_secret_never_env1"})
            except RuntimeError as exc:
                save_failed_exc = exc
            assert save_failed_exc is not None, "save_credentials must fail closed when DPAPI fails on Windows"
            assert not dpapi_fail_path.exists(), "credentials.dpapi must NOT be written with ENV1: on Windows failure"
            assert not dpapi_fail_path.with_suffix(".dpapi.tmp").exists(), ".dpapi.tmp must be cleaned up on failure"

            # Exception inside CryptProtectData must also fail closed
            fake_crypt32_fail.CryptProtectData = _FakeWinFunc(
                lambda *args: (_ for _ in ()).throw(OSError("Simulated crypt32 fault"))
            )
            exc_raised = False
            try:
                dpapi_fail_store.save_credentials({"accessToken": "pxa_secret_2"})
            except RuntimeError:
                exc_raised = True
            assert exc_raised and not dpapi_fail_path.exists()

            # ENV1: payloads must be rejected on Windows decrypt path
            env1_rejected = False
            try:
                security_store_mod._dpapi_decrypt(b"ENV1:ZmFrZQ==")
            except ValueError:
                env1_rejected = True
            assert env1_rejected, "ENV1 format must remain disabled on Windows (os.name == 'nt')"
        ok(35, "Verify Windows DPAPI fails closed (no ENV1 fallback) & cleans .dpapi.tmp", "0 false + OSError + ENV1-blocked")

        # 36. Security Regression: Release installer build/publish order, Authenticode gate & SHA-256 verification
        native_out = build_installer(server_url=BASE_URL, require_native_compile=False)
        assert native_out.name == "PrintXpressNative.exe" and native_out.exists()
        assert not (AGENT_DIR.parent / "public" / "downloads" / "PrintXpress-Setup.exe").exists() or (
            hashlib.sha256((AGENT_DIR.parent / "public" / "downloads" / "PrintXpress-Setup.exe").read_bytes()).hexdigest()
            != hashlib.sha256(native_out.read_bytes()).hexdigest()
        ), "public/downloads/PrintXpress-Setup.exe must NEVER be a copy of PrintXpressNative.exe"

        # Construct controlled PE32+ binaries to test signed-only publication and SHA-256 enforcement
        def _make_test_pe(signed: bool, extra_tag: bytes) -> bytes:
            buf = bytearray(512)
            buf[0:2] = b"MZ"
            pe_off = 0x80
            struct.pack_into("<I", buf, 0x3C, pe_off)
            buf[pe_off : pe_off + 4] = b"PE\x00\x00"
            struct.pack_into("<H", buf, pe_off + 4, 0x8664)  # x86-64
            opt_off = pe_off + 24
            struct.pack_into("<H", buf, opt_off, 0x20B)  # PE32+
            sec_entry_off = opt_off + 112 + 4 * 8
            if signed:
                cert_blob = b"\x30\x82\x00\x20FAKE_AUTH_PKCS7_TEST_" + extra_tag
                cert_off = len(buf)
                buf.extend(cert_blob)
                struct.pack_into("<II", buf, sec_entry_off, cert_off, len(cert_blob))
            else:
                buf.extend(extra_tag)
            return bytes(buf)

        pkg_tmp = temp_root / "pkg_verify"
        pkg_tmp.mkdir(parents=True, exist_ok=True)
        unsigned_pe = pkg_tmp / "dist_unsigned.exe"
        unsigned_pe.write_bytes(_make_test_pe(signed=False, extra_tag=b"INNO_UNSIGNED"))
        pub_target = pkg_tmp / "public_PrintXpress-Setup.exe"

        unsigned_blocked = False
        try:
            publish_signed_installer(
                dist_installer=unsigned_pe,
                public_installer=pub_target,
                native_launcher=native_out,
                run_signtool=False,
            )
        except RuntimeError:
            unsigned_blocked = True
        assert unsigned_blocked and not pub_target.exists(), "Unsigned installer publish must fail"

        native_masquerade_blocked = False
        try:
            publish_signed_installer(
                dist_installer=native_out,
                public_installer=pub_target,
                native_launcher=native_out,
                run_signtool=False,
            )
        except RuntimeError:
            native_masquerade_blocked = True
        assert native_masquerade_blocked and not pub_target.exists(), "Native launcher masquerading as Setup must fail"

        signed_pe = pkg_tmp / "dist_signed.exe"
        signed_pe.write_bytes(_make_test_pe(signed=True, extra_tag=b"INNO_SIGNED_V382"))
        pub_res = publish_signed_installer(
            dist_installer=signed_pe,
            public_installer=pub_target,
            native_launcher=native_out,
            run_signtool=False,
        )
        assert pub_res["ok"]
        expected_sha = hashlib.sha256(signed_pe.read_bytes()).hexdigest()
        actual_sha = hashlib.sha256(pub_target.read_bytes()).hexdigest()
        assert pub_res["sha256"] == expected_sha == actual_sha
        assert verify_published_installer(
            dist_installer=signed_pe,
            public_installer=pub_target,
            native_launcher=native_out,
            run_signtool=False,
        )["ok"]

        # Corrupting public download must fail SHA-256 verification
        tampered = bytearray(pub_target.read_bytes())
        tampered[-1] ^= 0xFF
        pub_target.write_bytes(bytes(tampered))
        mismatch_blocked = False
        try:
            verify_published_installer(
                dist_installer=signed_pe,
                public_installer=pub_target,
                native_launcher=native_out,
                run_signtool=False,
            )
        except RuntimeError:
            mismatch_blocked = True
        assert mismatch_blocked, "Tampered public download SHA-256 mismatch must fail verification"
        ok(36, "Verify signed-only installer publish & SHA-256 equality enforcement", f"SHA-256={expected_sha[:16]}... verified")

        # 37. Integration Regression: Unbound Agent pairing code -> single authoritative session, zero raw tokens to browser, one-time Agent claim
        unbound_code_resp = requests.post(
            f"{BASE_URL}/api/agent/pairing-code",
            json={
                "computerName": "COUNTER-PC-A",
                "agentVersion": "3.8.2",
                "discoveredPrinters": ["Canon LaserJet Pro A"],
                "printerDetails": [
                    {
                        "name": "Canon LaserJet Pro A",
                        "driverName": "Canon UFR II",
                        "portName": "USB001",
                        "connectionType": "USB (System Spooler)",
                        "status": "ONLINE",
                        "supportsColor": False,
                        "supportsDuplex": True,
                        "paperSizes": ["a4"],
                        "isDefault": True,
                    }
                ],
            },
            timeout=10,
        )
        assert unbound_code_resp.status_code == 201 and unbound_code_resp.json().get("ok"), (
            f"Unbound pairing code creation failed: {unbound_code_resp.text}"
        )
        unbound_code_data = unbound_code_resp.json()
        assert unbound_code_data.get("shopEmail", "") == "" and unbound_code_data.get("shopId", "") == "", (
            f"Un-emailed pairing code must remain unbound until website confirms shop: {unbound_code_data}"
        )
        code_a = str(unbound_code_data["code"])
        assert len(code_a) == 6 and code_a.isdigit()

        web_pair_a = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": code_a, "email": shop_email, "replaceExisting": False},
            timeout=10,
        )
        assert web_pair_a.status_code == 201, f"Website manual pair failed: {web_pair_a.text}"
        web_pair_a_json = web_pair_a.json()
        assert "accessToken" not in web_pair_a_json and "refreshToken" not in web_pair_a_json, (
            f"POST /api/agent/pair must NOT expose raw tokens to browser: {list(web_pair_a_json.keys())}"
        )

        # Agent retrieves credentials once; second poll gets already_delivered without tokens
        claim_a1 = requests.get(f"{BASE_URL}/api/agent/pairing-status/{code_a}", timeout=10)
        assert claim_a1.status_code == 200 and claim_a1.json().get("status") == "paired", claim_a1.text
        claim_a1_json = claim_a1.json()
        dev_a_id = claim_a1_json["deviceId"]
        tok_a = claim_a1_json["accessToken"]
        assert tok_a.startswith("pxa_") and claim_a1_json.get("refreshToken", "").startswith("pxr_")
        claim_a2 = requests.get(f"{BASE_URL}/api/agent/pairing-status/{code_a}", timeout=10)
        assert claim_a2.status_code == 200 and claim_a2.json().get("status") == "already_delivered", claim_a2.text
        assert "accessToken" not in claim_a2.json() and "refreshToken" not in claim_a2.json()
        ok(37, "Verify unbound Agent pairing session, zero browser token exposure & one-time claim", f"Code={code_a}, DeviceA={dev_a_id}")

        # 38. Security & Validation Regression: Cross-shop code hijack rejected (403) + missing email/deviceId rejected (400/401)
        bound_code_resp = requests.post(
            f"{BASE_URL}/api/agent/pairing-code",
            json={"email": shop_email, "computerName": "LOCKED-SHOP-PC"},
            timeout=10,
        )
        assert bound_code_resp.status_code == 201, bound_code_resp.text
        locked_code = str(bound_code_resp.json()["code"])
        cross_pair = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": locked_code, "email": f"other.shop.{ts}@printxpress.test"},
            timeout=10,
        )
        assert cross_pair.status_code in (403, 404), f"Cross-shop pair should fail cleanly, got {cross_pair.status_code}: {cross_pair.text}"
        # Explicitly verify with an existing second shop (if present in DB) by pairing with another registered shop's email if available
        st_check = requests.get(f"{BASE_URL}/api/state", timeout=10).json()
        other_shop_email = (st_check.get("shop") or {}).get("email")
        if other_shop_email and other_shop_email.lower() != shop_email.lower():
            cross_existing = requests.post(
                f"{BASE_URL}/api/agent/pair",
                json={"code": locked_code, "email": other_shop_email},
                timeout=10,
            )
            assert cross_existing.status_code == 403, (
                f"Cross-shop hijack of pre-bound code must return 403, got {cross_existing.status_code}: {cross_existing.text}"
            )
        assert requests.get(f"{BASE_URL}/api/agent/printers", timeout=10).status_code == 400
        assert requests.post(f"{BASE_URL}/api/agent/station-state", json={"running": True}, timeout=10).status_code == 400
        assert requests.post(f"{BASE_URL}/api/agent/revoke", json={}, timeout=10).status_code == 400
        ok(38, "Reject cross-shop code pairing & unsafe fallback device/shop mutations", "403 cross-shop + 400 missing params verified")

        # 39. Multi-Computer & Multi-Printer Isolation: 2 PCs on same shop sharing identical printer name + scoped routing
        store_pca = SecureCredentialStore(temp_root / "pca_iso.dpapi")
        ledger_pca = LocalJobLedger(temp_root / "pca_iso.sqlite3")
        worker_pca = PrintXpressStationWorker(
            server_url=BASE_URL,
            store=store_pca,
            ledger=ledger_pca,
            simulation_mode=True,
        )
        worker_pca.computer_name = "FRONT-DESK-PC"
        # Seed store_pca with credentials just claimed for dev_a_id
        store_pca.save_credentials(
            {
                "serverUrl": BASE_URL,
                "shopName": shop_obj["shopSettings"]["shopName"],
                "deviceId": dev_a_id,
                "accessToken": tok_a,
                "refreshToken": claim_a1_json["refreshToken"],
                "maskedKey": claim_a1_json.get("maskedKey", "pxa_..."),
                "computerName": "FRONT-DESK-PC",
            }
        )
        worker_pca._load_saved_config()
        worker_pca.station_running = True

        store_pcb = SecureCredentialStore(temp_root / "pcb_iso.dpapi")
        ledger_pcb = LocalJobLedger(temp_root / "pcb_iso.sqlite3")
        worker_pcb = PrintXpressStationWorker(
            server_url=BASE_URL,
            store=store_pcb,
            ledger=ledger_pcb,
            simulation_mode=True,
        )
        worker_pcb.computer_name = "BACK-OFFICE-PC"
        c_pcb = worker_pcb.request_six_digit_pairing_code()
        assert c_pcb.get("ok"), c_pcb
        p_pcb = requests.post(
            f"{BASE_URL}/api/agent/pair",
            json={"code": str(c_pcb["code"]), "email": shop_email, "replaceExisting": False},
            timeout=10,
        )
        assert p_pcb.status_code == 201, p_pcb.text
        cl_pcb = worker_pcb.check_pairing_code_claimed(str(c_pcb["code"]))
        assert cl_pcb.get("status") == "paired", cl_pcb
        worker_pcb.station_running = True
        dev_b_id = worker_pcb.get_credentials()["deviceId"]
        tok_b = worker_pcb.get_credentials()["accessToken"]

        worker_pca.refresh_printers(
            simulated_printers=[
                {
                    "name": "Shared Office Laser",
                    "driverName": "HP Universal Printing PCL 6",
                    "portName": "USB001",
                    "status": "ONLINE",
                    "isDefault": True,
                    "supportsColor": False,
                    "supportsDuplex": True,
                    "paperSizes": ["a4", "letter"],
                }
            ]
        )
        worker_pca.select_printers("Shared Office Laser", "Shared Office Laser")

        worker_pcb.refresh_printers(
            simulated_printers=[
                {
                    "name": "Shared Office Laser",
                    "driverName": "HP Universal Printing PCL 6",
                    "portName": "USB002",
                    "status": "ONLINE",
                    "isDefault": True,
                    "supportsColor": False,
                    "supportsDuplex": True,
                    "paperSizes": ["a4", "letter"],
                },
                {
                    "name": "Epson EcoTank L3250 Color",
                    "driverName": "EPSON L3250 Series",
                    "portName": "WSD-192.168.1.44",
                    "status": "ONLINE",
                    "isDefault": False,
                    "supportsColor": True,
                    "supportsDuplex": False,
                    "paperSizes": ["a4", "letter"],
                },
            ]
        )
        worker_pcb.select_printers("Shared Office Laser", "Epson EcoTank L3250 Color")

        pr_a_state = requests.get(f"{BASE_URL}/api/agent/printers?email={shop_email}&deviceId={dev_a_id}", timeout=10).json()
        pr_b_state = requests.get(f"{BASE_URL}/api/agent/printers?email={shop_email}&deviceId={dev_b_id}", timeout=10).json()
        dev_a_summary = next(d for d in pr_a_state["agentDevices"] if d["deviceId"] == dev_a_id)
        dev_b_summary = next(d for d in pr_b_state["agentDevices"] if d["deviceId"] == dev_b_id)
        assert len(pr_a_state["discoveredPrinters"]) == 1 and dev_a_summary["windowsPrintersDetectedCount"] == 1 and pr_a_state["colorPrinter"] == "Shared Office Laser", pr_a_state
        assert len(pr_b_state["discoveredPrinters"]) == 2 and dev_b_summary["windowsPrintersDetectedCount"] == 2 and pr_b_state["colorPrinter"] == "Epson EcoTank L3250 Color", pr_b_state

        live_state = requests.get(f"{BASE_URL}/api/state?email={shop_email}", timeout=10).json()
        shop_now = live_state["shop"]
        shared_entries = [p for p in shop_now["printers"] if p["name"] == "Shared Office Laser"]
        assert len(shared_entries) == 2 and {p.get("agentDeviceId") for p in shared_entries} == {dev_a_id, dev_b_id}, (
            f"Expected separate per-computer printer records, got {shared_entries}"
        )
        assert all(p.get("isDefaultBw") for p in shared_entries), (
            f"Expected independent per-PC isDefaultBw preserved on both PCs: {shared_entries}"
        )

        # Ensure a job explicitly targeted at PC-B's unique printer is NOT claimed by PC-A
        tp_b_resp = requests.post(
            f"{BASE_URL}/api/agent/test-print",
            json={"email": shop_email, "deviceId": dev_b_id, "printerName": "Epson EcoTank L3250 Color", "colorMode": "color"},
            timeout=10,
        )
        assert tp_b_resp.status_code == 201, tp_b_resp.text
        tp_b_job_id = tp_b_resp.json()["job"]["id"]
        created_job_ids.append(tp_b_job_id)

        next_a = requests.get(f"{BASE_URL}/api/agent/jobs/next", headers={"Authorization": f"Bearer {tok_a}"}, timeout=10).json()
        assert not next_a.get("jobId"), f"PC-A should NOT claim a job targeting PC-B's printer: {next_a}"
        poll_b = worker_pcb.poll_and_process_once()
        assert poll_b.get("ok") and poll_b.get("jobId") == tp_b_job_id and poll_b.get("state") == "COMPLETED", poll_b
        ok(39, "Verify multi-computer printer isolation & targeted job routing across 2 PCs", f"DevA(1 prn) & DevB(2 prn) isolated")

        # 40. Dashboard Telemetry Accuracy: Stale heartbeat (>45s) reports offline without deleting device; fresh heartbeat restores online
        stale_iso_dir = temp_root / "isolated_stale_db"
        stale_iso_dir.mkdir(parents=True, exist_ok=True)
        stale_tok = f"pxa_stale_{ts}"
        stale_tok_hash = hashlib.sha256(stale_tok.encode("utf-8")).hexdigest()
        stale_ref_hash = hashlib.sha256(f"pxr_stale_{ts}".encode("utf-8")).hexdigest()
        stale_db = {
            "platformSettings": {
                "planPaymentUpiId": "printxpress@upi",
                "adminEmail": "admin@printxpress.test",
                "adminPassword": "testpassword",
                "testClockOffsetMs": 0,
            },
            "shops": [
                {
                    "id": "SHOP-STALE-TEST",
                    "email": "stale.test@printxpress.test",
                    "password": "hashed_test_password",
                    "shopSettings": {"shopName": "Stale Check Shop", "stationCode": "STALE-01"},
                    "pricingConfig": {},
                    "printers": [],
                    "subscription": {
                        "userId": "SHOP-STALE-TEST",
                        "email": "stale.test@printxpress.test",
                        "currentPlan": "monthly",
                        "planDisplayName": "Monthly Plan",
                        "priceInr": 149,
                        "status": "monthly_active",
                        "trialUsed": True,
                        "subscriptionStartAt": "2025-01-01T00:00:00.000Z",
                        "subscriptionEndAt": "2099-01-01T00:00:00.000Z",
                        "updatedAt": "2025-01-01T00:00:00.000Z",
                    },
                    "createdAt": "2025-01-01T00:00:00.000Z",
                }
            ],
            "jobs": [],
            "usedTrialEmails": ["stale.test@printxpress.test"],
            "transactions": [],
            "processedTransactionIds": [],
            "pendingOrders": [],
            "agentPairingCodes": [],
            "agentDevices": [
                {
                    "deviceId": "DEV-STALE-1",
                    "shopId": "SHOP-STALE-TEST",
                    "shopEmail": "stale.test@printxpress.test",
                    "stationCode": "STALE-01",
                    "computerName": "STALE-CHECK-PC",
                    "status": "online",
                    "stationRunning": True,
                    "revoked": False,
                    "lastHeartbeatAt": "2020-01-01T00:00:00.000Z",
                    "lastSeenAt": "2020-01-01T00:00:00.000Z",
                    "accessTokenHash": stale_tok_hash,
                    "refreshTokenHash": stale_ref_hash,
                    "previousAccessTokenHashes": [],
                    "accessTokenExpiresAt": "2099-01-01T00:00:00.000Z",
                    "maskedKey": "pxa_st...",
                }
            ],
        }
        (stale_iso_dir / "printxpress-db.json").write_text(json.dumps(stale_db, indent=2), encoding="utf-8")
        stale_port = _alloc_free_port()
        stale_env = os.environ.copy()
        stale_env["PORT"] = str(stale_port)
        stale_env["NODE_ENV"] = "production"
        stale_env["PRINTXPRESS_DATA_DIR"] = str(stale_iso_dir)
        stale_proc = subprocess.Popen(
            ["npx", "tsx", "server.ts"],
            cwd=str(AGENT_DIR.parent),
            env=stale_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
        )
        try:
            stale_ready = False
            for _ in range(30):
                if stale_proc.poll() is not None:
                    break
                try:
                    if requests.get(f"http://127.0.0.1:{stale_port}/api/state", timeout=1).status_code == 200:
                        stale_ready = True
                        break
                except Exception:
                    time.sleep(0.25)
            assert stale_ready, f"Isolated stale-test server failed on port {stale_port}"

            st_before = requests.get(f"http://127.0.0.1:{stale_port}/api/state?email=stale.test@printxpress.test", timeout=5).json()
            dev_before = next(d for d in st_before["shop"]["agentDevices"] if d["deviceId"] == "DEV-STALE-1")
            assert dev_before["status"] == "offline", f"Stale device must report offline, got {dev_before['status']}"

            hb_fresh = requests.post(
                f"http://127.0.0.1:{stale_port}/api/agent/heartbeat",
                headers={"Authorization": f"Bearer {stale_tok}"},
                json={"computerName": "STALE-CHECK-PC", "stationRunning": True},
                timeout=5,
            )
            assert hb_fresh.status_code == 200, hb_fresh.text
            st_after = requests.get(f"http://127.0.0.1:{stale_port}/api/state?email=stale.test@printxpress.test", timeout=5).json()
            dev_after = next(d for d in st_after["shop"]["agentDevices"] if d["deviceId"] == "DEV-STALE-1")
            assert dev_after["status"] == "online", f"Fresh heartbeat must restore online status, got {dev_after['status']}"
        finally:
            _stop_proc_tree(stale_proc)
        ok(40, "Verify stale heartbeat reports offline without deletion & fresh heartbeat restores online", "offline -> heartbeat -> online")

        print("=" * 78)
        print(f"ALL {passed}/{total} E2E, MULTI-PRINTER & SECURITY REGRESSION TESTS PASSED!")
        print("=" * 78)
        return 0
    finally:
        # Clean up temporary E2E jobs and test shop from backend database
        for jid in created_job_ids:
            try:
                requests.delete(f"{BASE_URL}/api/jobs/{jid}", timeout=5)
            except Exception:
                pass
        if created_shop_id:
            try:
                requests.delete(f"{BASE_URL}/api/platform/shops/{created_shop_id}", timeout=5)
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(run_all_tests())
