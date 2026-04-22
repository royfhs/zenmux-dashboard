import logging
from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.models import ApiKey, Timeseries

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/analysis", tags=["analysis"])

_EPOCH = "2000-01-01"

# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def _active_keys(db: Session) -> list[ApiKey]:
    return db.query(ApiKey).filter(ApiKey.active.is_(True)).all()


def _sum_cost_by_key(
    db: Session, from_date: date, to_date: date
) -> dict[int, float]:
    rows = (
        db.query(Timeseries.api_key_id, func.sum(Timeseries.value))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.metric == "cost",
            Timeseries.bucket_width == "1d",
            Timeseries.date >= from_date.isoformat(),
            Timeseries.date <= to_date.isoformat(),
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id)
        .all()
    )
    return {row[0]: float(row[1]) for row in rows}


def _sum_by_key_metric(
    db: Session, metric: str, from_date: date, to_date: date
) -> dict[int, float]:
    rows = (
        db.query(Timeseries.api_key_id, func.sum(Timeseries.value))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.metric == metric,
            Timeseries.bucket_width == "1d",
            Timeseries.date >= from_date.isoformat(),
            Timeseries.date <= to_date.isoformat(),
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id)
        .all()
    )
    return {row[0]: float(row[1]) for row in rows}


# ---------------------------------------------------------------------------
# /anomalies
# ---------------------------------------------------------------------------


class AnomalyItem(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    current_total: float
    prev_total: float
    ratio: float
    severity: str  # "red" | "yellow" | "green"


class AnomaliesResponse(BaseModel):
    data: list[AnomalyItem]
    threshold: float
    days: int


@router.get("/anomalies", response_model=AnomaliesResponse)
def get_anomalies(
    days: int = Query(default=None, ge=1, le=90),
    threshold: float = Query(default=None, ge=1.0),
    db: Session = Depends(get_db),
):
    if days is None:
        days = settings.anomaly_days
    if threshold is None:
        threshold = settings.anomaly_threshold
    today = date.today()
    current_start = today - timedelta(days=days - 1)
    prev_end = current_start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=days - 1)

    current = _sum_cost_by_key(db, current_start, today)
    prev = _sum_cost_by_key(db, prev_start, prev_end)

    keys = _active_keys(db)
    items: list[AnomalyItem] = []

    for key in keys:
        cur = current.get(key.id, 0.0)
        pre = prev.get(key.id, 0.0)
        if pre == 0:
            ratio = 1.0
        else:
            ratio = cur / pre

        if ratio >= threshold * (4 / 3):
            severity = "red"
        elif ratio >= threshold:
            severity = "yellow"
        else:
            severity = "green"

        items.append(
            AnomalyItem(
                api_key_id=key.id,
                label=key.label,
                key_suffix=key.key_suffix,
                current_total=round(cur, 6),
                prev_total=round(pre, 6),
                ratio=round(ratio, 4),
                severity=severity,
            )
        )

    items.sort(key=lambda x: x.ratio, reverse=True)
    logger.info("anomalies days=%d threshold=%s keys=%d", days, threshold, len(items))
    return AnomaliesResponse(data=items, threshold=threshold, days=days)


# ---------------------------------------------------------------------------
# /cost_per_token
# ---------------------------------------------------------------------------


