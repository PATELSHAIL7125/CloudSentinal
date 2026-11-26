"""Background execution adapter for existing CloudSentinel test scripts.

Improvements:
- Concurrency lock: only one test runs at a time, others go into a FIFO queue.
- Cancel support: running process can be terminated via cancel_run().
- WebSocket log streaming: execute_run() appends incremental output so the
  WS endpoint in routes/tests.py can tail it in real time.
- duration_seconds computed on finish and stored in the DB.
"""

from __future__ import annotations

import queue
import subprocess
import sys
import threading
from pathlib import Path
from uuid import uuid4

from backend import models
from backend.config import BACKEND_DIR, PROJECT_ROOT


TEST_COMMANDS: dict[str, tuple[str, str]] = {
    # ── Real AWS chaos tests ──────────────────────────────────────
    "stop-ec2":          ("test_stop_ec2.py",           "--confirm-stop"),
    "terminate-ec2":     ("test_terminate_ec2.py",      "--confirm-terminate"),
    "detach-lb":         ("test_detach_lb.py",          "--confirm-detach"),
    "reboot-ec2":        ("test_reboot_ec2.py",         "--confirm-reboot"),
    "scale-asg":         ("test_scale_asg.py",          "--confirm-scale-down"),
    "cpu-stress":        ("test_cpu_stress.py",         "--confirm-cpu-stress"),
    "sg-block":          ("test_sg_block.py",           "--confirm-sg-block"),
    # ── Simulated / demo tests (no real AWS mutations) ────────────
    "az-failover":       ("test_az_failover.py",        "--confirm-az-failover"),
    "latency-inject":    ("test_latency_inject.py",     "--confirm-latency-inject"),
    "dns-failover":      ("test_dns_failover.py",       "--confirm-dns-failover"),
    "memory-pressure":   ("test_memory_pressure.py",    "--confirm-memory-pressure"),
    "network-partition": ("test_network_partition.py",  "--confirm-network-partition"),
}

# ── State ─────────────────────────────────────────────────────────
_lock        = threading.Lock()          # serialize execution
_run_queue: queue.Queue[tuple[str, str]] = queue.Queue()  # (run_id, test_name)
_active_proc: subprocess.Popen | None   = None  # currently running subprocess
_active_run_id: str | None              = None  # run_id of active process
_state_lock  = threading.Lock()         # guard _active_proc / _active_run_id

# WS streaming: map run_id → list of incremental output lines
_live_logs: dict[str, list[str]] = {}
_live_lock = threading.Lock()


# ── Public API ────────────────────────────────────────────────────

def available_tests() -> list[str]:
    return sorted(TEST_COMMANDS)


def queue_depth() -> int:
    """Return number of runs waiting in queue (not counting the active one)."""
    return _run_queue.qsize()


def active_run_id() -> str | None:
    with _state_lock:
        return _active_run_id


def get_live_logs(run_id: str) -> list[str]:
    with _live_lock:
        return list(_live_logs.get(run_id, []))


def start_run(test_name: str) -> str:
    if test_name not in TEST_COMMANDS:
        raise ValueError(f"Unknown test name: {test_name}")
    run_id = str(uuid4())
    models.create_run(run_id, test_name)
    _run_queue.put((run_id, test_name))
    # Ensure the worker thread is running
    _ensure_worker()
    return run_id


def cancel_run(run_id: str) -> bool:
    """Terminate the running process if it matches run_id. Returns True if killed."""
    global _active_proc, _active_run_id
    with _state_lock:
        if _active_run_id == run_id and _active_proc is not None:
            try:
                _active_proc.terminate()
            except Exception:
                pass
            return True
    return False


# ── Worker ────────────────────────────────────────────────────────

_worker_started = False
_worker_lock    = threading.Lock()


def _ensure_worker() -> None:
    global _worker_started
    with _worker_lock:
        if not _worker_started:
            _worker_started = True
            threading.Thread(target=_worker_loop, daemon=True).start()


def _worker_loop() -> None:
    while True:
        run_id, test_name = _run_queue.get()
        try:
            execute_run(run_id, test_name)
        finally:
            _run_queue.task_done()


def execute_run(run_id: str, test_name: str) -> None:
    global _active_proc, _active_run_id

    script_name, confirmation_flag = TEST_COMMANDS[test_name]
    script_path = BACKEND_DIR / "tests" / script_name
    models.update_run(run_id, status="running", started_at=models.now())

    with _live_lock:
        _live_logs[run_id] = []

    with _state_lock:
        _active_run_id = run_id

    start_ts = models.now()

    try:
        proc = subprocess.Popen(
            [sys.executable, str(script_path), confirmation_flag],
            cwd=PROJECT_ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        with _state_lock:
            _active_proc = proc

        # Stream output line-by-line into _live_logs
        all_lines: list[str] = []
        for line in proc.stdout:  # type: ignore[union-attr]
            stripped = line.rstrip("\n")
            all_lines.append(stripped)
            with _live_lock:
                _live_logs[run_id].append(stripped)

        proc.wait(timeout=1_200)
        exit_code = proc.returncode

        output = "\n".join(all_lines)
        status  = "passed" if exit_code == 0 and "PASS" in output else "failed"
        summary = last_result_line(output) or f"Test process finished with exit code {exit_code}."
        duration = _duration_seconds(start_ts, models.now())

        models.update_run(
            run_id,
            status=status,
            finished_at=models.now(),
            exit_code=exit_code,
            summary=summary,
            output=output,
            duration_seconds=duration,
        )

    except subprocess.TimeoutExpired:
        try:
            proc.kill()
        except Exception:
            pass
        output = "\n".join(all_lines) if "all_lines" in dir() else ""
        duration = _duration_seconds(start_ts, models.now())
        models.update_run(
            run_id,
            status="failed",
            finished_at=models.now(),
            exit_code=None,
            summary="Test exceeded the 20-minute backend safety timeout.",
            output=output,
            duration_seconds=duration,
        )

    except Exception as error:
        duration = _duration_seconds(start_ts, models.now())
        models.update_run(
            run_id,
            status="failed",
            finished_at=models.now(),
            exit_code=None,
            summary=f"Backend runner error: {error}",
            output="",
            duration_seconds=duration,
        )

    finally:
        with _state_lock:
            _active_proc   = None
            _active_run_id = None
        # Prune old log buffers (keep last 20)
        with _live_lock:
            keys = list(_live_logs.keys())
            for old in keys[:-20]:
                del _live_logs[old]


# ── Helpers ───────────────────────────────────────────────────────

def last_result_line(output: str) -> str | None:
    for line in reversed(output.splitlines()):
        if "PASS" in line or "FAIL" in line:
            return line.strip()
    return None


def _duration_seconds(start_iso: str, end_iso: str) -> int:
    from datetime import datetime, timezone
    try:
        fmt = "%Y-%m-%dT%H:%M:%S.%f+00:00"
        s = datetime.fromisoformat(start_iso)
        e = datetime.fromisoformat(end_iso)
        return max(0, int((e - s).total_seconds()))
    except Exception:
        return 0
