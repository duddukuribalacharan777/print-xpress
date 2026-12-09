"""
PrintXpress Windows Desktop Agent — Silent PDF Printing & Windows Spooler Monitor
Supports:
- Paper size: A4, Letter, A3, Legal
- Colour mode: Black & White (monochrome) and Colour
- Copies: 1..999
- Page ranges: All or custom (e.g. "1-3,5")
- Single-sided (simplex) and Double-sided (duplex)
- Portrait and Landscape orientation
- Silent printing via SumatraPDF CLI, pypdfium2 + Win32 GDI DEVMODE, or Win32 Spooler without any dialog
- Real Windows print queue verification (submitted -> printing -> completed / needs_attention / failed)
- Never reports success unless the job was genuinely submitted to a physical Windows printer
"""

import hashlib
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from printer_discovery import (
    PRINTER_ATTRIBUTE_WORK_OFFLINE,
    PRINTER_STATUS_ERROR,
    PRINTER_STATUS_NOT_AVAILABLE,
    PRINTER_STATUS_OFFLINE,
    PRINTER_STATUS_PAPER_JAM,
    PRINTER_STATUS_PAPER_OUT,
    is_virtual_printer,
)

JOB_STATUS_PAUSED = 0x00000001
JOB_STATUS_ERROR = 0x00000002
JOB_STATUS_OFFLINE = 0x00000020
JOB_STATUS_PAPEROUT = 0x00000040
JOB_STATUS_PRINTED = 0x00000080
JOB_STATUS_DELETED = 0x00000100
JOB_STATUS_BLOCKED_DEVQ = 0x00000200
JOB_STATUS_USER_INTERVENTION = 0x00000400

PAGE_RANGE_REGEX = re.compile(r"^(\d+(-\d+)?)(,\s*\d+(-\d+)?)*$")


def verify_pdf_file(pdf_path: Path, expected_sha256: Optional[str] = None) -> Dict[str, Any]:
    if not pdf_path.exists():
        return {"ok": False, "error": "Downloaded PDF file does not exist on disk."}

    raw = pdf_path.read_bytes()
    if len(raw) < 16 or not raw.startswith(b"%PDF"):
        return {"ok": False, "error": "Invalid file header: document is not a valid PDF (%PDF)."}

    max_size = 50 * 1024 * 1024  # 50 MB
    if len(raw) > max_size:
        return {"ok": False, "error": f"PDF size ({len(raw)} bytes) exceeds 50 MB limit."}

    actual_sha256 = hashlib.sha256(raw).hexdigest()
    if expected_sha256 and actual_sha256.lower() != expected_sha256.lower():
        return {
            "ok": False,
            "error": f"SHA-256 mismatch (expected {expected_sha256[:12]}..., got {actual_sha256[:12]}...).",
        }

    return {"ok": True, "sha256": actual_sha256, "sizeBytes": len(raw)}


def parse_selected_pages_0based(page_range_str: str, total_pages: int) -> List[int]:
    cleaned = (page_range_str or "All").strip()
    if not cleaned or cleaned.lower() == "all":
        if total_pages <= 0:
            raise ValueError("The PDF contains no pages to print.")
        return list(range(total_pages))

    if not PAGE_RANGE_REGEX.match(cleaned):
        raise ValueError(
            f'Invalid page range "{cleaned}". Use formats such as "1-3,5".'
        )

    if total_pages <= 0:
        raise ValueError("The PDF contains no pages to print.")

    selected = set()
    for part in cleaned.split(","):
        part = part.strip()
        if "-" in part:
            start_s, end_s = part.split("-", 1)
            start_p, end_p = int(start_s), int(end_s)
            if not (1 <= start_p <= total_pages and 1 <= end_p <= total_pages):
                raise ValueError(
                    f'Page range "{part}" is outside this PDF, which has {total_pages} pages.'
                )
            if start_p > end_p:
                start_p, end_p = end_p, start_p
            for p in range(start_p, end_p + 1):
                selected.add(p - 1)
        else:
            p = int(part)
            if not 1 <= p <= total_pages:
                raise ValueError(
                    f'Page {p} is outside this PDF, which has {total_pages} pages.'
                )
            selected.add(p - 1)

    if not selected:
        raise ValueError("The page range does not select any pages.")
    return sorted(selected)


