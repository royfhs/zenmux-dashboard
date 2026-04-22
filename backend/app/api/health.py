import logging
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import desc, select, text
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ApiKey, FetchLog

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["health"])

VERSION = "0.1.0"


@router.get("/fetch-log")
def get_fetch_log(
    db: Annotated[Session, Depends(get_db)],
    limit: int = Query(50, ge=1, le=500),
):
    rows = db.execute(
        select(FetchLog, ApiKey.label, ApiKey.key_suffix)
        .join(ApiKey, FetchLog.api_key_id == ApiKey.id)
        .order_by(desc(FetchLog.fetched_at))
        .limit(limit)
    ).all()

    data = [
        {
            "id": row.FetchLog.id,
            "api_key_id": row.FetchLog.api_key_id,
            "label": row.label,
            "key_suffix": row.key_suffix,
            "metric": row.FetchLog.metric,
            "bucket_width": row.FetchLog.bucket_width,
            "starting_at": row.FetchLog.starting_at.isoformat() if row.FetchLog.starting_at else None,
            "ending_at": row.FetchLog.ending_at.isoformat() if row.FetchLog.ending_at else None,
            "status": row.FetchLog.status,
            "error_msg": row.FetchLog.error_msg,
            "duration_ms": row.FetchLog.duration_ms,
            "fetched_at": row.FetchLog.fetched_at.isoformat() if row.FetchLog.fetched_at else None,
        }
        for row in rows
    ]
    return {"data": data}


@router.get("/health")
def health_check(db: Annotated[Session, Depends(get_db)]):
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception as exc:
        logger.error("health_check db_error=%s", exc)
        db_ok = False

    collector = _collector_status(db)
    return {
        "status": "ok" if db_ok else "degraded",
        "db": db_ok,
        "version": VERSION,
        "collector": collector,
    }


def _collector_status(db: Session) -> dict:
    try:
        recent = db.execute(
            select(FetchLog).order_by(desc(FetchLog.fetched_at)).limit(10)
        ).scalars().all()

        if not recent:
            return {"last_fetch_at": None, "last_status": None, "recent_errors": 0}

        latest = recent[0]
        error_count = sum(1 for r in recent if r.status not in ("success",))
        return {
            "last_fetch_at": latest.fetched_at.isoformat() if latest.fetched_at else None,
            "last_status": latest.status,
            "recent_errors": error_count,
        }
    except Exception as exc:
        logger.error("health_collector_status_error=%s", exc)
        return {"last_fetch_at": None, "last_status": "unknown", "recent_errors": -1}