class CostPerTokenItem(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    total_cost: float
    total_tokens: float
    cost_per_1k_tokens: float | None


class CostPerTokenResponse(BaseModel):
    data: list[CostPerTokenItem]


@router.get("/cost_per_token", response_model=CostPerTokenResponse)
def get_cost_per_token(
    from_date: date = Query(default=None, alias="from"),
    to_date: date = Query(default=None, alias="to"),
    db: Session = Depends(get_db),
):
    today = date.today()
    if to_date is None:
        to_date = today
    if from_date is None:
        from_date = today - timedelta(days=29)

    cost_by_key = _sum_by_key_metric(db, "cost", from_date, to_date)
    tokens_by_key = _sum_by_key_metric(db, "tokens", from_date, to_date)

    keys = _active_keys(db)
    items: list[CostPerTokenItem] = []

    for key in keys:
        cost = cost_by_key.get(key.id, 0.0)
        tokens = tokens_by_key.get(key.id, 0.0)
        cpt: float | None = None
        if tokens > 0:
            cpt = round(cost / tokens * 1000, 8)

        items.append(
            CostPerTokenItem(
                api_key_id=key.id,
                label=key.label,
                key_suffix=key.key_suffix,
                total_cost=round(cost, 6),
                total_tokens=round(tokens, 2),
                cost_per_1k_tokens=cpt,
            )
        )

    # Sort: keys with data first (ascending cost_per_1k_tokens), then no-data keys
    items.sort(
        key=lambda x: (x.cost_per_1k_tokens is None, x.cost_per_1k_tokens or 0)
    )
    logger.info("cost_per_token from=%s to=%s keys=%d", from_date, to_date, len(items))
    return CostPerTokenResponse(data=items)


# ---------------------------------------------------------------------------
# /dormant
# ---------------------------------------------------------------------------


class DormantItem(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    last_active_date: str | None


class DormantResponse(BaseModel):
    data: list[DormantItem]
    period_days: int


@router.get("/dormant", response_model=DormantResponse)
def get_dormant(
    period_days: int = Query(7, ge=1, le=90),
    db: Session = Depends(get_db),
):
    today = date.today()
    window_start = today - timedelta(days=period_days - 1)

    active_ids: set[int] = {
        row[0]
        for row in db.query(Timeseries.api_key_id)
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.bucket_width == "1d",
            Timeseries.date >= window_start.isoformat(),
            Timeseries.value > 0,
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .distinct()
        .all()
    }

    last_active_map: dict[int, str] = {}
    rows = (
        db.query(Timeseries.api_key_id, func.max(Timeseries.date))
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.bucket_width == "1d",
            Timeseries.value > 0,
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id)
        .all()
    )
    for key_id, last_date in rows:
        last_active_map[key_id] = last_date

    keys = _active_keys(db)
    items: list[DormantItem] = []

    for key in keys:
        if key.id not in active_ids:
            items.append(
                DormantItem(
                    api_key_id=key.id,
                    label=key.label,
                    key_suffix=key.key_suffix,
                    last_active_date=last_active_map.get(key.id),
                )
            )

    logger.info("dormant period=%d keys=%d", period_days, len(items))
    return DormantResponse(data=items, period_days=period_days)


# ---------------------------------------------------------------------------
# /model_switch
# ---------------------------------------------------------------------------


class TimelinePoint(BaseModel):
    period: str
    date_approx: str
    top_model: str
    value: float


class ModelSwitch(BaseModel):
    period: str
    date_approx: str
    from_model: str
    to_model: str


class ModelSwitchKey(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    timeline: list[TimelinePoint]
    switches: list[ModelSwitch]


class ModelSwitchResponse(BaseModel):
    data: list[ModelSwitchKey]


def _period_to_date(period: str) -> str:
    """Convert period string (YYYYMMDD or YYYYWW) to approximate ISO date string."""
    if len(period) == 8:
        return f"{period[:4]}-{period[4:6]}-{period[6:8]}"
    # weekly: YYYYWW
    year = int(period[:4])
    week = int(period[4:])
    d = date.fromisocalendar(year, week, 1)
    return d.isoformat()


@router.get("/model_switch", response_model=ModelSwitchResponse)
def get_model_switch(
    from_date: date = Query(default=None, alias="from"),
    to_date: date = Query(default=None, alias="to"),
    db: Session = Depends(get_db),
):
    today = date.today()
    if to_date is None:
        to_date = today
    if from_date is None:
        from_date = today - timedelta(weeks=12)

    rows = (
        db.query(
            Timeseries.api_key_id,
            Timeseries.period,
            Timeseries.model,
            func.sum(Timeseries.value).label("total"),
        )
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.metric == "cost",
            Timeseries.bucket_width == "1w",
            Timeseries.date >= from_date.isoformat(),
            Timeseries.date <= to_date.isoformat(),
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id, Timeseries.period, Timeseries.model)
        .all()
    )

    # Group by key -> period -> model -> total
    key_period_model: dict[int, dict[str, dict[str, float]]] = defaultdict(
        lambda: defaultdict(dict)
    )
    for key_id, period, model, total in rows:
        key_period_model[key_id][period][model] = float(total)

    key_map = {k.id: k for k in _active_keys(db)}
    result: list[ModelSwitchKey] = []

    for key_id, period_data in key_period_model.items():
        if key_id not in key_map:
            continue
        key = key_map[key_id]

        sorted_periods = sorted(period_data.keys())
        timeline: list[TimelinePoint] = []
        for period in sorted_periods:
            model_vals = period_data[period]
            top_model = max(model_vals, key=lambda m: model_vals[m])
            timeline.append(
                TimelinePoint(
                    period=period,
                    date_approx=_period_to_date(period),
                    top_model=top_model,
                    value=round(model_vals[top_model], 6),
                )
            )

        switches: list[ModelSwitch] = []
        for i in range(1, len(timeline)):
            if timeline[i].top_model != timeline[i - 1].top_model:
                switches.append(
                    ModelSwitch(
                        period=timeline[i].period,
                        date_approx=timeline[i].date_approx,
                        from_model=timeline[i - 1].top_model,
                        to_model=timeline[i].top_model,
                    )
                )

        result.append(
            ModelSwitchKey(
                api_key_id=key_id,
                label=key.label,
                key_suffix=key.key_suffix,
                timeline=timeline,
                switches=switches,
            )
        )

    logger.info("model_switch from=%s to=%s keys=%d", from_date, to_date, len(result))
    return ModelSwitchResponse(data=result)


# ---------------------------------------------------------------------------
# /top_days
# ---------------------------------------------------------------------------


class TopDay(BaseModel):
    date: str
    value: float


class TopDaysKey(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    top_days: list[TopDay]


class TopDaysResponse(BaseModel):
    data: list[TopDaysKey]


@router.get("/top_days", response_model=TopDaysResponse)
def get_top_days(
    from_date: date = Query(default=None, alias="from"),
    to_date: date = Query(default=None, alias="to"),
    top_n: int = Query(3, ge=1, le=10),
    db: Session = Depends(get_db),
):
    today = date.today()
    if to_date is None:
        to_date = today
    if from_date is None:
        from_date = today - timedelta(days=89)

    rows = (
        db.query(
            Timeseries.api_key_id,
            Timeseries.date,
            func.sum(Timeseries.value).label("total"),
        )
        .join(ApiKey, ApiKey.id == Timeseries.api_key_id)
        .filter(
            Timeseries.metric == "cost",
            Timeseries.bucket_width == "1d",
            Timeseries.date >= from_date.isoformat(),
            Timeseries.date <= to_date.isoformat(),
            Timeseries.date >= func.coalesce(ApiKey.earliest_date, _EPOCH),
        )
        .group_by(Timeseries.api_key_id, Timeseries.date)
        .all()
    )

    by_key: dict[int, list[tuple[str, float]]] = defaultdict(list)
    for key_id, d, total in rows:
        by_key[key_id].append((d, float(total)))

    key_map = {k.id: k for k in _active_keys(db)}
    result: list[TopDaysKey] = []

    for key_id, day_vals in by_key.items():
        if key_id not in key_map:
            continue
        key = key_map[key_id]
        top = sorted(day_vals, key=lambda x: x[1], reverse=True)[:top_n]
        result.append(
            TopDaysKey(
                api_key_id=key_id,
                label=key.label,
                key_suffix=key.key_suffix,
                top_days=[TopDay(date=d, value=round(v, 6)) for d, v in top],
            )
        )

    logger.info("top_days from=%s to=%s top_n=%d keys=%d", from_date, to_date, top_n, len(result))
    return TopDaysResponse(data=result)


# ---------------------------------------------------------------------------
# /budget
# ---------------------------------------------------------------------------


class BudgetItem(BaseModel):
    api_key_id: int
    label: str
    key_suffix: str
    budget_weekly: float | None
    budget_monthly: float | None
    week_cost: float
    month_cost: float
    week_over_budget: bool
    month_over_budget: bool


class BudgetResponse(BaseModel):
    data: list[BudgetItem]
    week_start: str
    month_start: str


@router.get("/budget", response_model=BudgetResponse)
def get_budget(db: Session = Depends(get_db)):
    today = date.today()

    # Current ISO week start (Monday)
    week_start = today - timedelta(days=today.weekday())
    # Current month start
    month_start = today.replace(day=1)

    week_costs = _sum_cost_by_key(db, week_start, today)
    month_costs = _sum_cost_by_key(db, month_start, today)

    keys = db.query(ApiKey).filter(ApiKey.active.is_(True)).all()
    items: list[BudgetItem] = []

    for key in keys:
        if key.budget_weekly is None and key.budget_monthly is None:
            continue

        week_cost = week_costs.get(key.id, 0.0)
        month_cost = month_costs.get(key.id, 0.0)

        items.append(
            BudgetItem(
                api_key_id=key.id,
                label=key.label,
                key_suffix=key.key_suffix,
                budget_weekly=key.budget_weekly,
                budget_monthly=key.budget_monthly,
                week_cost=round(week_cost, 6),
                month_cost=round(month_cost, 6),
                week_over_budget=(
                    key.budget_weekly is not None and week_cost > key.budget_weekly
                ),
                month_over_budget=(
                    key.budget_monthly is not None and month_cost > key.budget_monthly
                ),
            )
        )

    logger.info("budget week_start=%s month_start=%s keys=%d", week_start, month_start, len(items))
    return BudgetResponse(
        data=items,
        week_start=week_start.isoformat(),
        month_start=month_start.isoformat(),
    )
