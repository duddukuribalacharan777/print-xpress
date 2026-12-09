#!/usr/bin/env python3
"""
PrintXpress Windows Desktop Agent — Environment, Hardware & Print Testing Utility
Covers:
- TASK 2: Windows 10/11 x64 compatibility checks (PySide6, Win32 Spooler, pywin32,
          PDFium, SumatraPDF, Windows DPAPI, HKCU Startup Registry)
- TASK 3: Multi-printer hardware audit reporting name, driver, port, online status,
          colour support, duplex support, and supported paper sizes
- TASK 4: Real hardware & simulation test-print utility (B&W, Colour, A4, Copies,
          Duplex, and Printer Selection) with authentic PDF generation
"""

import argparse
import ctypes
import ctypes.wintypes
import importlib
import json
import os
import platform
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

AGENT_DIR = Path(__file__).resolve().parent
if str(AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_DIR))

from background_service import (  # noqa: E402
    _resolve_startup_command,
    is_windows_startup_enabled,
)
from pdf_engine import (  # noqa: E402
    find_sumatra_executable,
    print_pdf_silently,
    verify_pdf_file,
)
from printer_discovery import discover_windows_printers, is_virtual_printer  # noqa: E402
from security_store import _dpapi_decrypt, _dpapi_encrypt  # noqa: E402


def _detect_windows_edition() -> Dict[str, Any]:
    sys_name = platform.system()
    machine = platform.machine() or ""
    release = platform.release() or ""
    version_str = platform.version() or ""
    is_64bit = sys.maxsize > 2**32 or machine.lower() in ("amd64", "x86_64")

    if sys_name != "Windows":
        return {
            "isWindows": False,
            "os": f"{sys_name} {release} ({machine})",
            "isWindows10": False,
            "isWindows11": False,
            "is64Bit": is_64bit,
            "build": None,
            "status": "NON_WINDOWS_ENV",
        }

    build_num: Optional[int] = None
    try:
        win_ver = sys.getwindowsversion()  # type: ignore[attr-defined]
        build_num = int(win_ver.build)
    except Exception:
        parts = version_str.split(".")
        if len(parts) >= 3 and parts[2].isdigit():
            build_num = int(parts[2])

    is_win11 = build_num is not None and build_num >= 22000
    is_win10 = build_num is not None and 10240 <= build_num < 22000
    supported = is_64bit and (is_win10 or is_win11)
    return {
        "isWindows": True,
        "os": f"Windows {'11' if is_win11 else ('10' if is_win10 else release)} ({machine}, build {build_num})",
        "isWindows10": is_win10,
        "isWindows11": is_win11,
        "is64Bit": is_64bit,
        "build": build_num,
        "status": "PASS" if supported else "WARN_UNSUPPORTED_VERSION",
    }


def _check_module(mod_name: str) -> Dict[str, Any]:
    try:
        mod = importlib.import_module(mod_name)
        ver = getattr(mod, "__version__", getattr(mod, "VERSION", "installed"))
        return {"ok": True, "status": "PASS", "version": str(ver)}
    except Exception as exc:
        return {"ok": False, "status": "MISSING", "error": str(exc)}