def validate_pdf_page_range(pdf_path: Path, page_range_str: str) -> Optional[str]:
    cleaned = (page_range_str or "All").strip()
    if not cleaned or cleaned.lower() == "all":
        return None
    if not PAGE_RANGE_REGEX.match(cleaned):
        return f'Invalid page range "{cleaned}". Use formats such as "1-3,5".'

    try:
        import pypdfium2 as pdfium  # type: ignore
    except ImportError as exc:
        return f"Could not inspect PDF pages to validate the requested range: {exc}"

    try:
        pdf_doc = pdfium.PdfDocument(str(pdf_path))
    except (OSError, ValueError, RuntimeError) as exc:
        return f"Could not inspect PDF pages to validate the requested range: {exc}"

    try:
        parse_selected_pages_0based(cleaned, len(pdf_doc))
    except (ValueError, RuntimeError) as exc:
        return str(exc)
    finally:
        pdf_doc.close()
    return None


def build_sumatra_print_settings(options: Dict[str, Any]) -> str:
    tokens = []
    paper = str(options.get("paperSize") or "a4").lower()
    if paper == "letter":
        tokens.append("paper=letter")
    elif paper == "a3":
        tokens.append("paper=a3")
    elif paper == "legal":
        tokens.append("paper=legal")
    else:
        tokens.append("paper=a4")

    color_mode = str(options.get("colorMode") or "bw").lower()
    tokens.append("color" if color_mode == "color" else "monochrome")

    sides = str(options.get("sides") or "simplex").lower()
    if sides in ("duplex", "double", "two-sided"):
        tokens.append("duplex")
    else:
        tokens.append("simplex")

    orientation = str(options.get("orientation") or "portrait").lower()
    if orientation == "landscape":
        tokens.append("landscape")
    elif orientation == "portrait":
        tokens.append("portrait")

    copies = max(1, int(options.get("copies") or 1))
    tokens.append(f"{copies}x")

    page_range = str(options.get("pageRange") or "All").strip()
    if page_range and page_range.lower() != "all":
        tokens.append(page_range)

    return ",".join(tokens)


def find_sumatra_executable() -> Optional[Path]:
    candidates = [
        Path(__file__).parent / "bin" / "SumatraPDF.exe",
        Path(__file__).parent / "SumatraPDF.exe",
        Path(shutil.which("SumatraPDF.exe") or "") if shutil.which("SumatraPDF.exe") else None,
        Path(os.environ.get("LOCALAPPDATA", "")) / "PrintXpress" / "SumatraPDF.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "SumatraPDF" / "SumatraPDF.exe",
        Path("C:/Program Files/SumatraPDF/SumatraPDF.exe"),
        Path("C:/Program Files (x86)/SumatraPDF/SumatraPDF.exe"),
    ]
    for c in candidates:
        if c and c.exists() and c.is_file():
            return c
    return None


