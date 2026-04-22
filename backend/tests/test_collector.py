"""Tests for collector: ZenMux client rate limiting, ingest idempotency, batch splitting."""
import time
from datetime import date, datetime
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models.models  # noqa: F401
from app.collector.ingest import (
    batch_date_ranges,
    ingest_batch,
    run_backfill,
)
from app.config import settings
from app.collector.zenmux_client import RateLimitError, ZenMuxClient
from app.database import Base
from app.models.models import FetchLog, Timeseries


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def mem_engine():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _fk(dbapi_conn, _r):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    yield engine
    Base.metadata.drop_all(engine)


@pytest.fixture()
def db_session(mem_engine):
    Session = sessionmaker(autocommit=False, autoflush=False, bind=mem_engine)
    from app.models.models import ApiKey

    db = Session()
    # Seed a test API key
    key = ApiKey(
        label="test-key",
        api_key="sk-test-abc",
        key_suffix="abc",
        active=True,
    )
    db.add(key)
    db.commit()
    db.refresh(key)
    db.key_id = key.id  # convenience attribute
    yield db
    db.close()


# ---------------------------------------------------------------------------
# batch_date_ranges
# ---------------------------------------------------------------------------


class TestBatchDateRanges:
    def test_single_batch_fits(self):
        batches = batch_date_ranges(date(2025, 9, 29), date(2025, 10, 27), "1d", 60)
        # 29 days → 1 batch
        assert len(batches) == 1
        assert batches[0] == (date(2025, 9, 29), date(2025, 10, 27))

    def test_multiple_batches_1d(self):
        start = date(2025, 9, 29)
        end = date(2026, 4, 21)
        batches = batch_date_ranges(start, end, "1d", 60)
        # 205 days → ceil(205/60) = 4 batches
        assert len(batches) == 4
        # First batch ends on day 60
        assert batches[0][0] == start
        assert batches[-1][1] == end

    def test_no_overlap_1d(self):
        batches = batch_date_ranges(date(2025, 9, 29), date(2026, 4, 21), "1d", 60)
        for i in range(len(batches) - 1):
            _, end_i = batches[i]
            start_next, _ = batches[i + 1]
            from datetime import timedelta
            assert start_next == end_i + timedelta(days=1)

    def test_weekly_batches(self):
        start = date(2025, 9, 29)
        end = date(2026, 4, 21)
        batches = batch_date_ranges(start, end, "1w", 60)
        # ~30 weeks → 1 batch
        assert len(batches) == 1
        assert batches[0][0] == start

    def test_invalid_bucket_width(self):
        with pytest.raises(ValueError, match="Unsupported"):
            batch_date_ranges(date(2025, 9, 29), date(2025, 10, 29), "1m", 60)

    def test_exact_60_days(self):
        from datetime import timedelta
        start = date(2025, 9, 29)
        end = start + timedelta(days=59)
        batches = batch_date_ranges(start, end, "1d", 60)
        assert len(batches) == 1
        assert batches[0] == (start, end)

    def test_61_days_splits_into_2(self):
        from datetime import timedelta
        start = date(2025, 9, 29)
        end = start + timedelta(days=60)
        batches = batch_date_ranges(start, end, "1d", 60)
        assert len(batches) == 2


# ---------------------------------------------------------------------------
# ZenMuxClient — rate limit / retry behaviour
# ---------------------------------------------------------------------------


