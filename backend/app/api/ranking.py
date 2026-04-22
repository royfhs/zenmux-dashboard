import logging
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ApiKey, Timeseries

_EPOCH = "2000-01-01"

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api", tags=["ranking"])


class RankingItem(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    total_value: float
    trend_vs_prev: float | None


class RankingResponse(BaseModel):
    data: list[RankingItem]


def _sum_by_key(
    db: Session,
    metric: str,
    bucket_width: str,
    from_date: date,
    to_date: date,
) -> dict[int, float]:
    rows = (
        db.query(Timeseries.api_key_id, func.sum(Timeseries.value))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.metric == metric,
            Timeseries.bucket_width == bucket_width,
            Timeseries.date >= from_date.isoformat(),
            Timeseries.date <= to_date.isoformat(),
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id)
        .all()
    )
    return {row[0]: float(row[1]) for row in rows}


@router.get("/ranking", response_model=RankingResponse)
def get_ranking(
    metric: str = Query("cost", pattern="^(cost|tokens)$"),
    bucket_width: str = Query("1d", pattern="^(1d|1w)$"),
    from_date: date = Query(default=None, alias="from"),
    to_date: date = Query(default=None, alias="to"),
    db: Session = Depends(get_db),
):
    today = date.today()
    if to_date is None:
        to_date = today
    if from_date is None:
        from_date = today - timedelta(days=29)

    period_days = (to_date - from_date).days + 1
    prev_to = from_date - timedelta(days=1)
    prev_from = prev_to - timedelta(days=period_days - 1)

    current_sums = _sum_by_key(db, metric, bucket_width, from_date, to_date)
    prev_sums = _sum_by_key(db, metric, bucket_width, prev_from, prev_to)

    keys = db.query(ApiKey).filter(ApiKey.active.is_(True)).all()

    items: list[RankingItem] = []
    for key in keys:
        total = current_sums.get(key.id, 0.0)
        prev = prev_sums.get(key.id)
        trend: float | None = None
        if prev is not None and prev > 0:
            trend = round((total - prev) / prev, 4)

        items.append(
            RankingItem(
                api_key_id=key.id,
                label=key.label,
                key_suffix=key.key_suffix,
                total_value=round(total, 6),
                trend_vs_prev=trend,
            )
        )

    items.sort(key=lambda x: x.total_value, reverse=True)

    logger.info(
        "ranking metric=%s bucket=%s from=%s to=%s keys=%d",
        metric, bucket_width, from_date, to_date, len(items),
    )
    return RankingResponse(data=items)