def verify_physical_windows_printer_ready(printer_name: str) -> Dict[str, Any]:
    """
    Verifies via Win32 Spooler that `printer_name` exists, is a physical printer
    (not a virtual PDF/XPS/OneNote/Fax queue), and is online and ready to print.
    """
    clean_name = (printer_name or "").strip()
    if not clean_name:
        return {
            "ok": False,
            "state": "FAILED",
            "error": "No physical printer is selected. Please select a printer on the PrintXpress website.",
        }

    if is_virtual_printer(clean_name):
        return {
            "ok": False,
            "state": "FAILED",
            "error": f'"{clean_name}" is a virtual software printer. Please select a physical USB, Wi-Fi, or LAN printer.',
        }

    if os.name != "nt":
        return {
            "ok": False,
            "state": "FAILED",
            "error": "Windows Print Spooler is only available on a Windows PC.",
        }

    try:
        import win32print  # type: ignore

        h_printer = win32print.OpenPrinter(clean_name)
        try:
            info = win32print.GetPrinter(h_printer, 2)
            driver_name = str(info.get("pDriverName") or "")
            port_name = str(info.get("pPortName") or "")
            status_mask = int(info.get("Status") or 0)
            attr_mask = int(info.get("Attributes") or 0)

            if is_virtual_printer(clean_name, driver_name, port_name, attr_mask):
                return {
                    "ok": False,
                    "state": "FAILED",
                    "error": f'Printer "{clean_name}" uses a virtual port/driver ({port_name} / {driver_name}) and cannot print physical pages.',
                }

            if status_mask & PRINTER_STATUS_PAPER_OUT:
                return {
                    "ok": False,
                    "state": "NEEDS_ATTENTION",
                    "error": f'Printer "{clean_name}" is out of paper.',
                }
            if status_mask & PRINTER_STATUS_PAPER_JAM:
                return {
                    "ok": False,
                    "state": "NEEDS_ATTENTION",
                    "error": f'Paper jam detected on printer "{clean_name}".',
                }
            if (
                (status_mask & (PRINTER_STATUS_OFFLINE | PRINTER_STATUS_NOT_AVAILABLE))
                or (attr_mask & PRINTER_ATTRIBUTE_WORK_OFFLINE)
            ):
                return {
                    "ok": False,
                    "state": "NEEDS_ATTENTION",
                    "error": f'Printer "{clean_name}" is offline or disconnected. Check power and USB/network cable.',
                }
            if status_mask & PRINTER_STATUS_ERROR:
                return {
                    "ok": False,
                    "state": "NEEDS_ATTENTION",
                    "error": f'Printer "{clean_name}" reported a hardware error in Windows Spooler.',
                }
        finally:
            win32print.ClosePrinter(h_printer)
        return {"ok": True}
    except ImportError:
        return {"ok": True}
    except Exception as exc:
        return {
            "ok": False,
            "state": "FAILED",
            "error": f'Could not open Windows printer "{clean_name}": {exc}',
        }


