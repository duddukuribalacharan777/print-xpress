"""
PrintXpress Windows Desktop Agent — Physical Windows Printer Discovery & Capability Inspector
Detects only physical printers installed in Windows:
- USB printers (USB001, DOT4, etc.)
- Wi-Fi printers (WSD, IPP, wireless network ports)
- Ethernet/LAN printers (Standard TCP/IP, IP_*, LPR, LAN ports)
- Shared network printers (\\\\server\\printer, SMB/RPC print shares)

Excludes virtual and software printers (Microsoft Print to PDF, Microsoft XPS Document Writer,
OneNote, Fax, Adobe PDF, Foxit PDF, CutePDF, PDFCreator, etc.) by inspecting DriverName,
PortName, Printer Attributes, and Device Name.
"""

import json
import os
import re
import subprocess
from typing import Any, Dict, List, Optional

# Windows GDI DeviceCapabilities constants
DC_PAPERS = 2
DC_PAPERNAMES = 16
DC_DUPLEX = 7
DC_COLORDEVICE = 32

# Windows Printer Status & Attribute flags
PRINTER_STATUS_PAUSED = 0x00000001
PRINTER_STATUS_ERROR = 0x00000002
PRINTER_STATUS_PAPER_JAM = 0x00000008
PRINTER_STATUS_PAPER_OUT = 0x00000010
PRINTER_STATUS_OFFLINE = 0x00000080
PRINTER_STATUS_NOT_AVAILABLE = 0x00001000
PRINTER_ATTRIBUTE_SHARED = 0x00000008
PRINTER_ATTRIBUTE_NETWORK = 0x00000010
PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400
PRINTER_ATTRIBUTE_FAX = 0x00004000

VIRTUAL_PRINTER_NAME_KEYWORDS = (
    "microsoft print to pdf",
    "print to pdf",
    "microsoft xps document writer",
    "xps document writer",
    "onenote",
    "send to microsoft onenote",
    "adobe pdf",
    "foxit reader pdf",
    "foxit pdf",
    "cutepdf",
    "pdfcreator",
    "bullzip",
    "dopdf",
    "nitro pdf",
    "primopdf",
    "pdf-xchange",
    "anydesk printer",
    "teamviewer print",
    "journal note writer",
    "google cloud print",
    "simulated windows spooler",
)

VIRTUAL_DRIVER_KEYWORDS = (
    "microsoft print to pdf",
    "microsoft xps document writer",
    "microsoft shared fax",
    "send to microsoft onenote",
    "onenote",
    "adobe pdf",
    "foxit",
    "cutepdf",
    "pdfcreator",
    "bullzip",
    "dopdf",
    "nitro pdf",
    "primopdf",
    "pdf-xchange",
    "anydesk",
    "teamviewer",
    "microsoft virtual",
    "virtual printer",
)

VIRTUAL_PORT_PREFIXES_OR_KEYWORDS = (
    "portprompt:",
    "file:",
    "xpsport:",
    "shrfax:",
    "nul:",
    "microsoft.office.onenote",
    "onenote",
    "foxit",
    "bullzip",
    "cutepdf",
    "primopdf",
    "dopdf",
    "pdfcreator",
    "anydesk",
    "teamviewer",
)

IPV4_PATTERN = re.compile(r"(?:\d{1,3}\.){3}\d{1,3}")


def is_virtual_printer(
    name: str,
    driver_name: Optional[str] = None,
    port_name: Optional[str] = None,
    attributes: int = 0,
) -> bool:
    """
    Identifies virtual or software printers using Windows driver, port, attributes, and device name.
    """
    if attributes & PRINTER_ATTRIBUTE_FAX:
        return True

    clean_name = (name or "").strip().lower()
    clean_driver = (driver_name or "").strip().lower()
    clean_port = (port_name or "").strip().lower()

    if not clean_name:
        return True

    if any(k in clean_name for k in VIRTUAL_PRINTER_NAME_KEYWORDS):
        return True

    if clean_driver and any(k in clean_driver for k in VIRTUAL_DRIVER_KEYWORDS):
        return True

    if clean_port:
        for vp in VIRTUAL_PORT_PREFIXES_OR_KEYWORDS:
            if clean_port.startswith(vp) or vp in clean_port:
                return True

    return False


