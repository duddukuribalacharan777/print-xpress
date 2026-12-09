#!/usr/bin/env python3
"""Focused simulated tests for Windows printer discovery and classification."""

import sys
import unittest
from pathlib import Path

AGENT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AGENT_DIR))

from printer_discovery import discover_windows_printers  # noqa: E402


class PrinterDiscoveryTests(unittest.TestCase):
    def test_includes_supported_connection_types_and_requires_bluetooth_port_marker(self) -> None:
        printers = discover_windows_printers(
            simulated_printers=[
                {"name": "USB Printer", "driverName": "Generic Driver", "portName": "USB001"},
                {"name": "Wi-Fi Printer", "driverName": "Generic Driver", "portName": "WSD-1234"},
                {
                    "name": "Ethernet Printer",
                    "driverName": "Generic Driver",
                    "portName": "IP_192.168.1.25",
                },
                {
                    "name": "Shared Printer",
                    "driverName": "Generic Driver",
                    "portName": r"\\PRINTSERVER\OfficePrinter",
                },
                {
                    "name": "Bluetooth Port Printer",
                    "driverName": "Generic Driver",
                    "portName": r"BTHENUM\DEV_1234",
                },
                {
                    "name": "Bluetooth Named Printer",
                    "driverName": "Generic Driver",
                    "portName": "USB002",
                },
            ]
        )

        by_name = {printer["name"]: printer for printer in printers}
        self.assertEqual(
            set(by_name),
            {
                "USB Printer",
                "Wi-Fi Printer",
                "Ethernet Printer",
                "Shared Printer",
                "Bluetooth Port Printer",
                "Bluetooth Named Printer",
            },
        )
        self.assertEqual(by_name["USB Printer"]["connectionType"], "USB (System Spooler)")
        self.assertEqual(by_name["Wi-Fi Printer"]["connectionType"], "Wi-Fi / LAN (IPP)")
        self.assertEqual(by_name["Ethernet Printer"]["connectionType"], "Ethernet / LAN")
        self.assertEqual(by_name["Shared Printer"]["connectionType"], "Shared Network")
        self.assertEqual(by_name["Bluetooth Port Printer"]["connectionType"], "Bluetooth")
        self.assertEqual(
            by_name["Bluetooth Named Printer"]["connectionType"], "USB (System Spooler)"
        )

    def test_excludes_known_virtual_printers_without_ambiguous_keyword_false_positives(self) -> None:
        printers = discover_windows_printers(
            simulated_printers=[
                {
                    "name": "Microsoft Print to PDF",
                    "driverName": "Microsoft Print To PDF",
                    "portName": "PORTPROMPT:",
                },
                {
                    "name": "Microsoft XPS Document Writer",
                    "driverName": "Microsoft XPS Document Writer v4",
                    "portName": "XPSPort:",
                },
                {
                    "name": "Send To OneNote 16",
                    "driverName": "Send to Microsoft OneNote 16 Driver",
                    "portName": "nul:",
                },
                {
                    "name": "Fax Queue",
                    "driverName": "Microsoft Shared Fax Driver",
                    "portName": "SHRFAX:",
                    "attributes": 0x00004000,
                },
                {
                    "name": "Fax",
                    "driverName": "Generic Printer Driver",
                    "portName": "USB004",
                },
                {
                    "name": "Fax Department Printer",
                    "driverName": "Generic Printer Driver",
                    "portName": "USB003",
                },
                {
                    "name": "PDF Port Printer",
                    "driverName": "Generic Printer Driver",
                    "portName": "PDF-USB001",
                },
            ]
        )

        by_name = {printer["name"]: printer for printer in printers}
        self.assertEqual(
            set(by_name),
            {"Fax", "Fax Department Printer", "PDF Port Printer"},
        )
        self.assertEqual(by_name["Fax"]["connectionType"], "USB (System Spooler)")
        self.assertEqual(
            by_name["Fax Department Printer"]["connectionType"], "USB (System Spooler)"
        )
        self.assertEqual(
            by_name["PDF Port Printer"]["connectionType"], "USB (System Spooler)"
        )


if __name__ == "__main__":
    unittest.main()