def check_windows_environment() -> Dict[str, Any]:
    """
    Performs an honest check of the current OS and Windows Print Agent runtime dependencies.
    Never marks Windows-native checks as PASS when running on Linux/macOS.
    """
    os_info = _detect_windows_edition()
    is_win = os_info["isWindows"]
    py_ok = sys.version_info >= (3, 11)

    checks: Dict[str, Dict[str, Any]] = {
        "os_windows_x64": {
            "status": os_info["status"],
            "ok": is_win and os_info["is64Bit"] and (os_info["isWindows10"] or os_info["isWindows11"]),
            "detail": os_info["os"],
        },
        "python_runtime": {
            "status": "PASS" if py_ok else "WARN_OLD_PYTHON",
            "ok": py_ok,
            "detail": platform.python_version(),
        },
        "PySide6_gui": _check_module("PySide6"),
        "pypdfium2_pdfium": _check_module("pypdfium2"),
        "Pillow_imaging": _check_module("PIL"),
        "requests_http": _check_module("requests"),
    }

    # Verify PDFium native library actually binds if pypdfium2 is present
    if checks["pypdfium2_pdfium"]["ok"]:
        try:
            import pypdfium2 as pdfium  # type: ignore

            doc = pdfium.PdfDocument.new()
            doc.close()
            checks["pypdfium2_native_dll"] = {"ok": True, "status": "PASS", "detail": "PDFium native library loaded"}
        except Exception as exc:
            checks["pypdfium2_native_dll"] = {"ok": False, "status": "FAIL", "error": str(exc)}
    else:
        checks["pypdfium2_native_dll"] = {
            "ok": False,
            "status": "MISSING",
            "detail": "Install pypdfium2>=4.27.0",
        }

    sumatra = find_sumatra_executable()
    checks["sumatrapdf_optional"] = {
        "ok": True,
        "status": "PASS" if sumatra else "OPTIONAL_NOT_FOUND",
        "detail": str(sumatra) if sumatra else "Not installed; Method B (pypdfium2 + Win32 GDI) will be used",
    }

    if not is_win:
        for key in ("pywin32_spooler", "windows_print_spooler", "windows_dpapi", "windows_startup_registry"):
            checks[key] = {
                "ok": False,
                "status": "SKIPPED_NON_WINDOWS",
                "detail": "Requires execution on Windows 10/11 x64 host",
            }
    else:
        # 1. pywin32
        pywin_res = _check_module("win32print")
        if pywin_res["ok"]:
            ui_res = _check_module("win32ui")
            gui_res = _check_module("win32gui")
            pywin_res["ok"] = ui_res["ok"] and gui_res["ok"]
            pywin_res["status"] = "PASS" if pywin_res["ok"] else "FAIL"
        checks["pywin32_spooler"] = pywin_res

        # 2. Windows Print Spooler live enumeration
        try:
            import win32print  # type: ignore

            raw_prns = win32print.EnumPrinters(
                win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS, None, 2
            )
            checks["windows_print_spooler"] = {
                "ok": True,
                "status": "PASS",
                "detail": f"Spooler active ({len(raw_prns)} total Windows queue(s) visible)",
            }
        except Exception as exc:
            checks["windows_print_spooler"] = {
                "ok": False,
                "status": "FAIL",
                "error": f"Print Spooler error: {exc}",
            }

        # 3. Windows DPAPI CryptProtectData / CryptUnprotectData probe
        try:
            probe = b"PrintXpressDPAPIProbe-2026"
            enc = _dpapi_encrypt(probe)
            dec = _dpapi_decrypt(enc)
            if enc.startswith(b"DPAPI:") and dec == probe:
                checks["windows_dpapi"] = {
                    "ok": True,
                    "status": "PASS",
                    "detail": "CryptProtectData/CryptUnprotectData verified",
                }
            else:
                checks["windows_dpapi"] = {
                    "ok": False,
                    "status": "FAIL",
                    "detail": "DPAPI prefix missing or round-trip mismatch",
                }
        except Exception as exc:
            checks["windows_dpapi"] = {"ok": False, "status": "FAIL", "error": str(exc)}

        # 4. Windows HKCU Startup Registry integration check (read-only + command resolution)
        try:
            import winreg  # type: ignore

            key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ):
                pass
            enabled = is_windows_startup_enabled()
            resolved_cmd = _resolve_startup_command()
            checks["windows_startup_registry"] = {
                "ok": True,
                "status": "PASS",
                "detail": f"HKCU\\...\\Run accessible (registered={enabled}, cmd={resolved_cmd})",
            }
        except Exception as exc:
            checks["windows_startup_registry"] = {"ok": False, "status": "FAIL", "error": str(exc)}

    all_required_ok = all(v.get("ok") for k, v in checks.items() if k != "sumatrapdf_optional")
    return {
        "ok": all_required_ok,
        "environment": os_info,
        "checks": checks,
    }


