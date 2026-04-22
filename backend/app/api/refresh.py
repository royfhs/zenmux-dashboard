import logging
from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel

from app.collector.scheduler import trigger_refresh

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["collector"])


class RefreshRequest(BaseModel):
    key_id: int | None = None
    starting_at: date | None = None
    ending_at: date | None = None


@router.post("/refresh")
def manual_refresh(body: RefreshRequest = RefreshRequest()):
    """Trigger a manual data refresh. Runs in background; returns immediately."""
    trigger_refresh(
        api_key_id=body.key_id,
        starting_at=body.starting_at,
        ending_at=body.ending_at,
    )
    logger.info(
        "manual_refresh_queued key_id=%s starting_at=%s ending_at=%s",
        body.key_id, body.starting_at, body.ending_at,
    )
    return {"data": {"queued": True}}