def classify_printer_connection_type(
    name: str,
    driver_name: str = "",
    port_name: str = "",
    server_name: str = "",
    attributes: int = 0,
) -> str:
    """
    Determines the physical connection type (USB, Wi-Fi / LAN, Ethernet / LAN, Shared Network)
    from the Windows port name, server name, driver, and printer attributes.
    """
    clean_name = (name or "").strip()
    clean_port = (port_name or "").strip()
    clean_port_lower = clean_port.lower()
    clean_name_lower = clean_name.lower()
    clean_driver_lower = (driver_name or "").strip().lower()
    clean_server = (server_name or "").strip()

    # Windows Bluetooth printer ports use BTH* names; do not infer Bluetooth from the queue name.
    if clean_port_lower.startswith(("bth", "bluetooth")):
        return "Bluetooth"

    # 1. Shared Network Printer (UNC path \\server\printer or remote print server)
    if (
        clean_server
        or clean_name.startswith("\\\\")
        or clean_port.startswith("\\\\")
        or (
            (attributes & PRINTER_ATTRIBUTE_NETWORK)
            and (attributes & PRINTER_ATTRIBUTE_SHARED)
        )
    ):
        return "Shared Network"

    # 2. Wi-Fi / Wireless / WSD / IPP Printers
    if (
        clean_port_lower.startswith("wsd")
        or "ipp" in clean_port_lower
        or "wifi" in clean_port_lower
        or "wi-fi" in clean_port_lower
        or "wlan" in clean_port_lower
        or "airprint" in clean_port_lower
        or "wifi" in clean_name_lower
        or "wi-fi" in clean_name_lower
        or "wireless" in clean_name_lower
        or "wireless" in clean_driver_lower
    ):
        return "Wi-Fi / LAN (IPP)"

    # 3. Ethernet / LAN / TCP/IP Network Printers
    if (
        clean_port_lower.startswith("ip_")
        or clean_port_lower.startswith("tcp")
        or clean_port_lower.startswith("http://")
        or clean_port_lower.startswith("https://")
        or "standard tcp/ip" in clean_port_lower
        or "lpr" in clean_port_lower
        or "ethernet" in clean_port_lower
        or IPV4_PATTERN.search(clean_port_lower) is not None
        or (attributes & PRINTER_ATTRIBUTE_NETWORK)
    ):
        return "Ethernet / LAN"

    # 4. Local USB / Hardware Spooler Port (USB001, DOT4_001, etc.)
    return "USB (System Spooler)"


