"""
PrintXpress Windows Desktop Agent — Encrypted Credential Store (Windows DPAPI)
Uses Windows Data Protection API (CryptProtectData / CryptUnprotectData) on Windows
with machine-bound PBKDF2-HMAC-SHA256 fallback on non-Windows test environments.
"""

import base64
import ctypes
import ctypes.wintypes
import hashlib
import json
import os
import platform
from pathlib import Path
from typing import Any, Dict, Optional


def get_agent_data_dir() -> Path:
    custom = os.environ.get("PRINTXPRESS_AGENT_DATA_DIR")
    if custom:
        p = Path(custom)
        p.mkdir(parents=True, exist_ok=True)
        return p
    if os.name == "nt":
        appdata = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~\\AppData\\Local")
        base = Path(appdata) / "PrintXpressAgent"
    else:
        base = Path.home() / ".printxpress-agent"
    base.mkdir(parents=True, exist_ok=True)
    return base


class _DATA_BLOB(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


_CRYPTPROTECT_UI_FORBIDDEN = 0x1


def _get_win32_dpapi_apis():
    if not hasattr(ctypes, "windll"):
        raise RuntimeError("Windows ctypes.windll APIs are unavailable.")
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32

    crypt32.CryptProtectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB),
        ctypes.wintypes.LPCWSTR,
        ctypes.POINTER(_DATA_BLOB),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.wintypes.DWORD,
        ctypes.POINTER(_DATA_BLOB),
    ]
    crypt32.CryptProtectData.restype = ctypes.wintypes.BOOL

    crypt32.CryptUnprotectData.argtypes = [
        ctypes.POINTER(_DATA_BLOB),
        ctypes.POINTER(ctypes.wintypes.LPWSTR),
        ctypes.POINTER(_DATA_BLOB),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.wintypes.DWORD,
        ctypes.POINTER(_DATA_BLOB),
    ]
    crypt32.CryptUnprotectData.restype = ctypes.wintypes.BOOL

    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    kernel32.LocalFree.restype = ctypes.c_void_p

    if hasattr(kernel32, "GetLastError"):
        kernel32.GetLastError.argtypes = []
        kernel32.GetLastError.restype = ctypes.wintypes.DWORD

    return crypt32, kernel32


def _read_win_last_error(kernel32: Any) -> int:
    try:
        if hasattr(kernel32, "GetLastError"):
            return int(kernel32.GetLastError())
    except Exception:
        pass
    return 0


def _dpapi_encrypt(raw_bytes: bytes) -> bytes:
    if os.name == "nt":
        crypt32, kernel32 = _get_win32_dpapi_apis()
        buf = ctypes.create_string_buffer(raw_bytes, len(raw_bytes))
        blob_in = _DATA_BLOB(len(raw_bytes), buf)
        blob_out = _DATA_BLOB()
        try:
            ok = crypt32.CryptProtectData(
                ctypes.byref(blob_in),
                "PrintXpressAgentCredentials",
                None,
                None,
                None,
                _CRYPTPROTECT_UI_FORBIDDEN,
                ctypes.byref(blob_out),
            )
            if not ok:
                err_code = _read_win_last_error(kernel32)
                raise RuntimeError(
                    f"Windows DPAPI CryptProtectData failed (WinError={err_code}). Refusing insecure fallback."
                )
            if not blob_out.pbData or int(blob_out.cbData) <= 0:
                raise RuntimeError(
                    "Windows DPAPI CryptProtectData returned an empty output buffer."
                )
            encrypted = ctypes.string_at(blob_out.pbData, int(blob_out.cbData))
            return b"DPAPI:" + base64.b64encode(encrypted)
        except RuntimeError:
            raise
        except Exception as exc:
            raise RuntimeError(
                f"Windows DPAPI encryption failed: {exc}. Refusing insecure fallback."
            ) from exc
        finally:
            if getattr(blob_out, "pbData", None):
                try:
                    kernel32.LocalFree(ctypes.cast(blob_out.pbData, ctypes.c_void_p))
                except Exception:
                    pass

    # Machine-bound XOR + HMAC envelope strictly for non-Windows local/CI testing
    machine_secret = hashlib.pbkdf2_hmac(
        "sha256",
        f"{platform.node()}|PrintXpressAgentDPAPI2026".encode("utf-8"),
        b"pxa_salt_v3",
        10000,
    )
    xored = bytes(b ^ machine_secret[i % len(machine_secret)] for i, b in enumerate(raw_bytes))
    mac = hashlib.sha256(machine_secret + xored).digest()[:16]
    return b"ENV1:" + base64.b64encode(mac + xored)


