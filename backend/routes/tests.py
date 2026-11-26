"""Endpoints for starting, inspecting, cancelling, and streaming reliability tests."""

import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field

from backend import models
from backend.test_runner import (
    available_tests,
    cancel_run,
    get_live_logs,
    queue_depth,
    start_run,
)


router = APIRouter(tags=["tests"])


class StartTestRequest(BaseModel):
    confirm: Literal[True] = Field(
        description="Must be true because every test intentionally changes AWS infrastructure."
    )


@router.get("/tests")
def get_available_tests() -> dict:
    return {
        "tests": available_tests(),
        "queue_depth": queue_depth(),
    }


@router.post("/run-test/{test_name}", status_code=status.HTTP_202_ACCEPTED)
def run_test(test_name: str, request: StartTestRequest) -> dict[str, str]:
    del request
    if test_name not in available_tests():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown test. Use one of: {', '.join(available_tests())}",
        )
    run_id = start_run(test_name)
    return {
        "run_id": run_id,
        "status": "queued",
        "status_url": f"/test-runs/{run_id}",
        "report_url": f"/reports/{run_id}",
        "stream_url": f"/ws/runs/{run_id}/logs",
    }


@router.delete("/run-test/{run_id}", status_code=status.HTTP_200_OK)
def cancel_test(run_id: str) -> dict[str, str]:
    """Cancel an actively running test by its run ID."""
    run = models.get_run(run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found.")
    if run["status"] not in ("queued", "running"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Run is already {run['status']} — cannot cancel.",
        )
    cancelled = cancel_run(run_id)
    if cancelled:
        models.update_run(run_id, status="failed", summary="Cancelled by user.", finished_at=models.now())
        return {"message": "Run cancelled successfully.", "run_id": run_id}
    # Was queued but not yet running — mark it failed
    models.update_run(run_id, status="failed", summary="Cancelled before execution started.", finished_at=models.now())
    return {"message": "Run was queued; cancelled before it started.", "run_id": run_id}


@router.get("/test-runs")
def get_test_runs() -> list[dict]:
    return models.list_runs()


@router.get("/test-runs/{run_id}")
def get_test_run(run_id: str) -> dict:
    run = models.get_run(run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Test run not found.")
    return run


# ── WebSocket: live log streaming ─────────────────────────────────

@router.websocket("/ws/runs/{run_id}/logs")
async def stream_run_logs(websocket: WebSocket, run_id: str) -> None:
    """
    Stream live log lines for a run. Sends one JSON message per line:
      { "line": "<text>", "done": false }
    When the run finishes:
      { "line": "", "done": true, "status": "passed"|"failed" }
    """
    await websocket.accept()
    sent_index = 0
    try:
        while True:
            run = models.get_run(run_id)
            if not run:
                await websocket.send_json({"line": "Run not found.", "done": True, "status": "failed"})
                break

            lines = get_live_logs(run_id)
            # Send any new lines since last check
            new_lines = lines[sent_index:]
            for line in new_lines:
                await websocket.send_json({"line": line, "done": False})
            sent_index += len(new_lines)

            if run["status"] in ("passed", "failed"):
                # Flush any remaining lines then signal done
                await websocket.send_json({"line": "", "done": True, "status": run["status"]})
                break

            await asyncio.sleep(0.3)
    except WebSocketDisconnect:
        pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass
