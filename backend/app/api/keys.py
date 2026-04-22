import logging
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ApiKey, Timeseries

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/keys", tags=["keys"])


class KeyResponse(BaseModel):
    id: int
    label: str
    key_suffix: str
    budget_monthly: float | None
    budget_weekly: float | None
    created_at: datetime
    active: bool
    earliest_date: date | None

    model_config = {"from_attributes": True}


class KeyCreate(BaseModel):
    label: str
    api_key: str
    budget_monthly: float | None = None
    budget_weekly: float | None = None
    earliest_date: date | None = None


class KeyUpdate(BaseModel):
    label: str | None = None
    budget_monthly: float | None = None
    budget_weekly: float | None = None
    active: bool | None = None
    earliest_date: date | None = None


class PruneResponse(BaseModel):
    deleted: int


@router.get("", response_model=list[KeyResponse])
def list_keys(db: Annotated[Session, Depends(get_db)]):
    return db.execute(select(ApiKey).order_by(ApiKey.created_at)).scalars().all()


@router.post("", response_model=KeyResponse, status_code=201)
def create_key(payload: KeyCreate, db: Annotated[Session, Depends(get_db)]):
    suffix = payload.api_key[-6:] if len(payload.api_key) >= 6 else payload.api_key
    key = ApiKey(
        label=payload.label,
        api_key=payload.api_key,
        key_suffix=suffix,
        budget_monthly=payload.budget_monthly,
        budget_weekly=payload.budget_weekly,
        earliest_date=payload.earliest_date,
        created_at=datetime.now(UTC).replace(tzinfo=None),
    )
    db.add(key)
    db.commit()
    db.refresh(key)
    logger.info("key_created id=%d label=%s earliest_date=%s", key.id, key.label, key.earliest_date)
    return key


@router.patch("/{key_id}", response_model=KeyResponse)
def update_key(
    key_id: int, payload: KeyUpdate, db: Annotated[Session, Depends(get_db)]
):
    key = db.get(ApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="Key not found")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(key, field, value)
    db.commit()
    db.refresh(key)
    logger.info("key_updated id=%d earliest_date=%s", key_id, key.earliest_date)
    return key


@router.delete("/{key_id}", status_code=204)
def delete_key(key_id: int, db: Annotated[Session, Depends(get_db)]):
    key = db.get(ApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="Key not found")
    db.delete(key)
    db.commit()
    logger.info("key_deleted id=%d", key_id)


@router.post("/{key_id}/prune", response_model=PruneResponse)
def prune_key(key_id: int, db: Annotated[Session, Depends(get_db)]):
    """Delete timeseries rows before earliest_date for this key."""
    key = db.get(ApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="Key not found")
    if key.earliest_date is None:
        raise HTTPException(status_code=400, detail="earliest_date not set for this key")

    result = db.execute(
        delete(Timeseries).where(
            Timeseries.api_key_id == key_id,
            Timeseries.date < key.earliest_date.isoformat(),
        )
    )
    db.commit()
    deleted = result.rowcount
    logger.info("key_pruned id=%d earliest_date=%s deleted=%d", key_id, key.earliest_date, deleted)
    return PruneResponse(deleted=deleted)
