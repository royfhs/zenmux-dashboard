import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.api import analytics, health, keys, overview
from app.api import refresh
from app.api import ranking, analysis
from app.collector.scheduler import setup_scheduler, shutdown_scheduler
from app.config import settings

logging.basicConfig(
    level=settings.log_level.upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Path(settings.db_path).parent.mkdir(parents=True, exist_ok=True)
    setup_scheduler()
    try:
        yield
    finally:
        shutdown_scheduler()


app = FastAPI(title="ZenMux Insight", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _global_error_handler(request: Request, exc: Exception):
    logging.getLogger(__name__).error(
        "unhandled_error path=%s error=%s", request.url.path, exc
    )
    return JSONResponse(
        status_code=500,
        content={"error": {"code": "internal_error", "message": "Internal server error"}},
    )


app.include_router(keys.router)
app.include_router(analytics.router)
app.include_router(health.router)
app.include_router(refresh.router)
app.include_router(overview.router)
app.include_router(ranking.router)
app.include_router(analysis.router)

# SPA static serving — only active when frontend is built into app/static/
_static_dir = Path(__file__).parent / "static"
if _static_dir.exists():
    @app.get("/{full_path:path}", include_in_schema=False)
    async def _serve_spa(full_path: str) -> FileResponse:
        candidate = (_static_dir / full_path).resolve()
        static_root = _static_dir.resolve()
        if candidate.is_relative_to(static_root) and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(static_root / "index.html"))
