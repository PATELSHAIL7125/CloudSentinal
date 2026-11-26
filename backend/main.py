"""FastAPI application entry point for CloudSentinel."""

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend import models
from backend.routes import reports, tests

app = FastAPI(title="CloudSentinel", version="0.3.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)
app.include_router(tests.router)
app.include_router(reports.router)


@app.on_event("startup")
def startup() -> None:
    models.initialize_database()


@app.get("/health")
def health_check() -> dict[str, str]:
    # Check DB is reachable
    try:
        models.list_runs(limit=1)
        db_status = "ok"
    except Exception:
        db_status = "error"
    overall = "ok" if db_status == "ok" else "degraded"
    return {"status": overall, "service": "CloudSentinel API", "db": db_status}


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal Server Error: {str(exc)}"},
    )
