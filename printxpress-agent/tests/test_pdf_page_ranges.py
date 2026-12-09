#!/usr/bin/env python3
"""Focused tests for PDF page-range validation before print submission."""

import sys
import types
import unittest
from pathlib import Path
from unittest import mock

AGENT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AGENT_DIR))

import pdf_engine  # noqa: E402
from pdf_engine import parse_selected_pages_0based  # noqa: E402


class FakePdfDocument:
    def __init__(self, _path: str, page_count: int = 5):
        self.page_count = page_count
        self.closed = False

    def __len__(self) -> int:
        return self.page_count

    def close(self) -> None:
        self.closed = True


class PdfPageRangeTests(unittest.TestCase):
    def test_valid_ranges_select_exact_requested_pages(self) -> None:
        self.assertEqual(parse_selected_pages_0based("1-3,5", 5), [0, 1, 2, 4])
        self.assertEqual(parse_selected_pages_0based("4-2", 5), [1, 2, 3])

    def test_missing_range_preserves_all_pages_default(self) -> None:
        self.assertEqual(parse_selected_pages_0based("", 4), [0, 1, 2, 3])
        self.assertEqual(parse_selected_pages_0based("All", 4), [0, 1, 2, 3])

    def test_malformed_range_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "Invalid page range"):
            parse_selected_pages_0based("1-x", 5)

    def test_out_of_range_pages_are_rejected(self) -> None:
        for page_range in ("6", "1-6", "0"):
            with self.subTest(page_range=page_range):
                with self.assertRaisesRegex(ValueError, "outside this PDF"):
                    parse_selected_pages_0based(page_range, 5)

    def test_empty_pdf_cannot_produce_an_empty_selection(self) -> None:
        with self.assertRaisesRegex(ValueError, "contains no pages"):
            parse_selected_pages_0based("All", 0)

    def test_invalid_range_is_rejected_before_sumatra_submission(self) -> None:
        pdfium = types.ModuleType("pypdfium2")
        pdfium.PdfDocument = lambda path: FakePdfDocument(path, page_count=3)
        with (
            mock.patch.dict(sys.modules, {"pypdfium2": pdfium}),
            mock.patch.object(pdf_engine, "find_sumatra_executable", return_value=Path("SumatraPDF.exe")),
            mock.patch.object(pdf_engine, "verify_physical_windows_printer_ready", return_value={"ok": True}),
            mock.patch.object(pdf_engine.subprocess, "run") as run_print,
        ):
            result = pdf_engine.print_pdf_silently(
                Path("sample.pdf"), "Office Printer", {"pageRange": "4"}
            )

        self.assertFalse(result["ok"])
        self.assertEqual(result["state"], "FAILED")
        self.assertIn("outside this PDF", result["error"])
        run_print.assert_not_called()


if __name__ == "__main__":
    unittest.main()
