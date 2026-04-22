import logging
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ApiKey, Timeseries

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/overview", tags=["overview"])

BucketType = Literal["1d", "1w"]

_EPOCH = "2000-01-01"


class TopKeyItem(BaseModel):
    id: int
    label: str
    key_suffix: str
    total_cost: float


class TrendPoint(BaseModel):
    date: str
    value: float


class OverviewResponse(BaseModel):
    total_cost: float
    total_tokens: float
    active_keys: int
    last_fetched_at: datetime | None
    top_keys: list[TopKeyItem]
    trend: list[TrendPoint]
    earliest_date: str | None


class ModelValue(BaseModel):
    model: str
    value: float


class ModelStackPoint(BaseModel):
    date: str
    models: list[ModelValue]


class ModelsResponse(BaseModel):
    series: list[ModelStackPoint]


class KeyShareItem(BaseModel):
    id: int
    label: str
    key_suffix: str
    total_cost: float
    share_pct: float


class KeyShareResponse(BaseModel):
    data: list[KeyShareItem]


def _default_from() -> str:
    return (datetime.now(UTC).replace(tzinfo=None) - timedelta(days=30)).strftime("%Y-%m-%d")


def _build_conditions(
    bucket_width: str,
    from_date: str | None,
    to_date: str | None,
    metric: str = "cost",
) -> tuple[list, str]:
    """Build WHERE conditions for timeseries queries.

    The per-key earliest_date filter is included, so callers MUST join ApiKey
    via ``.join(ApiKey, ApiKey.id == Timeseries.api_key_id)``.
    """
    effective_from = from_date or _default_from()
    conditions = [
        Timeseries.metric == metric,
        Timeseries.bucket_width == bucket_width,
        Timeseries.date >= effective_from,
        Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
    ]
    if to_date:
        conditions.append(Timeseries.date <= to_date)
    return conditions, effective_from


@router.get("", response_model=OverviewResponse)
def get_overview(
    db: Annotated[Session, Depends(get_db)],
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    bucket_width: BucketType = Query(default="1d"),
):
    cost_conds, effective_from = _build_conditions(bucket_width, from_date, to_date)
    token_conds, _ = _build_conditions(bucket_width, from_date, to_date, metric="tokens")

    total_cost = db.execute(
        select(func.coalesce(func.sum(Timeseries.value), 0.0))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*cost_conds)
    ).scalar_one()

    total_tokens = db.execute(
        select(func.coalesce(func.sum(Timeseries.value), 0.0))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*token_conds)
    ).scalar_one()

    active_keys = db.execute(
        select(func.count()).select_from(ApiKey).where(ApiKey.active == True)  # noqa: E712
    ).scalar_one()

    last_fetched_at = db.execute(
        select(func.max(Timeseries.fetched_at))
    ).scalar_one()

    # Earliest visible date across all keys (respects per-key earliest_date)
    earliest_date = db.execute(
        select(func.min(Timeseries.date))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(
            Timeseries.bucket_width == "1d",
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
    ).scalar_one()

    # Top 5 keys by total cost within date range + per-key earliest_date
    cost_subq = (
        select(
            Timeseries.api_key_id,
            func.sum(Timeseries.value).label("total_cost"),
        )
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*cost_conds)
        .group_by(Timeseries.api_key_id)
        .subquery()
    )
    top_rows = db.execute(
        select(
            ApiKey.id,
            ApiKey.label,
            ApiKey.key_suffix,
            func.coalesce(cost_subq.c.total_cost, 0.0).label("total_cost"),
        )
        .outerjoin(cost_subq, cost_subq.c.api_key_id == ApiKey.id)
        .order_by(func.coalesce(cost_subq.c.total_cost, 0.0).desc())
        .limit(5)
    ).all()

    top_keys = [
        TopKeyItem(id=r.id, label=r.label, key_suffix=r.key_suffix, total_cost=r.total_cost)
        for r in top_rows
    ]

    trend_rows = db.execute(
        select(Timeseries.date, func.sum(Timeseries.value).label("value"))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*cost_conds)
        .group_by(Timeseries.date)
        .order_by(Timeseries.date)
    ).all()

    trend = [TrendPoint(date=r.date, value=r.value) for r in trend_rows]

    logger.info(
        "overview requested: cost=%.4f tokens=%.0f active_keys=%d trend_points=%d bucket=%s from=%s",
        total_cost,
        total_tokens,
        active_keys,
        len(trend),
        bucket_width,
        effective_from,
    )
    return OverviewResponse(
        total_cost=total_cost,
        total_tokens=total_tokens,
        active_keys=active_keys,
        last_fetched_at=last_fetched_at,
        top_keys=top_keys,
        trend=trend,
        earliest_date=earliest_date,
    )