def _dpapi_decrypt(cipher_bytes: bytes) -> bytes:
    if os.name == "nt":
        if not cipher_bytes.startswith(b"DPAPI:"):
            raise ValueError(
                "Windows credential store requires DPAPI-encrypted payload (ENV1 is disabled on Windows)."
            )
        raw_enc = base64.b64decode(cipher_bytes[6:])
        crypt32, kernel32 = _get_win32_dpapi_apis()
        buf = ctypes.create_string_buffer(raw_enc, len(raw_enc))
        blob_in = _DATA_BLOB(len(raw_enc), buf)
        blob_out = _DATA_BLOB()
        try:
            ok = crypt32.CryptUnprotectData(
                ctypes.byref(blob_in),
                None,
                None,
                None,
                None,
                _CRYPTPROTECT_UI_FORBIDDEN,
                ctypes.byref(blob_out),
            )
            if not ok:
                err_code = _read_win_last_error(kernel32)
                raise RuntimeError(
                    f"Windows DPAPI CryptUnprotectData failed (WinError={err_code})."
                )
            if not blob_out.pbData or int(blob_out.cbData) < 0:
                raise RuntimeError(
                    "Windows DPAPI CryptUnprotectData returned an invalid output buffer."
                )
            return ctypes.string_at(blob_out.pbData, int(blob_out.cbData))
        finally:
            if getattr(blob_out, "pbData", None):
                try:
                    kernel32.LocalFree(ctypes.cast(blob_out.pbData, ctypes.c_void_p))
                except Exception:
                    pass

    if cipher_bytes.startswith(b"ENV1:"):
        payload = base64.b64decode(cipher_bytes[5:])
        mac, xored = payload[:16], payload[16:]
        machine_secret = hashlib.pbkdf2_hmac(
            "sha256",
            f"{platform.node()}|PrintXpressAgentDPAPI2026".encode("utf-8"),
            b"pxa_salt_v3",
            10000,
        )
        expected_mac = hashlib.sha256(machine_secret + xored).digest()[:16]
        if mac != expected_mac:
            raise ValueError("Credential integrity check failed.")
        return bytes(b ^ machine_secret[i % len(machine_secret)] for i, b in enumerate(xored))

    raise ValueError("Unsupported credential store format.")


def mask_secret_key(token: Optional[str]) -> str:
    if not token:
        return "pxa_61..."
    clean = token.strip()
    if len(clean) <= 7:
        return f"{clean}..."
    return f"{clean[:6]}..."


class SecureCredentialStore:
    def __init__(self, store_path: Optional[Path] = None):
        self.store_path = store_path or (get_agent_data_dir() / "credentials.dpapi")

    def save_credentials(self, data: Dict[str, Any]) -> None:
        if not isinstance(data, dict):
            raise ValueError("Credentials payload must be a dictionary.")
        raw_json = json.dumps(data, indent=2).encode("utf-8")
        encrypted = _dpapi_encrypt(raw_json)
        self.store_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.store_path.with_suffix(".dpapi.tmp")
        try:
            tmp_path.write_bytes(encrypted)
            if os.name != "nt":
                try:
                    os.chmod(tmp_path, 0o600)
                except Exception:
                    pass
            os.replace(tmp_path, self.store_path)
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except Exception:
                    pass

    def load_credentials(self) -> Optional[Dict[str, Any]]:
        if not self.store_path.exists():
            return None
        try:
            cipher = self.store_path.read_bytes()
            if not cipher or len(cipher) < 8:
                return None
            plain = _dpapi_decrypt(cipher)
            parsed = json.loads(plain.decode("utf-8"))
            if not isinstance(parsed, dict):
                return None
            return parsed
        except Exception:
            return None

    def clear_auth_tokens(self) -> None:
        """
        Clears authentication tokens (accessToken, refreshToken) on revocation while
        safely preserving non-sensitive local printer preferences and serverUrl.
        """
        existing = self.load_credentials()
        if not existing:
            self.clear_credentials()
            return
        cleaned = {
            k: v
            for k, v in existing.items()
            if k not in ("accessToken", "refreshToken", "deviceId", "maskedKey")
        }
        self.save_credentials(cleaned)

    def clear_credentials(self) -> None:
        if self.store_path.exists():
            self.store_path.unlink()
        tmp_path = self.store_path.with_suffix(".dpapi.tmp")
        if tmp_path.exists():
            tmp_path.unlink()