def print_pdf_silently(
    pdf_path: Path,
    printer_name: str,
    options: Dict[str, Any],
    simulation_mode: bool = False,
    simulate_printer_offline: bool = False,
    status_callback: Optional[Callable[[str, str, Optional[int]], None]] = None,
) -> Dict[str, Any]:
    """
    Executes silent PDF printing and monitors the Windows print queue until completion.
    Calls status_callback(state, message, spooler_job_id) as transitions occur:
    PRINT_SUBMITTED -> PRINTING -> COMPLETED (or NEEDS_ATTENTION / FAILED).
    Never reports COMPLETED if printing was not genuinely submitted.
    """
    if simulate_printer_offline:
        msg = f'Printer "{printer_name}" is offline, out of paper, or paused in Windows Spooler.'
        if status_callback:
            status_callback("NEEDS_ATTENTION", msg, None)
        return {"ok": False, "state": "NEEDS_ATTENTION", "error": msg}

    page_range_error = validate_pdf_page_range(
        pdf_path, str(options.get("pageRange") or "All")
    )
    if page_range_error:
        if status_callback:
            status_callback("FAILED", page_range_error, None)
        return {"ok": False, "state": "FAILED", "error": page_range_error}

    settings_str = build_sumatra_print_settings(options)

    # Simulation mode is ONLY used when explicitly passed (--simulate in automated test suites)
    if simulation_mode:
        if not printer_name or is_virtual_printer(printer_name):
            err = f'Cannot print to invalid or virtual printer "{printer_name}".'
            if status_callback:
                status_callback("FAILED", err, None)
            return {"ok": False, "state": "FAILED", "error": err}

        spooler_job_id = int(time.time() * 1000) % 90000 + 10000
        if status_callback:
            status_callback(
                "PRINT_SUBMITTED",
                f'Submitted to "{printer_name}" with settings [{settings_str}]',
                spooler_job_id,
            )
        time.sleep(0.05)
        if status_callback:
            status_callback(
                "PRINTING",
                f'Spooling pages to "{printer_name}" (Job #{spooler_job_id})',
                spooler_job_id,
            )
        time.sleep(0.05)
        if status_callback:
            status_callback(
                "COMPLETED",
                f'Completed silent print on "{printer_name}" [{settings_str}]',
                spooler_job_id,
            )
        return {
            "ok": True,
            "state": "COMPLETED",
            "spoolerJobId": spooler_job_id,
            "settingsApplied": settings_str,
            "printerName": printer_name,
        }

    # 1. Pre-flight check on real Windows printer
    preflight = verify_physical_windows_printer_ready(printer_name)
    if not preflight.get("ok"):
        state = preflight.get("state", "FAILED")
        err_msg = preflight.get("error", f'Printer "{printer_name}" is not ready.')
        if status_callback:
            status_callback(state, err_msg, None)
        return {"ok": False, "state": state, "error": err_msg}

    # 2. Method A: SumatraPDF CLI Silent Print (if SumatraPDF.exe is available)
    sumatra_exe = find_sumatra_executable()
    if sumatra_exe:
        cmd = [
            str(sumatra_exe),
            "-print-to",
            printer_name,
            "-print-settings",
            settings_str,
            "-silent",
            "-exit-when-done",
            str(pdf_path),
        ]
        try:
            if status_callback:
                status_callback(
                    "PRINT_SUBMITTED",
                    f'Submitted to SumatraPDF for "{printer_name}" [{settings_str}]',
                    None,
                )
            proc = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=90,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0:
                err_txt = (
                    proc.stderr.decode("utf-8", errors="ignore").strip()
                    or f"SumatraPDF failed with exit code {proc.returncode}"
                )
                if status_callback:
                    status_callback("FAILED", err_txt, None                    )
                    return {"ok": False, "state": "FAILED", "error": err_txt}

            err = (
                    "SumatraPDF exited successfully, but its Windows spooler job ID "
                    "could not be identified; print completion is unconfirmed."
            )
            if status_callback:
                    status_callback("UNCERTAIN", err, None)
            return {
                    "ok": False,
                    "state": "UNCERTAIN",
                    "error": err,
                    "settingsApplied": settings_str,
                    "printerName": printer_name,
            }
        except Exception as exc:
            err = f"SumatraPDF print outcome is unconfirmed: {exc}"
            if status_callback:
                    status_callback("UNCERTAIN", err, None)
            return {"ok": False, "state": "UNCERTAIN", "error": err}

    # 3. Method B: Native PDFium (pypdfium2) + Win32 GDI Spooler (works on all USB & Network GDI printers without external EXE)
    try:
        import pypdfium2 as pdfium  # type: ignore
        import win32con  # type: ignore
        import win32gui  # type: ignore
        import win32print  # type: ignore
        import win32ui  # type: ignore
        from PIL import ImageWin  # type: ignore

        h_printer = win32print.OpenPrinter(printer_name)
        try:
            printer_info = win32print.GetPrinter(h_printer, 2)
            devmode = printer_info.get("pDevMode")
            copies = max(1, min(999, int(options.get("copies") or 1)))
            paper_size = str(options.get("paperSize") or "a4").lower()
            color_mode = str(options.get("colorMode") or "bw").lower()
            sides = str(options.get("sides") or "simplex").lower()
            orientation = str(options.get("orientation") or "portrait").lower()

            if devmode:
                paper_map = {"a4": 9, "letter": 1, "a3": 8, "legal": 5}
                devmode.PaperSize = paper_map.get(paper_size, 9)
                devmode.Color = 2 if color_mode == "color" else 1
                devmode.Duplex = (
                    2 if sides in ("duplex", "double", "two-sided") else 1
                )
                devmode.Copies = copies
                devmode.Orientation = 2 if orientation == "landscape" else 1
                devmode.Fields |= (
                    win32con.DM_PAPERSIZE
                    | win32con.DM_COLOR
                    | win32con.DM_DUPLEX
                    | win32con.DM_COPIES
                    | win32con.DM_ORIENTATION
                )
                try:
                    win32print.DocumentProperties(
                        0,
                        h_printer,
                        printer_name,
                        devmode,
                        devmode,
                        win32con.DM_IN_BUFFER | win32con.DM_OUT_BUFFER,
                    )
                except Exception:
                    pass

            hdc_handle = win32gui.CreateDC("WINSPOOL", printer_name, devmode)
            hdc = win32ui.CreateDCFromHandle(hdc_handle)
            pdf_doc = None
            doc_started = False
            try:
                doc_name = f"PrintXpress - {pdf_path.name}"
                spooler_job_id = hdc.StartDoc(doc_name)
                if not spooler_job_id or int(spooler_job_id) <= 0:
                    err = f'Windows Print Spooler rejected StartDoc on "{printer_name}".'
                    if status_callback:
                        status_callback("FAILED", err, None)
                    return {"ok": False, "state": "FAILED", "error": err}
                doc_started = True

                if status_callback:
                    status_callback(
                        "PRINT_SUBMITTED",
                        f'Submitted to Windows GDI Spooler "{printer_name}" (Job #{spooler_job_id})',
                        int(spooler_job_id),
                    )

                printable_w = max(1, hdc.GetDeviceCaps(win32con.HORZRES))
                printable_h = max(1, hdc.GetDeviceCaps(win32con.VERTRES))

                pdf_doc = pdfium.PdfDocument(str(pdf_path))
                total_pages = len(pdf_doc)
                selected_pages = parse_selected_pages_0based(
                    str(options.get("pageRange") or "All"), total_pages
                )

                if status_callback:
                    status_callback(
                        "PRINTING",
                        f'Spooling {len(selected_pages)} page(s) x {copies} copy/copies to "{printer_name}"',
                        int(spooler_job_id),
                    )

                for idx in selected_pages:
                    page = pdf_doc[idx]
                    try:
                        bitmap = page.render(scale=300.0 / 72.0)
                        pil_img = bitmap.to_pil()
                        if color_mode != "color":
                            pil_img = pil_img.convert("L").convert("RGB")
                        else:
                            pil_img = pil_img.convert("RGB")

                        img_w, img_h = pil_img.size
                        scale = min(printable_w / max(1, img_w), printable_h / max(1, img_h))
                        draw_w = max(1, int(img_w * scale))
                        draw_h = max(1, int(img_h * scale))
                        off_x = max(0, (printable_w - draw_w) // 2)
                        off_y = max(0, (printable_h - draw_h) // 2)

                        hdc.StartPage()
                        dib = ImageWin.Dib(pil_img)
                        dib.draw(hdc.GetHandleOutput(), (off_x, off_y, off_x + draw_w, off_y + draw_h))
                        hdc.EndPage()
                    finally:
                        page.close()

                hdc.EndDoc()
                doc_started = False
            finally:
                if pdf_doc is not None:
                    try:
                        pdf_doc.close()
                    except Exception:
                        pass
                if doc_started:
                    try:
                        hdc.AbortDoc()
                    except Exception:
                        pass
                try:
                    hdc.DeleteDC()
                except Exception:
                    pass
        finally:
            win32print.ClosePrinter(h_printer)

        spool_check = monitor_windows_spooler_queue(
            printer_name, int(spooler_job_id), timeout_sec=35
        )
        if not spool_check["ok"]:
            if status_callback:
                status_callback(
                    spool_check["state"],
                    spool_check["error"],
                    int(spooler_job_id),
                )
            return spool_check

        if status_callback:
            status_callback(
                "COMPLETED",
                f'Successfully printed on "{printer_name}" (Spooler Job #{spooler_job_id})',
                int(spooler_job_id),
            )
        return {
            "ok": True,
            "state": "COMPLETED",
            "spoolerJobId": int(spooler_job_id),
            "settingsApplied": settings_str,
            "printerName": printer_name,
        }
    except ImportError:
        pass
    except Exception as exc:
        err = f'Windows GDI PDF print error on "{printer_name}": {exc}'
        if status_callback:
            status_callback("FAILED", err, None)
        return {"ok": False, "state": "FAILED", "error": err}

    # 4. Method C: Win32 RAW Spooler Submission (for PDF-capable USB/Network Laser & Ink Tank printers)
    try:
        import win32print  # type: ignore

        h_printer = win32print.OpenPrinter(printer_name)
        spooler_job_id = 0
        try:
            job_info = (f"PrintXpress - {pdf_path.name}", None, "RAW")
            spooler_job_id = int(win32print.StartDocPrinter(h_printer, 1, job_info) or 0)
            if spooler_job_id <= 0:
                err = f'Windows Spooler StartDocPrinter failed on "{printer_name}".'
                if status_callback:
                    status_callback("FAILED", err, None)
                return {"ok": False, "state": "FAILED", "error": err}

            if status_callback:
                status_callback(
                    "PRINT_SUBMITTED",
                    f'Submitted PDF stream to "{printer_name}" (Spooler Job #{spooler_job_id})',
                    spooler_job_id,
                )
            win32print.StartPagePrinter(h_printer)
            written = win32print.WritePrinter(h_printer, pdf_path.read_bytes())
            win32print.EndPagePrinter(h_printer)
            win32print.EndDocPrinter(h_printer)
            if not written or int(written) <= 0:
                err = f'Zero bytes written to Windows printer "{printer_name}".'
                if status_callback:
                    status_callback("FAILED", err, spooler_job_id)
                return {"ok": False, "state": "FAILED", "error": err}
        finally:
            win32print.ClosePrinter(h_printer)

        if status_callback:
            status_callback(
                "PRINTING",
                f'Spooling job #{spooler_job_id} on "{printer_name}"',
                spooler_job_id,
            )
        spool_check = monitor_windows_spooler_queue(
            printer_name, spooler_job_id, timeout_sec=25
        )
        if not spool_check["ok"]:
            if status_callback:
                status_callback(spool_check["state"], spool_check["error"], spooler_job_id)
            return spool_check

        if status_callback:
            status_callback("COMPLETED", f'Completed print on "{printer_name}"', spooler_job_id)
        return {
            "ok": True,
            "state": "COMPLETED",
            "spoolerJobId": spooler_job_id,
            "settingsApplied": settings_str,
            "printerName": printer_name,
        }
    except Exception as exc:
        err = f'Printer "{printer_name}" error: {exc}'
        if status_callback:
            status_callback("FAILED", err, None)
        return {"ok": False, "state": "FAILED", "error": err}


def monitor_windows_spooler_queue(
    printer_name: str,
    spooler_job_id: int,
    timeout_sec: int = 25,
) -> Dict[str, Any]:
    """
    Polls the Windows Print Spooler for paper out, jam, offline, or job error conditions.
    """
    if os.name != "nt":
        return {
            "ok": False,
            "state": "UNCERTAIN",
            "error": "Cannot confirm the submitted job without the Windows Print Spooler.",
        }

    if spooler_job_id <= 0:
        return {
            "ok": False,
            "state": "UNCERTAIN",
            "error": "The submitted Windows spooler job ID is invalid.",
        }

    try:
        import win32print  # type: ignore

        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            h_printer = win32print.OpenPrinter(printer_name)
            try:
                job = win32print.GetJob(h_printer, spooler_job_id, 2)
            finally:
                win32print.ClosePrinter(h_printer)

            status = int(job.get("Status") or 0)
            if status & JOB_STATUS_ERROR:
                return {
                    "ok": False,
                    "state": "FAILED",
                    "error": f'Windows Spooler job #{spooler_job_id} failed on "{printer_name}".',
                }
            if status & (
                JOB_STATUS_OFFLINE
                | JOB_STATUS_PAPEROUT
                | JOB_STATUS_BLOCKED_DEVQ
                | JOB_STATUS_USER_INTERVENTION
                | JOB_STATUS_PAUSED
            ):
                return {
                    "ok": False,
                    "state": "NEEDS_ATTENTION",
                    "error": f'Windows Spooler job #{spooler_job_id} needs attention on "{printer_name}".',
                }
            if status & JOB_STATUS_PRINTED:
                return {
                    "ok": True,
                    "state": "COMPLETED",
                    "spoolerJobId": spooler_job_id,
                }
            if status & JOB_STATUS_DELETED:
                return {
                    "ok": False,
                    "state": "UNCERTAIN",
                    "error": f'Windows Spooler job #{spooler_job_id} was deleted before successful completion was confirmed.',
                }
            time.sleep(0.5)
        return {
            "ok": False,
            "state": "UNCERTAIN",
            "error": f'Completion of Windows Spooler job #{spooler_job_id} could not be confirmed before timeout.',
        }
    except Exception as exc:
        return {
            "ok": False,
            "state": "UNCERTAIN",
            "error": f'Could not confirm Windows Spooler job #{spooler_job_id}: {exc}',
        }
