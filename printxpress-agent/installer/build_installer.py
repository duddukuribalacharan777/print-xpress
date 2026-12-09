#!/usr/bin/env python3
"""
PrintXpress Native 64-bit Windows Launcher Builder & Release Publisher (`build_installer.py`)
Compiles `PrintXpressNative.c` + `PrintXpressResource.rc` into a native 64-bit
Windows GUI executable (`PE32+ executable (GUI) x86-64, for MS Windows`) at:
- `/printxpress-agent/dist/PrintXpressNative.exe`

Important Release Packaging Rule:
- `build_installer.py` NEVER copies `PrintXpressNative.exe` into `PrintXpress-Setup.exe` or
  `/public/downloads/PrintXpress-Setup.exe`.
- Only the final Authenticode-signed Inno Setup installer (`dist/PrintXpress-Setup.exe`) is
  copied to `/public/downloads/PrintXpress-Setup.exe` via `--publish-installer` after
  signature verification and SHA-256 hash matching succeed.
"""

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

INSTALLER_DIR = Path(__file__).resolve().parent
AGENT_ROOT = INSTALLER_DIR.parent
PROJECT_ROOT = AGENT_ROOT.parent
DIST_DIR = AGENT_ROOT / "dist"
PUBLIC_DOWNLOAD_DIR = PROJECT_ROOT / "public" / "downloads"

C_SOURCE_PATH = INSTALLER_DIR / "PrintXpressNative.c"
RC_SOURCE_PATH = INSTALLER_DIR / "PrintXpressResource.rc"
MANIFEST_PATH = INSTALLER_DIR / "app.manifest"
ICO_PATH = INSTALLER_DIR / "app.ico"
RES_OBJ_PATH = INSTALLER_DIR / "PrintXpressResource.o"
TEMPLATE_BIN_PATH = INSTALLER_DIR / "PrintXpressTemplate.bin"
TEMPLATE_META_PATH = INSTALLER_DIR / "PrintXpressTemplate.meta.json"

DEFAULT_SERVER_URL = os.environ.get(
    "PRINTXPRESS_PUBLIC_URL",
    "https://printxpress.ai.studio",
)

PADDED_TEMPLATE_SLOT = (
    "https://printxpress.ai.studio" + (" " * 91)
)  # 120 chars total


