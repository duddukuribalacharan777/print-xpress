#!/usr/bin/env python3
"""Focused tests for the Windows Agent's local job reservation and recovery."""

import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

AGENT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AGENT_DIR))

import background_service  # noqa: E402
from background_service import PrintXpressStationWorker  # noqa: E402
from ledger import LocalJobLedger  # noqa: E402


class FakeResponse:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._payload = payload

    def json(self) -> dict:
        return self._payload


class LocalJobReservationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix="px-agent-ledger-test-")
        self.db_path = Path(self.temp_dir.name) / "agent_ledger.sqlite3"
        self.ledger = LocalJobLedger(self.db_path)

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def _run_concurrent_reservations(self, ledgers: list[LocalJobLedger]) -> list[bool]:
        barrier = threading.Barrier(len(ledgers))
        results: list[bool] = []
        errors: list[BaseException] = []
        result_lock = threading.Lock()

        def reserve(ledger: LocalJobLedger) -> None:
            try:
                barrier.wait(timeout=5)
                result = ledger.reserve_job("JOB-ONE")
                with result_lock:
                    results.append(result)
            except BaseException as exc:
                with result_lock:
                    errors.append(exc)

        threads = [threading.Thread(target=reserve, args=(ledger,)) for ledger in ledgers]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=10)

        self.assertFalse(any(thread.is_alive() for thread in threads))
        self.assertEqual(errors, [])
        return results

    def test_two_threads_on_one_ledger_only_reserve_once(self) -> None:
        results = self._run_concurrent_reservations([self.ledger, self.ledger])
        self.assertEqual(sorted(results), [False, True])
        self.assertEqual(self.ledger.get_job_state("JOB-ONE"), "DOWNLOADING")

    def test_two_ledger_instances_sharing_database_only_reserve_once(self) -> None:
        second_ledger = LocalJobLedger(self.db_path)
        results = self._run_concurrent_reservations([self.ledger, second_ledger])
        self.assertEqual(sorted(results), [False, True])
        self.assertEqual(second_ledger.get_job_state("JOB-ONE"), "DOWNLOADING")

    def test_print_submitted_printing_completed_and_uncertain_are_blocked(self) -> None:
        for state in ("DOWNLOADING", "PRINT_SUBMITTED", "PRINTING", "COMPLETED", "UNCERTAIN"):
            with self.subTest(state=state):
                self.ledger.record_job_state(f"JOB-{state}", state)
                self.assertFalse(self.ledger.reserve_job(f"JOB-{state}"))

    def test_interrupted_spooler_states_recover_as_uncertain_and_remain_blocked(self) -> None:
        self.ledger.record_job_state("JOB-SUBMITTED", "PRINT_SUBMITTED")
        self.ledger.record_job_state("JOB-PRINTING", "PRINTING")

        recovered = self.ledger.recover_interrupted_jobs()

        self.assertEqual(
            {row["job_id"] for row in recovered},
            {"JOB-SUBMITTED", "JOB-PRINTING"},
        )
        for job_id in ("JOB-SUBMITTED", "JOB-PRINTING"):
            with self.subTest(job_id=job_id):
                self.assertEqual(self.ledger.get_job_state(job_id), "UNCERTAIN")
                self.assertTrue(self.ledger.is_job_already_printed_or_submitted(job_id))
                self.assertFalse(self.ledger.reserve_job(job_id))

    def test_downloading_reservation_survives_restart_until_backend_ready(self) -> None:
        self.assertTrue(self.ledger.reserve_job("JOB-DOWNLOADING"))
        restarted_ledger = LocalJobLedger(self.db_path)

        self.assertEqual(restarted_ledger.recover_interrupted_jobs(), [])
        self.assertEqual(restarted_ledger.get_job_state("JOB-DOWNLOADING"), "DOWNLOADING")
        self.assertTrue(
            restarted_ledger.is_job_already_printed_or_submitted("JOB-DOWNLOADING")
        )
        self.assertFalse(
            restarted_ledger.reconcile_backend_ready("JOB-DOWNLOADING", "DOWNLOADING")
        )
        self.assertTrue(
            restarted_ledger.reconcile_backend_ready("JOB-DOWNLOADING", "READY")
        )
        self.assertTrue(restarted_ledger.reserve_job("JOB-DOWNLOADING"))

    def test_failed_claim_leaves_no_local_reservation(self) -> None:
        worker = self._make_worker()
        poll_response = FakeResponse(
            200,
            {
                "job": {
                    "jobId": "JOB-CLAIM-FAILS",
                    "agentState": "READY",
                    "assignedPrinterName": "Office Printer",
                    "options": {},
                }
            },
        )
        claim_response = FakeResponse(409, {"error": "Job is not eligible."})

        with (
            mock.patch.object(
                background_service.requests, "get", return_value=poll_response
            ) as get_request,
            mock.patch.object(
                background_service.requests, "post", return_value=claim_response
            ),
        ):
            result = worker.poll_and_process_once()

        self.assertFalse(result["ok"])
        self.assertIsNone(self.ledger.get_job_state("JOB-CLAIM-FAILS"))
        self.assertEqual(get_request.call_count, 1)

    def test_failed_job_can_be_reserved_after_backend_returns_ready(self) -> None:
        self.ledger.record_job_state("JOB-RELEASED", "FAILED")
        worker = self._make_worker()
        poll_response = FakeResponse(
            200,
            {
                "job": {
                    "jobId": "JOB-RELEASED",
                    "agentState": "READY",
                    "assignedPrinterName": "Office Printer",
                    "options": {},
                }
            },
        )
        claim_response = FakeResponse(
            200,
            {
                "downloadUrl": "/api/agent/jobs/JOB-RELEASED/download",
                "sha256": "expected-hash",
            },
        )

        def interrupt_download(url: str, **_kwargs):
            if url.endswith("/api/agent/jobs/next"):
                return poll_response
            self.assertEqual(self.ledger.get_job_state("JOB-RELEASED"), "DOWNLOADING")
            raise KeyboardInterrupt

        with (
            mock.patch.object(
                background_service.requests, "get", side_effect=interrupt_download
            ),
            mock.patch.object(
                background_service.requests, "post", return_value=claim_response
            ),
        ):
            with self.assertRaises(KeyboardInterrupt):
                worker.poll_and_process_once()

        self.assertEqual(self.ledger.get_job_state("JOB-RELEASED"), "DOWNLOADING")

    def _make_worker(self) -> PrintXpressStationWorker:
        worker = PrintXpressStationWorker.__new__(PrintXpressStationWorker)
        worker.server_url = "https://printxpress.test"
        worker.ledger = self.ledger
        worker.main_printer = "Office Printer"
        worker.color_printer = "Office Printer"
        worker.printers = [{"name": "Office Printer", "status": "ONLINE"}]
        worker.simulation_mode = False
        worker.simulate_printer_offline = False
        worker.current_activity = "Ready"
        worker._auth_headers = lambda: {"Authorization": "Bearer test-token"}
        worker._report_job_status = lambda *_args, **_kwargs: None
        worker._emit = lambda *_args, **_kwargs: None
        return worker


if __name__ == "__main__":
    unittest.main()