@router.get("/models", response_model=ModelsResponse)
def get_overview_models(
    db: Annotated[Session, Depends(get_db)],
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    bucket_width: BucketType = Query(default="1d"),
    top_n: int = Query(default=10, ge=1, le=50),
):
    conditions, effective_from = _build_conditions(bucket_width, from_date, to_date)

    rows = db.execute(
        select(Timeseries.date, Timeseries.model, Timeseries.value)
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*conditions)
        .order_by(Timeseries.date, Timeseries.model)
    ).all()

    model_totals: dict[str, float] = {}
    for r in rows:
        model_totals[r.model] = model_totals.get(r.model, 0.0) + r.value

    top_models = set(
        sorted(model_totals, key=lambda m: model_totals[m], reverse=True)[:top_n]
    )

    date_data: dict[str, dict[str, float]] = {}
    for r in rows:
        model_key = r.model if r.model in top_models else "__others__"
        if r.date not in date_data:
            date_data[r.date] = {}
        date_data[r.date][model_key] = date_data[r.date].get(model_key, 0.0) + r.value

    sorted_top = sorted(top_models, key=lambda m: model_totals[m], reverse=True)

    series: list[ModelStackPoint] = []
    for date in sorted(date_data):
        bucket = date_data[date]
        models_list = [
            ModelValue(model=m, value=bucket[m]) for m in sorted_top if m in bucket
        ]
        if "__others__" in bucket:
            models_list.append(ModelValue(model="__others__", value=bucket["__others__"]))
        series.append(ModelStackPoint(date=date, models=models_list))

    logger.info(
        "overview/models requested: bucket=%s from=%s top_n=%d dates=%d",
        bucket_width,
        effective_from,
        top_n,
        len(series),
    )
    return ModelsResponse(series=series)


@router.get("/key_share", response_model=KeyShareResponse)
def get_overview_key_share(
    db: Annotated[Session, Depends(get_db)],
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    bucket_width: BucketType = Query(default="1d"),
):
    conditions, effective_from = _build_conditions(bucket_width, from_date, to_date)

    rows = db.execute(
        select(
            Timeseries.api_key_id,
            func.sum(Timeseries.value).label("total_cost"),
        )
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .where(*conditions)
        .group_by(Timeseries.api_key_id)
        .having(func.sum(Timeseries.value) > 0)
    ).all()

    if not rows:
        return KeyShareResponse(data=[])

    key_ids = [r.api_key_id for r in rows]
    keys_map = {
        k.id: k
        for k in db.execute(select(ApiKey).where(ApiKey.id.in_(key_ids))).scalars()
    }

    grand_total = sum(r.total_cost for r in rows)
    data = [
        KeyShareItem(
            id=r.api_key_id,
            label=keys_map[r.api_key_id].label if r.api_key_id in keys_map else f"Key {r.api_key_id}",
            key_suffix=keys_map[r.api_key_id].key_suffix if r.api_key_id in keys_map else "",
            total_cost=r.total_cost,
            share_pct=(r.total_cost / grand_total * 100) if grand_total > 0 else 0.0,
        )
        for r in sorted(rows, key=lambda x: x.total_cost, reverse=True)
    ]

    logger.info(
        "overview/key_share requested: bucket=%s from=%s keys=%d",
        bucket_width,
        effective_from,
        len(data),
    )
    return KeyShareResponse(data=data)
