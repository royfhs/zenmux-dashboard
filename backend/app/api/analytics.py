import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.models import ApiKey, Timeseries

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/keys", tags=["analytics"])

MetricType = Literal["tokens", "cost"]
BucketType = Literal["1d", "1w"]


class TrendPoint(BaseModel):
    date: str
    value: float


class TrendResponse(BaseModel):
    series: list[TrendPoint]


class ModelValue(BaseModel):
    model: str
    value: float


class ModelStackPoint(BaseModel):
    date: str
    models: list[ModelValue]


class ModelsResponse(BaseModel):
    series: list[ModelStackPoint]


def _get_key_or_404(key_id: int, db: Session) -> ApiKey:
    key = db.get(ApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="Key not found")
    return key


@router.get("/{key_id}/trend", response_model=TrendResponse)
def get_key_trend(
    key_id: int,
    db: Annotated[Session, Depends(get_db)],
    metric: MetricType = Query(default="cost"),
    bucket_width: BucketType = Query(default="1d"),
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
):
    key = _get_key_or_404(key_id, db)

    conditions = [
        Timeseries.api_key_id == key_id,
        Timeseries.metric == metric,
        Timeseries.bucket_width == bucket_width,
    ]
    if key.earliest_date:
        conditions.append(Timeseries.date >= key.earliest_date.isoformat())
    if from_date:
        conditions.append(Timeseries.date >= from_date)
    if to_date:
        conditions.append(Timeseries.date <= to_date)

    rows = db.execute(
        select(Timeseries.date, func.sum(Timeseries.value).label("value"))
        .where(*conditions)
        .group_by(Timeseries.date)
        .order_by(Timeseries.date)
    ).all()

    series = [TrendPoint(date=r.date, value=r.value) for r in rows]
    logger.info(
        "trend requested key_id=%d metric=%s bucket=%s points=%d",
        key_id,
        metric,
        bucket_width,
        len(series),
    )
    return TrendResponse(series=series)


@router.get("/{key_id}/models", response_model=ModelsResponse)
def get_key_models(
    key_id: int,
    db: Annotated[Session, Depends(get_db)],
    metric: MetricType = Query(default="cost"),
    bucket_width: BucketType = Query(default="1d"),
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    top_n: int = Query(default=10, ge=1, le=50),
):
    key = _get_key_or_404(key_id, db)

    conditions = [
        Timeseries.api_key_id == key_id,
        Timeseries.metric == metric,
        Timeseries.bucket_width == bucket_width,
    ]
    if key.earliest_date:
        conditions.append(Timeseries.date >= key.earliest_date.isoformat())
    if from_date:
        conditions.append(Timeseries.date >= from_date)
    if to_date:
        conditions.append(Timeseries.date <= to_date)

    rows = db.execute(
        select(Timeseries.date, Timeseries.model, Timeseries.value)
        .where(*conditions)
        .order_by(Timeseries.date, Timeseries.model)
    ).all()

    # Determine top_n models by total value
    model_totals: dict[str, float] = {}
    for r in rows:
        model_totals[r.model] = model_totals.get(r.model, 0.0) + r.value

    top_models = set(
        sorted(model_totals, key=lambda m: model_totals[m], reverse=True)[:top_n]
    )

    # Build per-date stacked data
    date_data: dict[str, dict[str, float]] = {}
    for r in rows:
        model_key = r.model if r.model in top_models else "__others__"
        if r.date not in date_data:
            date_data[r.date] = {}
        date_data[r.date][model_key] = date_data[r.date].get(model_key, 0.0) + r.value

    # Sort models within each date: top models first (by total), others last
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
        "models requested key_id=%d metric=%s bucket=%s top_n=%d dates=%d",
        key_id,
        metric,
        bucket_width,
        top_n,
        len(series),
    )
    return ModelsResponse(series=series)