class TestZenMuxClientRateLimit:
    def _make_response(self, status_code: int, json_body: dict | None = None):
        mock_resp = MagicMock()
        mock_resp.status_code = status_code
        if json_body is not None:
            mock_resp.json.return_value = json_body
        if status_code >= 400:
            import httpx
            mock_resp.raise_for_status.side_effect = httpx.HTTPStatusError(
                message=f"status={status_code}",
                request=MagicMock(),
                response=mock_resp,
            )
        else:
            mock_resp.raise_for_status.return_value = None
        return mock_resp

    @patch("app.collector.zenmux_client.time.sleep")
    @patch("app.collector.zenmux_client.httpx.Client")
    def test_success_first_try(self, mock_client_cls, mock_sleep):
        mock_get = mock_client_cls.return_value.__enter__.return_value.get
        mock_get.return_value = self._make_response(200, {
            "data": {"series": [{"date": "2025-10-01", "models": [{"model": "opus", "value": 100}]}]}
        })

        client = ZenMuxClient("sk-test", "https://api.example.com")
        records = client.fetch_timeseries("tokens", "1d", date(2025, 10, 1), date(2025, 10, 1))
        assert len(records) == 1
        assert records[0]["value"] == 100
        assert records[0]["model"] == "opus"
        # Should sleep 1s after success
        mock_sleep.assert_called_once_with(1)

    @patch("app.collector.zenmux_client.time.sleep")
    @patch("app.collector.zenmux_client.httpx.Client")
    def test_422_retries_4_times_then_raises(self, mock_client_cls, mock_sleep):
        mock_get = mock_client_cls.return_value.__enter__.return_value.get
        mock_get.return_value = self._make_response(422)

        client = ZenMuxClient("sk-test", "https://api.example.com")
        with pytest.raises(RateLimitError):
            client.fetch_timeseries("tokens", "1d", date(2025, 10, 1), date(2025, 10, 1))

        # 4 attempts: sleeps after attempts 1, 2, 3 (not after 4th because it raises)
        assert mock_sleep.call_count == 3
        sleep_args = [c.args[0] for c in mock_sleep.call_args_list]
        assert sleep_args == [1, 4, 16]

    @patch("app.collector.zenmux_client.time.sleep")
    @patch("app.collector.zenmux_client.httpx.Client")
    def test_422_then_success(self, mock_client_cls, mock_sleep):
        responses = [
            self._make_response(422),
            self._make_response(200, {
                "data": {"series": [{"date": "2025-10-01", "models": [{"model": "opus", "value": 50}]}]}
            }),
        ]
        mock_get = mock_client_cls.return_value.__enter__.return_value.get
        mock_get.side_effect = responses

        client = ZenMuxClient("sk-test", "https://api.example.com")
        records = client.fetch_timeseries("tokens", "1d", date(2025, 10, 1), date(2025, 10, 1))
        assert len(records) == 1
        # First sleep from 422 backoff (1s), second from success (1s)
        assert mock_sleep.call_count == 2
        assert mock_sleep.call_args_list[0].args[0] == 1  # backoff

    @patch("app.collector.zenmux_client.time.sleep")
    @patch("app.collector.zenmux_client.httpx.Client")
    def test_timeout_retries(self, mock_client_cls, mock_sleep):
        import httpx

        mock_get = mock_client_cls.return_value.__enter__.return_value.get
        mock_get.side_effect = httpx.TimeoutException("timeout")

        client = ZenMuxClient("sk-test", "https://api.example.com")
        with pytest.raises(httpx.TimeoutException):
            client.fetch_timeseries("tokens", "1d", date(2025, 10, 1), date(2025, 10, 1))

        # 4 attempts, but sleep only between retries (3 sleeps)
        assert mock_sleep.call_count == 3

    @patch("app.collector.zenmux_client.time.sleep")
    @patch("app.collector.zenmux_client.httpx.Client")
    def test_nested_series_in_response(self, mock_client_cls, mock_sleep):
        """Accept nested data.series format with per-bucket model breakdown."""
        mock_get = mock_client_cls.return_value.__enter__.return_value.get
        mock_get.return_value = self._make_response(
            200, {"data": {"series": [{"date": "2025-10-01", "models": [{"model": "sonnet", "value": 200}]}]}}
        )
        client = ZenMuxClient("sk-test", "https://api.example.com")
        records = client.fetch_timeseries("cost", "1d", date(2025, 10, 1), date(2025, 10, 1))
        assert len(records) == 1
        assert records[0]["model"] == "sonnet"
        assert records[0]["value"] == 200


