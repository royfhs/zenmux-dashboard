"""Tests for GET /api/ranking and GET /api/analysis/* endpoints."""
from datetime import date, timedelta

import pytest
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.models.models import ApiKey, Timeseries

API_KEY_VALUE = "sk-test-rankingtest1234"


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def key(client, db_engine):
    """Create a single API key and return its ID."""
    resp = client.post(
        "/api/keys",
        json={"label": "Test Key", "api_key": API_KEY_VALUE, "budget_weekly": 5.0, "budget_monthly": 20.0},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


@pytest.fixture()
def key2(client, db_engine):
    """Create a second API key."""
    resp = client.post(
        "/api/keys",
        json={"label": "Key Two", "api_key": "sk-test-second9876", "budget_weekly": None, "budget_monthly": None},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def _insert_timeseries(db_engine, records: list[dict]):
    """Helper to bulk-insert timeseries rows directly."""
    from sqlalchemy.orm import sessionmaker
    Session = sessionmaker(bind=db_engine)
    with Session() as session:
        from datetime import UTC, datetime
        now = datetime.now(UTC).replace(tzinfo=None)
        for rec in records:
            stmt = (
                sqlite_insert(Timeseries)
                .values(
                    api_key_id=rec["api_key_id"],
                    date=rec["date"],
                    period=rec.get("period", rec["date"].replace("-", "")),
                    bucket_width=rec["bucket_width"],
                    metric=rec["metric"],
                    model=rec.get("model", "claude-3-5-sonnet"),
                    value=rec["value"],
                    fetched_at=now,
                )
                .on_conflict_do_nothing()
            )
            session.execute(stmt)
        session.commit()


# ---------------------------------------------------------------------------
# Ranking tests
# ---------------------------------------------------------------------------


def test_ranking_empty(client):
    resp = client.get("/api/ranking")
    assert resp.status_code == 200
    data = resp.json()
    assert data["data"] == []


def test_ranking_basic(client, key, key2, db_engine):
    today = date.today()
    d1 = (today - timedelta(days=5)).isoformat()
    d2 = (today - timedelta(days=4)).isoformat()

    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d1, "bucket_width": "1d", "metric": "cost", "value": 3.0},
        {"api_key_id": key, "date": d2, "bucket_width": "1d", "metric": "cost", "value": 2.0},
        {"api_key_id": key2, "date": d1, "bucket_width": "1d", "metric": "cost", "value": 1.0},
    ])

    resp = client.get("/api/ranking", params={"metric": "cost", "bucket_width": "1d"})
    assert resp.status_code == 200
    items = resp.json()["data"]

    # key with 5.0 total should be first
    assert items[0]["api_key_id"] == key
    assert items[0]["total_value"] == pytest.approx(5.0)
    assert items[1]["api_key_id"] == key2
    assert items[1]["total_value"] == pytest.approx(1.0)


def test_ranking_sorted_descending(client, key, key2, db_engine):
    today = date.today()
    d = (today - timedelta(days=3)).isoformat()

    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "tokens", "value": 100.0},
        {"api_key_id": key2, "date": d, "bucket_width": "1d", "metric": "tokens", "value": 999.0},
    ])

    resp = client.get("/api/ranking", params={"metric": "tokens"})
    items = resp.json()["data"]
    assert items[0]["api_key_id"] == key2


def test_ranking_trend(client, key, db_engine):
    today = date.today()
    # Current 7-day window
    cur_dates = [(today - timedelta(days=i)).isoformat() for i in range(7)]
    # Previous 7-day window
    prev_dates = [(today - timedelta(days=i + 7)).isoformat() for i in range(7)]

    records = []
    for d in cur_dates:
        records.append({"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 2.0})
    for d in prev_dates:
        records.append({"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0})
    _insert_timeseries(db_engine, records)

    from_d = (today - timedelta(days=6)).isoformat()
    to_d = today.isoformat()
    resp = client.get("/api/ranking", params={"metric": "cost", "from": from_d, "to": to_d})
    items = resp.json()["data"]
    assert len(items) == 1
    # current = 7*2 = 14; prev = 7*1 = 7; trend = (14-7)/7 = 1.0 (100%)
    assert items[0]["trend_vs_prev"] == pytest.approx(1.0, abs=0.01)


# ---------------------------------------------------------------------------
# Analysis: anomalies
# ---------------------------------------------------------------------------


def test_anomalies_empty(client):
    resp = client.get("/api/analysis/anomalies")
    assert resp.status_code == 200
    assert resp.json()["data"] == []


def test_anomalies_green_when_stable(client, key, db_engine):
    today = date.today()
    for i in range(14):
        d = (today - timedelta(days=i)).isoformat()
        _insert_timeseries(db_engine, [
            {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0}
        ])

    resp = client.get("/api/analysis/anomalies", params={"days": 7, "threshold": 1.5})
    items = resp.json()["data"]
    assert len(items) == 1
    assert items[0]["severity"] == "green"


def test_anomalies_red_when_spike(client, key, db_engine):
    today = date.today()
    # Previous 7 days: 1.0/day
    for i in range(7, 14):
        d = (today - timedelta(days=i)).isoformat()
        _insert_timeseries(db_engine, [
            {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0}
        ])
    # Current 7 days: 5.0/day (5x spike)
    for i in range(7):
        d = (today - timedelta(days=i)).isoformat()
        _insert_timeseries(db_engine, [
            {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 5.0}
        ])

    resp = client.get("/api/analysis/anomalies", params={"days": 7, "threshold": 1.5})
    items = resp.json()["data"]
    assert len(items) == 1
    assert items[0]["severity"] == "red"
    assert items[0]["ratio"] == pytest.approx(5.0, abs=0.1)


# ---------------------------------------------------------------------------
# Analysis: cost_per_token
# ---------------------------------------------------------------------------


def test_cost_per_token_empty(client):
    resp = client.get("/api/analysis/cost_per_token")
    assert resp.status_code == 200
    assert resp.json()["data"] == []


def test_cost_per_token_basic(client, key, db_engine):
    today = date.today()
    d = (today - timedelta(days=1)).isoformat()
    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0, "model": "m1"},
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "tokens", "value": 1000.0, "model": "m1"},
    ])

    resp = client.get("/api/analysis/cost_per_token")
    items = resp.json()["data"]
    assert len(items) == 1
    # cost=1.0, tokens=1000 → cpt = 1.0 / 1000 * 1000 = 1.0
    assert items[0]["cost_per_1k_tokens"] == pytest.approx(1.0)


