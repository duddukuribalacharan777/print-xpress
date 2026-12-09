#!/usr/bin/env python3
"""Focused tests for job-specific Windows spooler completion reporting."""

import sys
import types
import unittest
from pathlib import Path
from unittest import mock

AGENT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AGENT_DIR))

import pdf_engine  # noqa: E402


class PdfSpoolerCompletionTests(unittest.TestCase):
    def _monitor(
        self,
        get_job,
        *,
        timeout_sec: int = 2,
        clock_values=None,
        unrelated_jobs=None,
    ):
        win32print = types.ModuleType("win32print")
        win32print.OpenPrinter = mock.Mock(return_value="printer-handle")
        win32print.GetJob = mock.Mock(side_effect=get_job)
        win32print.ClosePrinter = mock.Mock()
        win32print.EnumJobs = mock.Mock(return_value=unrelated_jobs or [])
        patches = [
            mock.patch.dict(sys.modules, {"win32print": win32print}),
            mock.patch.object(pdf_engine.os, "name", "nt"),
            mock.patch.object(pdf_engine.time, "sleep"),
        ]
        if clock_values is not None:
            patches.append(mock.patch.object(pdf_engine.time, "time", side_effect=clock_values))
        with patches[0], patches[1], patches[2]:
            if len(patches) == 4:
                with patches[3]:
                    result = pdf_engine.monitor_windows_spooler_queue(
                        "Office Printer", 42, timeout_sec=timeout_sec
                    )
            else:
                result = pdf_engine.monitor_windows_spooler_queue(
                    "Office Printer", 42, timeout_sec=timeout_sec
                )
        return result, win32print

    def test_specific_job_printed_is_completed(self) -> None:
        result, win32print = self._monitor(
            lambda _handle, job_id, level: {
                "JobId": job_id,
                "Status": pdf_engine.JOB_STATUS_PRINTED,
            }
        )

        self.assertTrue(result["ok"])
        self.assertEqual(result["state"], "COMPLETED")
        self.assertEqual(result["spoolerJobId"], 42)
        win32print.GetJob.assert_called_once_with("printer-handle", 42, 2)
        win32print.EnumJobs.assert_not_called()

    def test_specific_job_error_is_failed(self) -> None:
        result, _ = self._monitor(
            lambda *_args: {"JobId": 42, "Status": pdf_engine.JOB_STATUS_ERROR}
        )

        self.assertFalse(result["ok"])
        self.assertEqual(result["state"], "FAILED")

    def test_unrelated_queue_jobs_do_not_affect_target_job_result(self) -> None:
        result, win32print = self._monitor(
            lambda _handle, job_id, _level: {
                "JobId": job_id,
                "Status": pdf_engine.JOB_STATUS_PRINTED,
            },
            unrelated_jobs=[
                {"JobId": 99, "Status": pdf_engine.JOB_STATUS_ERROR}
            ],
        )

        self.assertEqual(result["state"], "COMPLETED")
        win32print.GetJob.assert_called_once_with("printer-handle", 42, 2)
        win32print.EnumJobs.assert_not_called()

    def test_empty_queue_or_missing_job_is_uncertain(self) -> None:
        def missing_job(*_args):
            raise LookupError("job is no longer in the queue")

        result, _ = self._monitor(missing_job)

        self.assertFalse(result["ok"])
        self.assertEqual(result["state"], "UNCERTAIN")

    def test_job_disappearing_before_printed_confirmation_is_uncertain(self) -> None:
        responses = iter(
            [
                {"JobId": 42, "Status": 0x00001000},
                LookupError("job disappeared"),
            ]
        )

        def get_job(*_args):
            response = next(responses)
            if isinstance(response, Exception):
                raise response
            return response

        result, win32print = self._monitor(
            get_job, clock_values=[0, 0, 0.5], timeout_sec=3
        )

        self.assertEqual(result["state"], "UNCERTAIN")
        self.assertEqual(win32print.GetJob.call_count, 2)

    def test_timeout_without_printed_confirmation_is_uncertain(self) -> None:
        result, _ = self._monitor(
            lambda *_args: {"JobId": 42, "Status": 0x00001000},
            clock_values=[0, 0, 1],
            timeout_sec=1,
        )

        self.assertFalse(result["ok"])
        self.assertEqual(result["state"], "UNCERTAIN")
        self.assertIn("before timeout", result["error"])

    def test_specific_job_attention_status_is_preserved(self) -> None:
        result, _ = self._monitor(
            lambda *_args: {
                "JobId": 42,
                "Status": pdf_engine.JOB_STATUS_PAPEROUT,
            }
        )

        self.assertEqual(result["state"], "NEEDS_ATTENTION")

    def test_sumatra_success_without_real_job_id_is_uncertain(self) -> None:
        events = []
        completed = types.SimpleNamespace(returncode=0, stdout=b"", stderr=b"")
        with (
            mock.patch.object(pdf_engine, "verify_physical_windows_printer_ready", return_value={"ok": True}),
            mock.patch.object(pdf_engine, "find_sumatra_executable", return_value=Path("SumatraPDF.exe")),
            mock.patch.object(pdf_engine.subprocess, "run", return_value=completed),
            mock.patch.object(pdf_engine, "monitor_windows_spooler_queue") as monitor,
        ):
            result = pdf_engine.print_pdf_silently(
                Path("sample.pdf"),
                "Office Printer",
                {"pageRange": "All"},
                status_callback=lambda state, message, job_id: events.append(
                    (state, message, job_id)
                ),
            )

        self.assertFalse(result["ok"])
        self.assertEqual(result["state"], "UNCERTAIN")
        self.assertNotIn("spoolerJobId", result)
        self.assertTrue(all(job_id is None for _state, _message, job_id in events))
        self.assertEqual(events[-1][0], "UNCERTAIN")
        monitor.assert_not_called()


if __name__ == "__main__":
    unittest.main()
