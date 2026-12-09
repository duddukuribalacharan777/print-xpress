"""
HTTP client wrapper for PrintXpress Windows Desktop Agent.
Uses `requests` when installed, with a standard-library `urllib.request` fallback
so the agent and verification suite run seamlessly even before pip dependencies are installed.
"""

import json as _json
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

try:
    import requests as http_requests  # type: ignore
except ImportError:

    class _FallbackResponse:
        def __init__(self, status_code: int, content: bytes, headers: Dict[str, str]):
            self.status_code = status_code
            self.content = content
            self.headers = headers

        @property
        def ok(self) -> bool:
            return 200 <= self.status_code < 300

        @property
        def text(self) -> str:
            return self.content.decode("utf-8", errors="replace")

        def json(self) -> Any:
            return _json.loads(self.text)

        def raise_for_status(self) -> None:
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}: {self.text}")

    class _FallbackRequests:
        @staticmethod
        def request(
            method: str,
            url: str,
            headers: Optional[Dict[str, str]] = None,
            json: Optional[Any] = None,
            timeout: float = 15.0,
        ) -> _FallbackResponse:
            req_headers = dict(headers or {})
            body: Optional[bytes] = None
            if json is not None:
                body = _json.dumps(json).encode("utf-8")
                req_headers.setdefault("Content-Type", "application/json")
            req = urllib.request.Request(url, data=body, headers=req_headers, method=method.upper())
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    resp_headers = {k: v for k, v in resp.headers.items()}
                    return _FallbackResponse(resp.status, resp.read(), resp_headers)
            except urllib.error.HTTPError as err:
                resp_headers = {k: v for k, v in (err.headers.items() if err.headers else [])}
                return _FallbackResponse(err.code, err.read(), resp_headers)

        @classmethod
        def get(
            cls,
            url: str,
            headers: Optional[Dict[str, str]] = None,
            timeout: float = 15.0,
        ) -> _FallbackResponse:
            return cls.request("GET", url, headers=headers, timeout=timeout)

        @classmethod
        def post(
            cls,
            url: str,
            headers: Optional[Dict[str, str]] = None,
            json: Optional[Any] = None,
            timeout: float = 15.0,
        ) -> _FallbackResponse:
            return cls.request("POST", url, headers=headers, json=json, timeout=timeout)

        @classmethod
        def delete(
            cls,
            url: str,
            headers: Optional[Dict[str, str]] = None,
            timeout: float = 15.0,
        ) -> _FallbackResponse:
            return cls.request("DELETE", url, headers=headers, timeout=timeout)

    http_requests = _FallbackRequests()
