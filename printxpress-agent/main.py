#!/usr/bin/env python3
"""
PrintXpress Windows Desktop Printing Agent — Entry Point (CLI + GUI + Background Service)
Supports:
- Desktop GUI mode (default): `python main.py`
- Background station service mode: `python main.py --background`
- Request 6-digit pairing code: `python main.py --request-code`
- Pair directly with 6-digit code: `python main.py --pair 123456`
- List detected Windows printers & capabilities: `python main.py --list-printers`
- Run Windows 10/11 compatibility checks: `python main.py --check-env`
- Run physical printer hardware audit: `python main.py --hardware-audit`
- Run real hardware / simulated test print: `python main.py --test-print --printer "..."`
- Run 5-case print verification suite: `python main.py --test-suite`
- Run single poll & print cycle (for automated E2E tests): `python main.py --poll-once --simulate`
"""

import argparse
import json
import os
import sys
import time

from background_service import AGENT_VERSION, PrintXpressStationWorker, register_windows_startup
from diagnostics import (
    _print_hardware_table,
    audit_physical_printers,
    check_windows_environment,
    run_hardware_test_print,
    run_hardware_test_suite,
)
from gui_app import launch_desktop_gui
from printer_discovery import discover_windows_printers


def _default_server_url() -> str:
    env_url = os.environ.get("PRINTXPRESS_SERVER_URL", "").strip()
    if env_url:
        return env_url
    if getattr(sys, "frozen", False):
        return "https://printxpress.ai.studio"
    return "http://127.0.0.1:3000"


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"PrintXpress Windows Desktop Print Agent v{AGENT_VERSION}"
    )
    parser.add_argument(
        "--server",
        default=_default_server_url(),
        help="PrintXpress backend base URL (HTTPS required in production)",
    )
    parser.add_argument(
        "--allow-insecure-http",
        action="store_true",
        help="Allow non-localhost HTTP URLs for isolated local LAN development only",
    )
    parser.add_argument(
        "--simulate",
        action="store_true",
        help="Run in simulation mode for automated testing without physical paper output",
    )
    parser.add_argument(
        "--check-env",
        action="store_true",
        help="Verify Windows 10/11 compatibility, PySide6, Win32 Spooler, PDFium, DPAPI, and Startup registry",
    )
    parser.add_argument(
        "--hardware-audit",
        action="store_true",
        help="Detect all physical Windows printers and report driver, port, status, colour, duplex, and paper sizes",
    )
    parser.add_argument(
        "--test-print",
        action="store_true",
        help="Execute a hardware test print on a selected physical printer",
    )
    parser.add_argument(
        "--test-suite",
        action="store_true",
        help="Run B&W, Colour, A4, Multiple copies (2x), and Duplex hardware test suite",
    )
    parser.add_argument("--printer", default="", help="Selected B&W/main physical printer name for test prints")
    parser.add_argument("--color-printer", default="", help="Selected colour physical printer name for test suites")
    parser.add_argument("--color-mode", default="bw", choices=["bw", "color"])
    parser.add_argument("--paper-size", default="a4", choices=["a4", "letter", "a3", "legal"])
    parser.add_argument("--copies", type=int, default=1)
    parser.add_argument("--sides", default="simplex", choices=["simplex", "duplex"])
    parser.add_argument(
        "--request-code",
        action="store_true",
        help="Request a 6-digit pairing code from the backend and print JSON output",
    )
    parser.add_argument(
        "--pair",
        metavar="SIX_DIGIT_CODE",
        help="Pair this Windows PC with a 6-digit pairing code",
    )
    parser.add_argument(
        "--email",
        default=None,
        help="Optional shop email when pairing via CLI",
    )
    parser.add_argument(
        "--list-printers",
        action="store_true",
        help="Discover installed Windows printers and output their capabilities as JSON",
    )
    parser.add_argument(
        "--select-printers",
        nargs=2,
        metavar=("MAIN_PRINTER", "COLOR_PRINTER"),
        help="Configure main B&W printer and colour printer",
    )
    parser.add_argument(
        "--heartbeat",
        action="store_true",
        help="Send an immediate heartbeat to the PrintXpress backend",
    )
    parser.add_argument(
        "--poll-once",
        action="store_true",
        help="Poll for the next eligible print job once and process it",
    )
    parser.add_argument(
        "--background",
        action="store_true",
        help="Run headless background station daemon continuously",
    )

    args = parser.parse_args()

    if args.check_env:
        res = check_windows_environment()
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.hardware_audit:
        audit = audit_physical_printers()
        _print_hardware_table(audit)
        print(json.dumps(audit, indent=2))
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

    worker = PrintXpressStationWorker(
        server_url=args.server,
        simulation_mode=args.simulate,
        allow_insecure_http=args.allow_insecure_http,
    )

    if args.list_printers:
        printers = worker.refresh_printers()
        print(json.dumps({"ok": True, "printers": printers}, indent=2))
        return 0

    if args.request_code:
        res = worker.request_six_digit_pairing_code()
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.pair:
        res = worker.pair_directly_with_code(args.pair, email=args.email)
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.select_printers:
        main_p, color_p = args.select_printers
        res = worker.select_printers(main_p, color_p)
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.heartbeat:
        res = worker.send_heartbeat()
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.poll_once:
        res = worker.poll_and_process_once()
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1

    if args.background:
        register_windows_startup(enable=True)
        worker.start_station()
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            worker.stop_station()
        return 0

    return launch_desktop_gui(worker)


if __name__ == "__main__":
    sys.exit(main())