def discover_windows_printers(
    include_virtual: bool = False,
    simulated_printers: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """
    Discovers installed physical Windows printers and queries their hardware capabilities
    (supportsColor, supportsDuplex, paperSizes, connectionType, driverName, portName, status ONLINE/OFFLINE)
    via Win32 Spooler APIs (with PowerShell Get-Printer fallback on Windows).
    Never returns fake or virtual printers.
    """
    if simulated_printers is not None:
        deduped_sim: List[Dict[str, Any]] = []
        seen_sim = set()
        for p in simulated_printers:
            p_name = str(p.get("name") or "").strip()
            p_driver = str(p.get("driverName") or p.get("model") or "")
            p_port = str(p.get("portName") or "")
            attributes = int(p.get("attributes") or 0)
            if not p_name:
                continue
            if not include_virtual and is_virtual_printer(
                p_name, p_driver, p_port, attributes
            ):
                continue
            key = p_name.lower()
            if key in seen_sim:
                continue
            seen_sim.add(key)
            conn_type = p.get("connectionType") or classify_printer_connection_type(
                p_name, p_driver, p_port
            )
            deduped_sim.append(
                {
                    **p,
                    "name": p_name,
                    "model": p.get("model") or p_driver or p_name,
                    "driverName": p_driver or p.get("model") or p_name,
                    "portName": p_port or "USB001",
                    "connectionType": conn_type,
                }
            )
        return deduped_sim

    if os.name != "nt":
        return []

    discovered: List[Dict[str, Any]] = []
    seen_names = set()

    # 1. Primary Method: Win32 Print Spooler API (win32print)
    try:
        import win32print  # type: ignore

        flags = win32print.PRINTER_ENUM_LOCAL | win32print.PRINTER_ENUM_CONNECTIONS
        raw_list = win32print.EnumPrinters(flags, None, 2)
        try:
            default_printer_name = str(win32print.GetDefaultPrinter() or "").strip()
        except Exception:
            default_printer_name = ""

        for info in raw_list:
            p_name = str(info.get("pPrinterName") or "").strip()
            if not p_name:
                continue

            port_name = str(info.get("pPortName") or "").strip()
            driver_name = str(info.get("pDriverName") or "").strip()
            server_name = str(info.get("pServerName") or "").strip()
            status_mask = int(info.get("Status") or 0)
            attr_mask = int(info.get("Attributes") or 0)

            # Also inspect Level 2 via OpenPrinter/GetPrinter for up-to-date live status
            try:
                h_prn = win32print.OpenPrinter(p_name)
                try:
                    live_info = win32print.GetPrinter(h_prn, 2)
                    status_mask = int(live_info.get("Status") or status_mask)
                    attr_mask = int(live_info.get("Attributes") or attr_mask)
                    port_name = str(live_info.get("pPortName") or port_name).strip()
                    driver_name = str(live_info.get("pDriverName") or driver_name).strip()
                    server_name = str(live_info.get("pServerName") or server_name).strip()
                finally:
                    win32print.ClosePrinter(h_prn)
            except Exception:
                pass

            if not include_virtual and is_virtual_printer(
                p_name, driver_name, port_name, attr_mask
            ):
                continue

            norm_key = p_name.lower()
            if norm_key in seen_names:
                continue
            seen_names.add(norm_key)

            is_offline = bool(
                (
                    status_mask
                    & (
                        PRINTER_STATUS_OFFLINE
                        | PRINTER_STATUS_NOT_AVAILABLE
                        | PRINTER_STATUS_PAPER_OUT
                        | PRINTER_STATUS_PAPER_JAM
                        | PRINTER_STATUS_ERROR
                    )
                )
                or (attr_mask & PRINTER_ATTRIBUTE_WORK_OFFLINE)
            )

            connection_type = classify_printer_connection_type(
                p_name, driver_name, port_name, server_name, attr_mask
            )

            supports_color = False
            supports_duplex = False
            paper_sizes: List[str] = ["A4", "Letter"]

            try:
                color_cap = win32print.DeviceCapabilities(
                    p_name, port_name, DC_COLORDEVICE
                )
                if color_cap is not None and int(color_cap) >= 0:
                    supports_color = int(color_cap) > 0
                else:
                    lower_combined = f"{p_name} {driver_name}".lower()
                    supports_color = any(
                        kw in lower_combined
                        for kw in ("color", "colour", "pixma", "ecotank", "ink", "deskjet", "officejet")
                    )
            except Exception:
                lower_combined = f"{p_name} {driver_name}".lower()
                supports_color = any(
                    kw in lower_combined
                    for kw in ("color", "colour", "pixma", "ecotank", "ink", "deskjet", "officejet")
                )

            try:
                duplex_cap = win32print.DeviceCapabilities(
                    p_name, port_name, DC_DUPLEX
                )
                supports_duplex = bool(duplex_cap and int(duplex_cap) > 0)
            except Exception:
                supports_duplex = False

            try:
                raw_names = win32print.DeviceCapabilities(
                    p_name, port_name, DC_PAPERNAMES
                )
                if raw_names:
                    detected_sizes: List[str] = []
                    for pn in raw_names:
                        clean_pn = str(pn).strip().lower()
                        if "a4" in clean_pn and "A4" not in detected_sizes:
                            detected_sizes.append("A4")
                        elif "letter" in clean_pn and "Letter" not in detected_sizes:
                            detected_sizes.append("Letter")
                        elif "a3" in clean_pn and "A3" not in detected_sizes:
                            detected_sizes.append("A3")
                        elif "legal" in clean_pn and "Legal" not in detected_sizes:
                            detected_sizes.append("Legal")
                    if detected_sizes:
                        paper_sizes = detected_sizes
            except Exception:
                pass

            discovered.append(
                {
                    "name": p_name,
                    "model": driver_name or p_name,
                    "portName": port_name or "USB001",
                    "driverName": driver_name or p_name,
                    "connectionType": connection_type,
                    "status": "OFFLINE" if is_offline else "ONLINE",
                    "supportsColor": supports_color,
                    "supportsDuplex": supports_duplex,
                    "paperSizes": paper_sizes,
                    "isDefault": p_name.lower() == default_printer_name.lower(),
                }
            )
        return discovered
    except Exception:
        pass

    # 2. Fallback on Windows if pywin32 is not installed: WMI / PowerShell Get-Printer
    try:
        ps_script = (
            "Get-Printer | Select-Object Name, DriverName, PortName, Shared, ComputerName, "
            "PrinterStatus, WorkOffline | ConvertTo-Json -Compress"
        )
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode == 0 and proc.stdout.strip():
            parsed = json.loads(proc.stdout.strip())
            rows = parsed if isinstance(parsed, list) else [parsed]
            for row in rows:
                p_name = str(row.get("Name") or "").strip()
                driver_name = str(row.get("DriverName") or "").strip()
                port_name = str(row.get("PortName") or "").strip()
                server_name = str(row.get("ComputerName") or "").strip()
                if not p_name:
                    continue
                if not include_virtual and is_virtual_printer(
                    p_name, driver_name, port_name, 0
                ):
                    continue
                norm_key = p_name.lower()
                if norm_key in seen_names:
                    continue
                seen_names.add(norm_key)

                # PrinterStatus in Get-Printer: 0/Normal=Online, 7/Offline=Offline, 1/Paused, 2/Error, 4/PaperOut
                ps_status = row.get("PrinterStatus")
                work_offline = bool(row.get("WorkOffline"))
                is_offline = work_offline or ps_status in (1, 2, 4, 5, 7, "Offline", "Error", "PaperOut", "PaperJam")

                attrs = PRINTER_ATTRIBUTE_SHARED if row.get("Shared") else 0
                connection_type = classify_printer_connection_type(
                    p_name, driver_name, port_name, server_name, attrs
                )
                lower_combined = f"{p_name} {driver_name}".lower()
                supports_color = any(
                    kw in lower_combined
                    for kw in ("color", "colour", "pixma", "ecotank", "ink", "deskjet", "officejet")
                )
                supports_duplex = any(
                    kw in lower_combined
                    for kw in ("duplex", "dn", "dw", "sdw", "mfp", "ir29", "laserjet")
                )

                discovered.append(
                    {
                        "name": p_name,
                        "model": driver_name or p_name,
                        "portName": port_name or "USB001",
                        "driverName": driver_name or p_name,
                        "connectionType": connection_type,
                        "status": "OFFLINE" if is_offline else "ONLINE",
                        "supportsColor": supports_color,
                        "supportsDuplex": supports_duplex,
                        "paperSizes": ["A4", "Letter"],
                        "isDefault": len(discovered) == 0,
                    }
                )
    except Exception:
        pass

    return discovered