# ---------------------------------------------------------------------------
# ingest_batch — idempotency
# ---------------------------------------------------------------------------


class TestIngestBatchIdempotency:
    def _fake_records(self):
        return [
            {"date": "2025-10-01", "model": "claude-opus-4", "value": 1000.0},
            {"date": "2025-10-01", "model": "claude-sonnet-4-5", "value": 500.0},
        ]

    @patch("app.collector.ingest.ZenMuxClient")
    def test_first_ingest_inserts(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.return_value = self._fake_records()
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        rows = db_session.execute(select(Timeseries)).scalars().all()
        assert len(rows) == 2

    @patch("app.collector.ingest.ZenMuxClient")
    def test_second_ingest_is_idempotent(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.return_value = self._fake_records()

        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )

        rows = db_session.execute(select(Timeseries)).scalars().all()
        assert len(rows) == 2  # no duplicates

    @patch("app.collector.ingest.ZenMuxClient")
    def test_upsert_updates_value(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.side_effect = [
            [{"date": "2025-10-01", "model": "opus", "value": 100.0}],
            [{"date": "2025-10-01", "model": "opus", "value": 200.0}],
        ]
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        rows = db_session.execute(select(Timeseries)).scalars().all()
        assert len(rows) == 1
        assert rows[0].value == 200.0

    @patch("app.collector.ingest.ZenMuxClient")
    def test_fetch_log_recorded_on_success(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.return_value = self._fake_records()
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        logs = db_session.execute(select(FetchLog)).scalars().all()
        assert len(logs) == 1
        assert logs[0].status == "success"
        assert logs[0].duration_ms is not None

    @patch("app.collector.ingest.ZenMuxClient")
    def test_fetch_log_recorded_on_rate_limit(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.side_effect = RateLimitError("limited")
        ingest_batch(
            db_session, db_session.key_id, "sk-test",
            "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
        )
        logs = db_session.execute(select(FetchLog)).scalars().all()
        assert len(logs) == 1
        assert logs[0].status == "rate_limited"
        assert "limited" in logs[0].error_msg

    @patch("app.collector.ingest.ZenMuxClient")
    def test_fetch_log_recorded_on_error(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.side_effect = RuntimeError("boom")
        with pytest.raises(RuntimeError):
            ingest_batch(
                db_session, db_session.key_id, "sk-test",
                "tokens", "1d", date(2025, 10, 1), date(2025, 10, 1),
            )
        logs = db_session.execute(select(FetchLog)).scalars().all()
        assert len(logs) == 1
        assert logs[0].status == "error"


# ---------------------------------------------------------------------------
# run_backfill — verifies 60-bucket batch splitting is used
# ---------------------------------------------------------------------------


class TestRunBackfill:
    @patch("app.collector.ingest.ZenMuxClient")
    def test_backfill_creates_multiple_batches(self, mock_client_cls, db_session):
        """Verify that backfill from HISTORY_START splits into >1 batch for 1d."""
        mock_client_cls.return_value.fetch_timeseries.return_value = []

        run_backfill(db_session, db_session.key_id, "sk-test", end_date=date(2026, 4, 21))

        call_count = mock_client_cls.return_value.fetch_timeseries.call_count
        # 4 batches × 2 metrics × 2 bucket_widths → but 1w is 1 batch × 2 metrics
        # 1d: 4 batches × 2 metrics = 8 calls
        # 1w: 1 batch × 2 metrics = 2 calls
        # Total ≥ 10
        assert call_count >= 10

    @patch("app.collector.ingest.ZenMuxClient")
    def test_backfill_1d_uses_4_batches(self, mock_client_cls, db_session):
        mock_client_cls.return_value.fetch_timeseries.return_value = []
        from app.collector.ingest import batch_date_ranges

        batches = batch_date_ranges(settings.history_start, date(2026, 4, 21), "1d", 60)
        assert len(batches) == 4
