"""
PrintXpress Windows Desktop Agent — Local SQLite Print Job Ledger
Prevents duplicate printing across restarts, network drops, or crashes.
Tracks READY -> DOWNLOADING -> PRINT_SUBMITTED -> PRINTING -> COMPLETED / UNCERTAIN / FAILED.
"""

import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional
from security_store import get_agent_data_dir


class LocalJobLedger:
    def __init__(self, db_path: Optional[Path] = None):
        self.db_path = db_path or (get_agent_data_dir() / "agent_ledger.sqlite3")
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS processed_jobs (
                    job_id TEXT PRIMARY KEY,
                    queue_token TEXT,
                    file_name TEXT,
                    sha256 TEXT,
                    printer_name TEXT,
                    color_mode TEXT,
                    paper_size TEXT,
                    copies INTEGER DEFAULT 1,
                    spooler_job_id INTEGER,
                    state TEXT NOT NULL,
                    error_message TEXT,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            conn.commit()

    def is_job_already_printed_or_submitted(self, job_id: str) -> bool:
        """
        Never automatically reprint a job that has already been submitted to the Windows spooler
        or is still reserved locally (DOWNLOADING).
        """
        with self._connect() as conn:
            row = conn.execute(
                "SELECT state FROM processed_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            if not row:
                return False
            return row["state"] in (
                "PRINT_SUBMITTED",
                "PRINTING",
                "COMPLETED",
                "UNCERTAIN",
                "DOWNLOADING",
            )

    def reserve_job(
        self,
        job_id: str,
        queue_token: str = "",
        file_name: str = "",
        printer_name: str = "",
        color_mode: str = "bw",
        paper_size: str = "a4",
        copies: int = 1,
    ) -> bool:
        """Atomically reserve a job after the backend has granted its claim."""
        now = time.time()
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing = conn.execute(
                "SELECT state FROM processed_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            if existing:
                if existing["state"] not in ("READY", "FAILED", "NEEDS_ATTENTION"):
                    conn.rollback()
                    return False
                conn.execute(
                    """
                    UPDATE processed_jobs
                    SET queue_token = COALESCE(NULLIF(?, ''), queue_token),
                        file_name = COALESCE(NULLIF(?, ''), file_name),
                        printer_name = COALESCE(NULLIF(?, ''), printer_name),
                        color_mode = ?,
                        paper_size = ?,
                        copies = ?,
                        state = 'DOWNLOADING',
                        error_message = NULL,
                        updated_at = ?
                    WHERE job_id = ?
                    """,
                    (
                        queue_token,
                        file_name,
                        printer_name,
                        color_mode,
                        paper_size,
                        copies,
                        now,
                        job_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO processed_jobs (
                        job_id, queue_token, file_name, printer_name, color_mode,
                        paper_size, copies, state, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'DOWNLOADING', ?, ?)
                    """,
                    (
                        job_id,
                        queue_token,
                        file_name,
                        printer_name,
                        color_mode,
                        paper_size,
                        copies,
                        now,
                        now,
                    ),
                )
            conn.commit()
            return True

    def reconcile_backend_ready(self, job_id: str, agent_state: str) -> bool:
        """
        Clear a stale DOWNLOADING reservation only when backend polling confirms READY.
        This supports an explicit backend release without retrying an unreconciled claim.
        """
        if agent_state.strip().upper() != "READY":
            return False
        with self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            cursor = conn.execute(
                """
                UPDATE processed_jobs
                SET state = 'READY', error_message = NULL, updated_at = ?
                WHERE job_id = ? AND state = 'DOWNLOADING'
                """,
                (time.time(), job_id),
            )
            conn.commit()
            return cursor.rowcount == 1

    def get_job_state(self, job_id: str) -> Optional[str]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT state FROM processed_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            return row["state"] if row else None

    def record_job_state(
        self,
        job_id: str,
        state: str,
        queue_token: str = "",
        file_name: str = "",
        sha256: str = "",
        printer_name: str = "",
        color_mode: str = "bw",
        paper_size: str = "a4",
        copies: int = 1,
        spooler_job_id: Optional[int] = None,
        error_message: Optional[str] = None,
    ) -> None:
        now = time.time()
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT job_id FROM processed_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE processed_jobs
                    SET state = ?,
                        printer_name = COALESCE(NULLIF(?, ''), printer_name),
                        sha256 = COALESCE(NULLIF(?, ''), sha256),
                        spooler_job_id = COALESCE(?, spooler_job_id),
                        error_message = ?,
                        updated_at = ?
                    WHERE job_id = ?
                    """,
                    (
                        state,
                        printer_name,
                        sha256,
                        spooler_job_id,
                        error_message,
                        now,
                        job_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO processed_jobs (
                        job_id, queue_token, file_name, sha256, printer_name,
                        color_mode, paper_size, copies, spooler_job_id,
                        state, error_message, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        job_id,
                        queue_token,
                        file_name,
                        sha256,
                        printer_name,
                        color_mode,
                        paper_size,
                        copies,
                        spooler_job_id,
                        state,
                        error_message,
                        now,
                        now,
                    ),
                )
            conn.commit()

    def recover_interrupted_jobs(self) -> List[Dict[str, Any]]:
        """
        On agent restart after crash or power loss:
        - Jobs in DOWNLOADING remain reserved until backend polling confirms READY.
        - Jobs in PRINT_SUBMITTED or PRINTING are marked UNCERTAIN to prevent duplicate physical prints.
        """
        now = time.time()
        recovered: List[Dict[str, Any]] = []
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM processed_jobs WHERE state IN ('PRINT_SUBMITTED', 'PRINTING')"
            ).fetchall()
            for r in rows:
                conn.execute(
                    """
                    UPDATE processed_jobs
                    SET state = 'UNCERTAIN',
                        error_message = 'Agent restarted while job was in Windows spooler; marked UNCERTAIN to prevent duplicate printing.',
                        updated_at = ?
                    WHERE job_id = ?
                    """,
                    (now, r["job_id"]),
                )
                recovered.append(dict(r))
            conn.commit()
        return recovered

    def list_jobs_by_states(self, states: List[str], limit: int = 50) -> List[Dict[str, Any]]:
        if not states:
            return []
        placeholders = ",".join("?" for _ in states)
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM processed_jobs WHERE state IN ({placeholders}) ORDER BY updated_at DESC LIMIT ?",
                (*states, limit),
            ).fetchall()
            return [dict(r) for r in rows]