def generate_clean_printer_icon(ico_path: Path) -> None:
    """Generates a valid 32x32 32-bit ARGB Windows .ico file with a blue PrintXpress printer glyph."""
    width = 32
    height = 32
    xor_mask = bytearray(width * height * 4)

    for y in range(height):
        # BMP rows are stored bottom-up
        py = height - 1 - y
        for x in range(width):
            idx = (y * width + x) * 4
            # Rounded square check (margin 2px)
            if x < 2 or x >= 30 or py < 2 or py >= 30:
                xor_mask[idx : idx + 4] = b"\x00\x00\x00\x00"
                continue
            # Corner rounding
            if (x in (2, 29) and py in (2, 29)):
                xor_mask[idx : idx + 4] = b"\x00\x00\x00\x00"
                continue

            # Printer paper top (x: 9..22, py: 5..10) or bottom paper (x: 9..22, py: 20..26)
            is_white = False
            if 9 <= x <= 22 and (5 <= py <= 10 or 19 <= py <= 26):
                is_white = True
            # Printer body (x: 5..26, py: 11..20)
            elif 5 <= x <= 26 and 11 <= py <= 20:
                is_white = True
                # Inner slot cutout
                if 8 <= x <= 23 and 18 <= py <= 19:
                    is_white = False

            if is_white:
                # White (BGRA)
                xor_mask[idx : idx + 4] = b"\xff\xff\xff\xff"
            else:
                # PrintXpress Royal Blue #2563EB -> BGRA(0xEB, 0x63, 0x25, 0xFF)
                xor_mask[idx : idx + 4] = b"\xeb\x63\x25\xff"

    and_row_bytes = ((width + 31) // 32) * 4
    and_mask = bytes(and_row_bytes * height)

    bmp_header = struct.pack(
        "<IIIHHIIIIII",
        40,
        width,
        height * 2,
        1,
        32,
        0,
        len(xor_mask) + len(and_mask),
        0,
        0,
        0,
        0,
    )
    image_data = bmp_header + bytes(xor_mask) + and_mask

    ico_header = struct.pack("<HHH", 0, 1, 1)
    ico_dir_entry = struct.pack(
        "<BBBBHHII",
        width,
        height,
        0,
        0,
        1,
        32,
        len(image_data),
        6 + 16,
    )
    ico_path.write_bytes(ico_header + ico_dir_entry + image_data)


def compute_pe_checksum(data: bytes, checksum_offset: int) -> int:
    buf = bytearray(data)
    struct.pack_into("<I", buf, checksum_offset, 0)
    if len(buf) % 2 == 1:
        buf.append(0)

    checksum = 0
    for i in range(0, len(buf), 2):
        word = struct.unpack_from("<H", buf, i)[0]
        checksum += word
        checksum = (checksum & 0xFFFF) + (checksum >> 16)

    checksum = (checksum & 0xFFFF) + (checksum >> 16)
    return (checksum + len(data)) & 0xFFFFFFFF


def update_pe_header_checksum(pe_bytes: bytes) -> bytes:
    buf = bytearray(pe_bytes)
    if len(buf) < 0x100 or buf[0:2] != b"MZ":
        return pe_bytes
    pe_offset = struct.unpack_from("<I", buf, 0x3C)[0]
    if pe_offset + 24 + 68 > len(buf) or buf[pe_offset : pe_offset + 4] != b"PE\x00\x00":
        return pe_bytes
    checksum_offset = pe_offset + 24 + 64
    checksum = compute_pe_checksum(bytes(buf), checksum_offset)
    struct.pack_into("<I", buf, checksum_offset, checksum)
    return bytes(buf)


def _validate_installer_server_url(server_url: str) -> str:
    clean_url = (server_url or "").strip().rstrip("/")
    if not clean_url:
        return "https://printxpress.ai.studio"
    lower = clean_url.lower()
    if lower.startswith("https://"):
        return clean_url
    if (
        lower.startswith("http://127.0.0.1")
        or lower.startswith("http://localhost")
        or lower.startswith("http://[::1]")
    ):
        return clean_url
    raise ValueError(
        f'Refusing to embed insecure HTTP URL "{clean_url}" into installer. Use HTTPS.'
    )


def patch_native_url_slot(pe_bytes: bytes, server_url: str) -> bytes:
    clean_url = _validate_installer_server_url(server_url)

    target_str = clean_url[:120].ljust(len(PADDED_TEMPLATE_SLOT), " ")
    needle = PADDED_TEMPLATE_SLOT.encode("ascii")
    replacement = target_str.encode("ascii")

    idx = pe_bytes.find(needle)
    if idx >= 0 and len(needle) == len(replacement):
        patched = bytearray(pe_bytes)
        patched[idx : idx + len(replacement)] = replacement
        return update_pe_header_checksum(bytes(patched))
    return update_pe_header_checksum(pe_bytes)


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _find_mingw_toolchain() -> Tuple[Optional[str], Optional[str]]:
    gcc_bin = shutil.which("x86_64-w64-mingw32-gcc")
    windres_bin = shutil.which("x86_64-w64-mingw32-windres")
    if gcc_bin and windres_bin:
        return gcc_bin, windres_bin

    # On native Windows MinGW-w64 (MSYS2 / WinLibs), binaries are often named gcc.exe / windres.exe
    if os.name == "nt":
        win_gcc = shutil.which("gcc")
        win_windres = shutil.which("windres")
        if win_gcc and win_windres:
            try:
                out = subprocess.check_output(
                    [win_gcc, "-dumpmachine"], text=True, timeout=5
                ).strip().lower()
                if "x86_64" in out or "amd64" in out or "w64" in out:
                    return win_gcc, win_windres
            except Exception:
                pass
    return None, None


def verify_native_template(
    binary_path: Optional[Path] = None, require_match: bool = False
) -> Dict[str, Any]:
    """
    Verifies that PrintXpressTemplate.bin (or a compiled native launcher PE) is a valid
    64-bit PE32+ executable compiled from the current PrintXpressNative.c with Crypt32 DPAPI support.
    """
    target = binary_path or TEMPLATE_BIN_PATH
    reasons = []
    if not target.exists():
        reasons.append(f"Binary not found: {target}")
        raw = b""
    else:
        raw = target.read_bytes()

    is_pe64 = False
    if len(raw) >= 0x100 and raw[0:2] == b"MZ":
        pe_off = struct.unpack_from("<I", raw, 0x3C)[0]
        if pe_off + 24 <= len(raw) and raw[pe_off : pe_off + 4] == b"PE\x00\x00":
            machine = struct.unpack_from("<H", raw, pe_off + 4)[0]
            is_pe64 = machine == 0x8664
    if not is_pe64:
        reasons.append("Binary is not a valid x86-64 PE32+ Windows executable.")

    has_crypt32_dpapi = (
        b"CryptProtectData" in raw
        and b"CryptUnprotectData" in raw
        and b"DPAPI:" in raw
    )
    if not has_crypt32_dpapi:
        reasons.append(
            "Binary is missing Crypt32 DPAPI symbols (CryptProtectData/CryptUnprotectData/DPAPI:) from updated PrintXpressNative.c."
        )

    src_c_hash = _sha256_file(C_SOURCE_PATH) if C_SOURCE_PATH.exists() else ""
    src_rc_hash = _sha256_file(RC_SOURCE_PATH) if RC_SOURCE_PATH.exists() else ""
    src_manifest_hash = _sha256_file(MANIFEST_PATH) if MANIFEST_PATH.exists() else ""
    tpl_hash = _sha256_file(TEMPLATE_BIN_PATH) if TEMPLATE_BIN_PATH.exists() else ""

    meta_match = False
    if TEMPLATE_META_PATH.exists():
        try:
            meta = json.loads(TEMPLATE_META_PATH.read_text(encoding="utf-8"))
            meta_match = (
                meta.get("cSourceSha256") == src_c_hash
                and meta.get("rcSourceSha256") == src_rc_hash
                and meta.get("manifestSha256") == src_manifest_hash
                and meta.get("templateSha256") == tpl_hash
                and bool(meta.get("crypt32Linked"))
            )
            if not meta_match:
                reasons.append(
                    "Source/binary SHA-256 mismatch in PrintXpressTemplate.meta.json — recompile PrintXpressNative.c."
                )
        except Exception as exc:
            reasons.append(f"Corrupted PrintXpressTemplate.meta.json: {exc}")
    else:
        reasons.append(
            "Missing PrintXpressTemplate.meta.json build provenance — recompile PrintXpressNative.c on Windows/MinGW-w64."
        )

    ok = is_pe64 and has_crypt32_dpapi and meta_match
    if require_match and not ok:
        raise RuntimeError(
            "Native launcher verification failed (refusing to reuse outdated binary): "
            + " | ".join(reasons)
        )

    return {
        "ok": ok,
        "binaryPath": str(target),
        "isPe64": is_pe64,
        "hasCrypt32Dpapi": has_crypt32_dpapi,
        "sourceMetaMatch": meta_match,
        "reasons": reasons,
    }


def has_embedded_authenticode_signature(pe_path: Path) -> Tuple[bool, str]:
    """Verifies that a Windows PE32/PE32+ binary contains a non-empty Authenticode Certificate Table."""
    if not pe_path.exists():
        return False, f"File not found: {pe_path}"
    raw = pe_path.read_bytes()
    if len(raw) < 0x100 or raw[0:2] != b"MZ":
        return False, "Missing MZ DOS header."
    pe_off = struct.unpack_from("<I", raw, 0x3C)[0]
    if pe_off + 24 + 128 > len(raw) or raw[pe_off : pe_off + 4] != b"PE\x00\x00":
        return False, "Missing PE header."
    opt_off = pe_off + 24
    magic = struct.unpack_from("<H", raw, opt_off)[0]
    if magic == 0x10B:
        data_dir_off = opt_off + 96
    elif magic == 0x20B:
        data_dir_off = opt_off + 112
    else:
        return False, f"Unsupported PE optional header magic: 0x{magic:x}"

    sec_entry_off = data_dir_off + 4 * 8
    if sec_entry_off + 8 > len(raw):
        return False, "PE Security DataDirectory out of bounds."
    cert_off, cert_size = struct.unpack_from("<II", raw, sec_entry_off)
    if cert_off == 0 or cert_size <= 8:
        return False, "PE binary is unsigned (empty IMAGE_DIRECTORY_ENTRY_SECURITY)."
    if cert_off + cert_size > len(raw):
        return False, "PE Certificate Table extends past end of file."
    return True, f"Embedded Authenticode table ({cert_size} bytes @ 0x{cert_off:x})"


def verify_authenticode_signature(
    pe_path: Path, run_signtool: Optional[bool] = None
) -> str:
    """
    Requires an embedded PE Authenticode signature, and on Windows runs `signtool verify /pa /v`
    unless explicitly disabled for offline unit tests.
    """
    ok_sig, reason = has_embedded_authenticode_signature(pe_path)
    if not ok_sig:
        raise RuntimeError(f"Authenticode verification failed for {pe_path}: {reason}")

    should_run_signtool = (os.name == "nt") if run_signtool is None else run_signtool
    if should_run_signtool:
        signtool_bin = shutil.which("signtool")
        if not signtool_bin:
            raise RuntimeError(
                f"signtool.exe is required to verify Authenticode signature on {pe_path}."
            )
        proc = subprocess.run(
            [signtool_bin, "verify", "/pa", "/v", str(pe_path)],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            raise RuntimeError(
                f"signtool verify failed for {pe_path}: {(proc.stderr or proc.stdout).strip()}"
            )
    return reason


def publish_signed_installer(
    dist_installer: Optional[Path] = None,
    public_installer: Optional[Path] = None,
    native_launcher: Optional[Path] = None,
    template_bin: Optional[Path] = None,
    run_signtool: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Publishes the final signed Inno Setup installer (`dist/PrintXpress-Setup.exe`) to
    `public/downloads/PrintXpress-Setup.exe` ONLY after verifying:
    1. It exists and is not the raw native launcher (`PrintXpressNative.exe` / `PrintXpressTemplate.bin`),
    2. It carries a verified Authenticode signature, and
    3. The copied public download has an identical SHA-256 hash.
    """
    src_path = dist_installer or (DIST_DIR / "PrintXpress-Setup.exe")
    dst_path = public_installer or (PUBLIC_DOWNLOAD_DIR / "PrintXpress-Setup.exe")
    native_path = native_launcher or (DIST_DIR / "PrintXpressNative.exe")
    tpl_path = template_bin or TEMPLATE_BIN_PATH

    if not src_path.exists():
        raise FileNotFoundError(
            f"Final Inno Setup installer not found: {src_path}. Run ISCC before publishing."
        )

    src_sha256 = _sha256_file(src_path)
    for forbidden in (native_path, tpl_path):
        if forbidden.exists() and _sha256_file(forbidden) == src_sha256:
            raise RuntimeError(
                f"Refusing to publish {src_path}: file hash matches raw native launcher {forbidden}."
            )

    sig_detail = verify_authenticode_signature(src_path, run_signtool=run_signtool)

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_dst = dst_path.with_suffix(".exe.tmp")
    try:
        shutil.copyfile(src_path, tmp_dst)
        copied_sha256 = _sha256_file(tmp_dst)
        if copied_sha256 != src_sha256:
            raise RuntimeError(
                f"SHA-256 mismatch while staging public installer: src={src_sha256} staged={copied_sha256}"
            )
        os.replace(tmp_dst, dst_path)
    finally:
        if tmp_dst.exists():
            try:
                tmp_dst.unlink()
            except Exception:
                pass

    pub_sha256 = _sha256_file(dst_path)
    if pub_sha256 != src_sha256:
        try:
            dst_path.unlink()
        except Exception:
            pass
        raise RuntimeError(
            f"Published SHA-256 verification failed: dist={src_sha256} public={pub_sha256}"
        )

    return {
        "ok": True,
        "distInstaller": str(src_path),
        "publicInstaller": str(dst_path),
        "sha256": pub_sha256,
        "sizeBytes": dst_path.stat().st_size,
        "signature": sig_detail,
    }


def verify_published_installer(
    dist_installer: Optional[Path] = None,
    public_installer: Optional[Path] = None,
    native_launcher: Optional[Path] = None,
    template_bin: Optional[Path] = None,
    run_signtool: Optional[bool] = None,
) -> Dict[str, Any]:
    src_path = dist_installer or (DIST_DIR / "PrintXpress-Setup.exe")
    dst_path = public_installer or (PUBLIC_DOWNLOAD_DIR / "PrintXpress-Setup.exe")
    native_path = native_launcher or (DIST_DIR / "PrintXpressNative.exe")
    tpl_path = template_bin or TEMPLATE_BIN_PATH

    if not src_path.exists():
        raise FileNotFoundError(f"Final installer not found: {src_path}")
    if not dst_path.exists():
        raise FileNotFoundError(f"Public download installer not found: {dst_path}")

    src_sha = _sha256_file(src_path)
    dst_sha = _sha256_file(dst_path)
    if src_sha != dst_sha:
        raise RuntimeError(f"SHA-256 mismatch: dist={src_sha} vs public={dst_sha}")

    for forbidden in (native_path, tpl_path):
        if forbidden.exists() and _sha256_file(forbidden) == dst_sha:
            raise RuntimeError(
                f"Public installer {dst_path} matches raw native launcher {forbidden}."
            )

    sig_detail = verify_authenticode_signature(dst_path, run_signtool=run_signtool)
    return {
        "ok": True,
        "distInstaller": str(src_path),
        "publicInstaller": str(dst_path),
        "sha256": dst_sha,
        "sizeBytes": dst_path.stat().st_size,
        "signature": sig_detail,
    }


def build_installer(
    server_url: str = DEFAULT_SERVER_URL, require_native_compile: bool = False
) -> Path:
    """
    Compiles/updates ONLY the native launcher (`dist/PrintXpressNative.exe`).
    Does NOT overwrite `dist/PrintXpress-Setup.exe` or `public/downloads/PrintXpress-Setup.exe`.
    """
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    if not ICO_PATH.exists():
        generate_clean_printer_icon(ICO_PATH)

    gcc_bin, windres_bin = _find_mingw_toolchain()

    if gcc_bin and windres_bin and C_SOURCE_PATH.exists() and RC_SOURCE_PATH.exists():
        subprocess.run(
            [
                windres_bin,
                "-i",
                str(RC_SOURCE_PATH),
                "-o",
                str(RES_OBJ_PATH),
            ],
            cwd=str(INSTALLER_DIR),
            check=True,
        )
        subprocess.run(
            [
                gcc_bin,
                "-mwindows",
                "-O2",
                "-s",
                "-Wall",
                "-Wextra",
                str(C_SOURCE_PATH),
                str(RES_OBJ_PATH),
                "-o",
                str(TEMPLATE_BIN_PATH),
                "-lwinhttp",
                "-lwinspool",
                "-lcrypt32",
                "-lws2_32",
                "-lcomctl32",
                "-lgdi32",
                "-lshell32",
                "-luser32",
                "-ladvapi32",
            ],
            cwd=str(INSTALLER_DIR),
            check=True,
        )
        if RES_OBJ_PATH.exists():
            RES_OBJ_PATH.unlink()

        # Normalize PE checksum on newly compiled template and write build provenance metadata
        TEMPLATE_BIN_PATH.write_bytes(
            update_pe_header_checksum(TEMPLATE_BIN_PATH.read_bytes())
        )
        meta_payload = {
            "cSourceSha256": _sha256_file(C_SOURCE_PATH),
            "rcSourceSha256": _sha256_file(RC_SOURCE_PATH),
            "manifestSha256": _sha256_file(MANIFEST_PATH) if MANIFEST_PATH.exists() else "",
            "templateSha256": _sha256_file(TEMPLATE_BIN_PATH),
            "crypt32Linked": True,
            "compiler": gcc_bin,
        }
        TEMPLATE_META_PATH.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")
        verify_native_template(TEMPLATE_BIN_PATH, require_match=True)
    else:
        if require_native_compile:
            raise RuntimeError(
                "MinGW-w64 (x86_64-w64-mingw32-gcc / windres) not installed; cannot recompile PrintXpressTemplate.bin and refusing to reuse an unverified binary."
            )
        ver = verify_native_template(TEMPLATE_BIN_PATH, require_match=False)
        if not ver["ok"]:
            print(
                "[WARN] MinGW-w64 not found on this host; existing PrintXpressTemplate.bin does NOT match updated PrintXpressNative.c: "
                + "; ".join(ver["reasons"]),
                file=sys.stderr,
            )

    if not TEMPLATE_BIN_PATH.exists():
        raise FileNotFoundError(
            f"Compiled native Win64 template {TEMPLATE_BIN_PATH} not found."
        )

    raw_pe = TEMPLATE_BIN_PATH.read_bytes()
    final_pe = patch_native_url_slot(raw_pe, server_url)

    native_exe = DIST_DIR / "PrintXpressNative.exe"
    native_exe.write_bytes(final_pe)
    return native_exe


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Build native PrintXpressNative.exe or publish signed PrintXpress-Setup.exe"
    )
    parser.add_argument("--server-url", default=DEFAULT_SERVER_URL)
    parser.add_argument(
        "--require-native-compile",
        action="store_true",
        help="Fail if MinGW-w64 is unavailable or compiled binary does not match PrintXpressNative.c",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Verify that PrintXpressTemplate.bin matches PrintXpressNative.c and includes Crypt32 DPAPI support",
    )
    parser.add_argument(
        "--publish-installer",
        action="store_true",
        help="Verify Authenticode signature on dist/PrintXpress-Setup.exe, copy to public/downloads/PrintXpress-Setup.exe, and compare SHA-256 hashes",
    )
    parser.add_argument(
        "--verify-published",
        action="store_true",
        help="Verify public/downloads/PrintXpress-Setup.exe matches signed dist/PrintXpress-Setup.exe",
    )
    args = parser.parse_args()
    if args.verify_only:
        res = verify_native_template(require_match=False)
        print(json.dumps(res, indent=2))
        sys.exit(0 if res["ok"] else 1)

    if args.publish_installer:
        res = publish_signed_installer()
        print(json.dumps(res, indent=2))
        sys.exit(0)

    if args.verify_published:
        res = verify_published_installer()
        print(json.dumps(res, indent=2))
        sys.exit(0)

    out = build_installer(args.server_url, require_native_compile=args.require_native_compile)
    print(
        f"Built native 64-bit Win32 GUI launcher: {out} ({out.stat().st_size} bytes, server={args.server_url})"
    )