def audit_physical_printers(
    simulated_printers: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Detects all installed physical Windows printers and returns full hardware metadata:
    Printer name, Driver, Port, Connection Type, Online Status, Colour support,
    Duplex support, and Supported Paper Sizes.
    """
    printers = discover_windows_printers(
        include_virtual=False, simulated_printers=simulated_printers
    )
    report_rows: List[Dict[str, Any]] = []
    for p in printers:
        report_rows.append(
            {
                "name": p.get("name", ""),
                "driver": p.get("driverName") or p.get("model") or "",
                "port": p.get("portName") or "",
                "connectionType": p.get("connectionType") or "",
                "status": p.get("status") or "OFFLINE",
                "supportsColor": bool(p.get("supportsColor")),
                "supportsDuplex": bool(p.get("supportsDuplex")),
                "paperSizes": p.get("paperSizes") or [],
                "isDefault": bool(p.get("isDefault")),
            }
        )
    return {
        "ok": True,
        "os": platform.system(),
        "physicalPrinterCount": len(report_rows),
        "printers": report_rows,
    }


def generate_diagnostic_test_pdf(
    output_path: Path,
    printer_name: str,
    color_mode: str = "bw",
    paper_size: str = "a4",
    copies: int = 1,
    sides: str = "simplex",
) -> Path:
    """
    Generates a genuine, multi-page (2 pages when duplex, 1 page otherwise) valid %PDF-1.4
    diagnostic test document with grayscale and CMYK/RGB calibration bars.
    """
    is_duplex = sides.lower() in ("duplex", "double", "two-sided")
    ts_str = time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())

    # A4 = 595x842 pt, Letter = 612x792 pt, A3 = 842x1191 pt, Legal = 612x1008 pt
    size_dims = {
        "a4": (595, 842),
        "letter": (612, 792),
        "a3": (842, 1191),
        "legal": (612, 1008),
    }
    page_w, page_h = size_dims.get(paper_size.lower(), (595, 842))

    def _pdf_escape(txt: str) -> str:
        return txt.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    def _page_stream(page_idx: int, total_pages: int) -> bytes:
        top = page_h - 60
        lines = [
            f"PrintXpress Physical Hardware Verification Page ({page_idx}/{total_pages})",
            f"Target Printer: {printer_name}",
            f"Color Mode: {color_mode.upper()} | Paper Size: {paper_size.upper()} | Copies: {copies} | Sides: {sides.upper()}",
            f"Generated: {ts_str}",
            "Status Check: Verify margins, grayscale gradient, colour bars, and paper feed alignment.",
        ]
        cmds = [
            "BT",
            "/F1 15 Tf",
            f"48 {top} Td",
            f"({_pdf_escape(lines[0])}) Tj",
            "/F1 11 Tf",
        ]
        for line in lines[1:]:
            cmds.append("0 -22 Td")
            cmds.append(f"({_pdf_escape(line)}) Tj")
        cmds.append("ET")

        # Border & calibration bars
        cmds.append(f"0.2 0.2 0.2 RG 1 w 36 36 {page_w - 72} {page_h - 72} re S")
        bar_y = top - 160
        if color_mode.lower() == "color":
            # RGB + Yellow calibration blocks
            cmds.append(f"0.86 0.15 0.15 rg 48 {bar_y} 95 28 re f")
            cmds.append(f"0.13 0.65 0.32 rg 155 {bar_y} 95 28 re f")
            cmds.append(f"0.15 0.39 0.92 rg 262 {bar_y} 95 28 re f")
            cmds.append(f"0.92 0.70 0.03 rg 369 {bar_y} 95 28 re f")
        else:
            # Grayscale ramp
            cmds.append(f"0.10 g 48 {bar_y} 95 28 re f")
            cmds.append(f"0.35 g 155 {bar_y} 95 28 re f")
            cmds.append(f"0.60 g 262 {bar_y} 95 28 re f")
            cmds.append(f"0.85 g 369 {bar_y} 95 28 re f")

        return "\n".join(cmds).encode("latin-1", errors="replace")

    total_pages = 2 if is_duplex else 1
    streams = [_page_stream(i + 1, total_pages) for i in range(total_pages)]

    objects: List[bytes] = []
    # 1: Catalog, 2: Pages, 3: Font, then per-page: Page obj + Content stream
    page_ids = []
    next_id = 4
    page_objs: List[bytes] = []
    for st in streams:
        page_obj_id = next_id
        content_obj_id = next_id + 1
        next_id += 2
        page_ids.append(page_obj_id)
        page_objs.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w} {page_h}] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_obj_id} 0 R >>".encode("ascii")
        )
        page_objs.append(
            f"<< /Length {len(st)} >>\nstream\n".encode("ascii") + st + b"\nendstream"
        )

    kids_str = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids_str}] /Count {len(page_ids)} >>".encode("ascii"))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.extend(page_objs)

    pdf_parts = [b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"]
    offsets = [0]
    for idx, body in enumerate(objects, start=1):
        offsets.append(sum(len(p) for p in pdf_parts))
        pdf_parts.append(f"{idx} 0 obj\n".encode("ascii") + body + b"\nendobj\n")

    xref_offset = sum(len(p) for p in pdf_parts)
    xref_lines = [f"xref\n0 {len(objects) + 1}\n".encode("ascii"), b"0000000000 65535 f \n"]
    for off in offsets[1:]:
        xref_lines.append(f"{off:010d} 00000 n \n".encode("ascii"))

    trailer = (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    ).encode("ascii")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(b"".join(pdf_parts + xref_lines + [trailer]))
    return output_path


def run_hardware_test_print(
    printer_name: str,
    color_mode: str = "bw",
    paper_size: str = "a4",
    copies: int = 1,
    sides: str = "simplex",
    simulation_mode: bool = False,
) -> Dict[str, Any]:
    """
    Generates a diagnostic test PDF and submits it to the selected Windows printer.
    Never fakes success on non-Windows OS unless simulation_mode=True is explicitly requested.
    """
    clean_printer = (printer_name or "").strip()
    if not clean_printer:
        return {"ok": False, "state": "FAILED", "error": "Printer name is required."}
    if is_virtual_printer(clean_printer):
        return {
            "ok": False,
            "state": "FAILED",
            "error": f'"{clean_printer}" is a virtual printer. Select a physical USB, Wi-Fi, or LAN printer.',
        }

    temp_dir = Path(tempfile.mkdtemp(prefix="pxa_hw_test_"))
    pdf_path = temp_dir / "PrintXpress_Diagnostic_Test.pdf"
    try:
        generate_diagnostic_test_pdf(
            pdf_path,
            printer_name=clean_printer,
            color_mode=color_mode,
            paper_size=paper_size,
            copies=copies,
            sides=sides,
        )
        ver = verify_pdf_file(pdf_path)
        if not ver.get("ok"):
            return {"ok": False, "state": "FAILED", "error": ver.get("error")}

        events: List[Dict[str, Any]] = []

        def _cb(state: str, msg: str, spooler_id: Optional[int]) -> None:
            events.append({"state": state, "message": msg, "spoolerJobId": spooler_id})

        res = print_pdf_silently(
            pdf_path=pdf_path,
            printer_name=clean_printer,
            options={
                "colorMode": color_mode,
                "paperSize": paper_size,
                "copies": copies,
                "sides": sides,
                "orientation": "portrait",
                "pageRange": "All",
            },
            simulation_mode=simulation_mode,
            status_callback=_cb,
        )
        return {**res, "events": events, "pdfSha256": ver.get("sha256")}
    finally:
        try:
            if pdf_path.exists():
                pdf_path.unlink()
            if temp_dir.exists():
                temp_dir.rmdir()
        except Exception:
            pass


def run_hardware_test_suite(
    bw_printer: Optional[str] = None,
    color_printer: Optional[str] = None,
    simulation_mode: bool = False,
    simulated_printers: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Runs the 5-case print verification suite:
    1. Black-and-white A4 test
    2. Colour A4 test
    3. A4 Multiple copies (2 copies)
    4. Duplex A4 test
    5. Printer selection routing verification
    """
    discovered = discover_windows_printers(
        include_virtual=False, simulated_printers=simulated_printers
    )
    if not bw_printer and discovered:
        bw_printer = discovered[0]["name"]
    if not color_printer and discovered:
        color_candidates = [p["name"] for p in discovered if p.get("supportsColor")]
        color_printer = color_candidates[0] if color_candidates else bw_printer

    if not bw_printer:
        return {
            "ok": False,
            "error": "No physical Windows printers detected to run the hardware print suite.",
            "cases": [],
        }

    target_color = color_printer or bw_printer
    cases_spec = [
        {"case": "bw_a4", "printer": bw_printer, "colorMode": "bw", "paperSize": "a4", "copies": 1, "sides": "simplex"},
        {"case": "color_a4", "printer": target_color, "colorMode": "color", "paperSize": "a4", "copies": 1, "sides": "simplex"},
        {"case": "a4_multicopy_2x", "printer": bw_printer, "colorMode": "bw", "paperSize": "a4", "copies": 2, "sides": "simplex"},
        {"case": "duplex_a4", "printer": bw_printer, "colorMode": "bw", "paperSize": "a4", "copies": 1, "sides": "duplex"},
    ]

    results: List[Dict[str, Any]] = []
    for spec in cases_spec:
        out = run_hardware_test_print(
            printer_name=str(spec["printer"]),
            color_mode=str(spec["colorMode"]),
            paper_size=str(spec["paperSize"]),
            copies=int(spec["copies"]),
            sides=str(spec["sides"]),
            simulation_mode=simulation_mode,
        )
        results.append({"case": spec["case"], "requestedPrinter": spec["printer"], **out})

    routing_ok = (
        results[0]["printerName"] == bw_printer if results[0].get("ok") else False
    ) and (
        results[1]["printerName"] == target_color if results[1].get("ok") else False
    )
    results.append(
        {
            "case": "printer_selection_routing",
            "ok": routing_ok,
            "bwPrinter": bw_printer,
            "colorPrinter": target_color,
        }
    )

    return {
        "ok": all(r.get("ok") for r in results),
        "simulationMode": simulation_mode,
        "cases": results,
    }


def _print_hardware_table(audit: Dict[str, Any]) -> None:
    print("=" * 78)
    print(f"PRINTXPRESS PHYSICAL PRINTER HARDWARE AUDIT ({audit.get('os')})")
    print("=" * 78)
    printers = audit.get("printers") or []
    if not printers:
        print("No physical printers detected.")
        return
    for idx, p in enumerate(printers, start=1):
        default_tag = " [OS DEFAULT]" if p.get("isDefault") else ""
        print(
            f"{idx}. {p['name']}{default_tag}\n"
            f"   Driver: {p['driver']} | Port: {p['port']} ({p['connectionType']})\n"
            f"   Status: {p['status']} | Colour: {p['supportsColor']} | "
            f"Duplex: {p['supportsDuplex']} | Papers: {', '.join(p['paperSizes'])}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="PrintXpress Windows Compatibility, Hardware Audit & Test-Print Utility"
    )
    parser.add_argument("--check-env", action="store_true", help="Run Windows 10/11 & dependency compatibility checks")
    parser.add_argument("--hardware-audit", action="store_true", help="Inspect installed physical printers & capabilities")
    parser.add_argument("--test-print", action="store_true", help="Execute a test print on a physical printer")
    parser.add_argument("--test-suite", action="store_true", help="Run B&W, Colour, A4, 2x Copies, and Duplex suite")
    parser.add_argument("--printer", default="", help="Target B&W / main physical printer name")
    parser.add_argument("--color-printer", default="", help="Target colour physical printer name")
    parser.add_argument("--color-mode", default="bw", choices=["bw", "color"])
    parser.add_argument("--paper-size", default="a4", choices=["a4", "letter", "a3", "legal"])
    parser.add_argument("--copies", type=int, default=1)
    parser.add_argument("--sides", default="simplex", choices=["simplex", "duplex"])
    parser.add_argument("--simulate", action="store_true", help="Explicit simulation mode for non-Windows CI testing")
    parser.add_argument("--json", action="store_true", help="Output raw JSON")

    args = parser.parse_args()

    if args.check_env:
        res = check_windows_environment()
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.hardware_audit:
        audit = audit_physical_printers()
        if args.json:
            print(json.dumps(audit, indent=2))
        else:
            _print_hardware_table(audit)
        return 0

    if args.test_suite:
        suite = run_hardware_test_suite(
            bw_printer=args.printer or None,
            color_printer=args.color_printer or None,
            simulation_mode=args.simulate,
        )
        print(json.dumps(suite, indent=2))
        return 0 if suite.get("ok") else 1

    if args.test_print:
        printer_name = args.printer
        if not printer_name:
            found = discover_windows_printers(include_virtual=False)
            printer_name = found[0]["name"] if found else ""
        res = run_hardware_test_print(
            printer_name=printer_name,
            color_mode=args.color_mode,
            paper_size=args.paper_size,
            copies=args.copies,
            sides=args.sides,
            simulation_mode=args.simulate,
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