# ---------------------------------------------------------------------------
# Analysis: dormant
# ---------------------------------------------------------------------------


def test_dormant_all_dormant(client, key, key2):
    resp = client.get("/api/analysis/dormant", params={"period_days": 7})
    assert resp.status_code == 200
    ids = {item["api_key_id"] for item in resp.json()["data"]}
    assert key in ids
    assert key2 in ids


def test_dormant_active_key_not_returned(client, key, key2, db_engine):
    today = date.today()
    d = (today - timedelta(days=1)).isoformat()
    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0}
    ])

    resp = client.get("/api/analysis/dormant", params={"period_days": 7})
    ids = {item["api_key_id"] for item in resp.json()["data"]}
    assert key not in ids
    assert key2 in ids


# ---------------------------------------------------------------------------
# Analysis: top_days
# ---------------------------------------------------------------------------


def test_top_days_empty(client):
    resp = client.get("/api/analysis/top_days")
    assert resp.status_code == 200
    assert resp.json()["data"] == []


def test_top_days_top3(client, key, db_engine):
    today = date.today()
    values = [10.0, 5.0, 8.0, 3.0, 12.0]
    records = []
    for i, v in enumerate(values):
        d = (today - timedelta(days=i + 1)).isoformat()
        records.append({"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": v})
    _insert_timeseries(db_engine, records)

    resp = client.get("/api/analysis/top_days", params={"top_n": 3})
    items = resp.json()["data"]
    assert len(items) == 1
    top = items[0]["top_days"]
    assert len(top) == 3
    # Must be sorted descending: 12, 10, 8
    assert top[0]["value"] == pytest.approx(12.0)
    assert top[1]["value"] == pytest.approx(10.0)
    assert top[2]["value"] == pytest.approx(8.0)


# ---------------------------------------------------------------------------
# Analysis: budget
# ---------------------------------------------------------------------------


def test_budget_no_keys_with_budget(client, key2):
    # key2 has no budgets set
    resp = client.get("/api/analysis/budget")
    assert resp.status_code == 200
    assert resp.json()["data"] == []


def test_budget_under_limit(client, key, db_engine):
    today = date.today()
    d = today.isoformat()
    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 1.0}
    ])

    resp = client.get("/api/analysis/budget")
    items = resp.json()["data"]
    assert len(items) == 1
    item = items[0]
    # budget_weekly=5.0, spent 1.0 → not over
    assert item["week_over_budget"] is False
    assert item["month_over_budget"] is False


def test_budget_over_weekly_limit(client, key, db_engine):
    today = date.today()
    # Insert within current week: 6.0 total (over budget_weekly=5.0)
    from datetime import datetime as dt
    week_start = today - timedelta(days=today.weekday())
    d = week_start.isoformat()
    _insert_timeseries(db_engine, [
        {"api_key_id": key, "date": d, "bucket_width": "1d", "metric": "cost", "value": 6.0}
    ])

    resp = client.get("/api/analysis/budget")
    items = resp.json()["data"]
    assert len(items) == 1
    assert items[0]["week_over_budget"] is True


# ---------------------------------------------------------------------------
# Analysis: model_switch
# ---------------------------------------------------------------------------


def test_model_switch_empty(client):
    resp = client.get("/api/analysis/model_switch")
    assert resp.status_code == 200
    assert resp.json()["data"] == []


def test_model_switch_detects_switch(client, key, db_engine):
    # Two consecutive weeks with different top models
    from datetime import date as d_cls
    # Week 1: claude-3-5-sonnet dominates
    week1_start = d_cls.fromisocalendar(2025, 44, 1)
    # Week 2: claude-3-7-sonnet dominates
    week2_start = d_cls.fromisocalendar(2025, 45, 1)

    records = [
        {"api_key_id": key, "date": week1_start.isoformat(), "bucket_width": "1w",
         "metric": "cost", "model": "claude-3-5-sonnet", "value": 5.0},
        {"api_key_id": key, "date": week1_start.isoformat(), "bucket_width": "1w",
         "metric": "cost", "model": "claude-3-7-sonnet", "value": 1.0},
        {"api_key_id": key, "date": week2_start.isoformat(), "bucket_width": "1w",
         "metric": "cost", "model": "claude-3-5-sonnet", "value": 1.0},
        {"api_key_id": key, "date": week2_start.isoformat(), "bucket_width": "1w",
         "metric": "cost", "model": "claude-3-7-sonnet", "value": 8.0},
    ]
    _insert_timeseries(db_engine, records)

    resp = client.get(
        "/api/analysis/model_switch",
        params={"from": "2025-10-27", "to": "2025-11-09"},
    )
    data = resp.json()["data"]
    assert len(data) == 1
    key_data = data[0]
    assert len(key_data["switches"]) == 1
    sw = key_data["switches"][0]
    assert sw["from_model"] == "claude-3-5-sonnet"
    assert sw["to_model"] == "claude-3-7-sonnet"
