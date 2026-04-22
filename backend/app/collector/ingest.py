import logging
import time
from datetime import UTC, date, datetime, timedelta

from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.collector.zenmux_client import RateLimitError, ZenMuxClient
from app.config import settings
from app.models.models import FetchLog, Timeseries

logger = logging.getLogger(__name__)


def batch_date_ranges(
    start: date, end: date, bucket_width: str, batch_size: int | None = None
) -> list[tuple[date, date]]:
    """Split [start, end] into batches of at most batch_size buckets.

    Each bucket corresponds to one day (1d) or one week (1w).
    Returns list of (batch_start, batch_end) tuples.
    """
    if batch_size is None:
        batch_size = settings.batch_size
    if bucket_width == "1d":
        step = timedelta(days=1)
    elif bucket_width == "1w":
        step = timedelta(weeks=1)
    else:
        raise ValueError(f"Unsupported bucket_width: {bucket_width!r}")

    batches: list[tuple[date, date]] = []
    current = start
    while current <= end:
        batch_end = current + step * (batch_size - 1)
        if batch_end > end:
            batch_end = end
        batches.append((current, batch_end))
        current = batch_end + step
    return batches


def _compute_period(d: date, bucket_width: str) -> str:
    if bucket_width == "1d":
        return d.strftime("%Y%m%d")
    iso_year, iso_week, _ = d.isocalendar()
    return f"{iso_year:04d}{iso_week:02d}"


def _upsert_records(
    db: Session,
    api_key_id: int,
    bucket_width: str,
    metric: str,
    records: list[dict],
) -> int:
    """UPSERT records into timeseries table. Returns count of records processed."""
    now = datetime.now(UTC).replace(tzinfo=None)
    count = 0
    for rec in records:
        raw_date = rec.get("date") or rec.get("bucket") or rec.get("period")
        model = rec.get("model", "unknown")
        value = float(rec.get("value", 0))

        if not raw_date:
            logger.warning("ingest_skip_record missing date field rec=%s", rec)
            continue

        # Normalize date string to date object
        if isinstance(raw_date, str):
            record_date = date.fromisoformat(raw_date[:10])
        else:
            record_date = raw_date

        period = _compute_period(record_date, bucket_width)

        stmt = (
            sqlite_insert(Timeseries)
            .values(
                api_key_id=api_key_id,
                date=record_date.isoformat(),
                period=period,
                bucket_width=bucket_width,
                metric=metric,
                model=model,
                value=value,
                fetched_at=now,
            )
            .on_conflict_do_update(
                index_elements=["api_key_id", "date", "bucket_width", "metric", "model"],
                set_={"value": value, "fetched_at": now},
            )
        )
        db.execute(stmt)
        count += 1
    return count


def _log_fetch(
    db: Session,
    api_key_id: int,
    metric: str,
    bucket_width: str,
    starting_at: date,
    ending_at: date,
    status: str,
    error_msg: str | None,
    duration_ms: int,
) -> None:
    log = FetchLog(
        api_key_id=api_key_id,
        metric=metric,
        bucket_width=bucket_width,
        starting_at=datetime.combine(starting_at, datetime.min.time()),
        ending_at=datetime.combine(ending_at, datetime.min.time()),
        status=status,
        error_msg=error_msg,
        duration_ms=duration_ms,
        fetched_at=datetime.now(UTC).replace(tzinfo=None),
    )
    db.add(log)


def ingest_batch(
    db: Session,
    api_key_id: int,
    api_key_value: str,
    metric: str,
    bucket_width: str,
    starting_at: date,
    ending_at: date,
) -> None:
    """Fetch one batch from ZenMux API and UPSERT into DB.

    Logs one fetch_log row on success or failure.
    On RateLimitError the row is logged with status='rate_limited' and we skip.
    """
    client = ZenMuxClient(api_key_value, settings.zenmux_api_base_url)
    t0 = time.monotonic()
    try:
        records = client.fetch_timeseries(
            metric=metric,
            bucket_width=bucket_width,
            starting_at=starting_at,
            ending_at=ending_at,
        )
        duration_ms = int((time.monotonic() - t0) * 1000)
        count = _upsert_records(db, api_key_id, bucket_width, metric, records)
        _log_fetch(
            db, api_key_id, metric, bucket_width, starting_at, ending_at,
            "success", None, duration_ms,
        )
        db.commit()
        logger.info(
            "ingest_batch_ok key_id=%d metric=%s bucket=%s start=%s end=%s rows=%d duration_ms=%d",
            api_key_id, metric, bucket_width, starting_at, ending_at, count, duration_ms,
        )
    except RateLimitError as exc:
        duration_ms = int((time.monotonic() - t0) * 1000)
        _log_fetch(
            db, api_key_id, metric, bucket_width, starting_at, ending_at,
            "rate_limited", str(exc), duration_ms,
        )
        db.commit()
        logger.error(
            "ingest_batch_rate_limited key_id=%d metric=%s bucket=%s error=%s",
            api_key_id, metric, bucket_width, exc,
        )
    except Exception as exc:
        duration_ms = int((time.monotonic() - t0) * 1000)
        _log_fetch(
            db, api_key_id, metric, bucket_width, starting_at, ending_at,
            "error", str(exc), duration_ms,
        )
        db.commit()
        logger.error(
            "ingest_batch_error key_id=%d metric=%s bucket=%s error=%s",
            api_key_id, metric, bucket_width, exc,
        )
        raise


def run_backfill(
    db: Session,
    api_key_id: int,
    api_key_value: str,
    end_date: date | None = None,
    earliest_date: date | None = None,
) -> None:
    """Run full backfill from history_start (or earliest_date) to end_date for all metrics and bucket widths."""
    end = end_date or date.today()
    start = max(settings.history_start, earliest_date) if earliest_date else settings.history_start
    logger.info("backfill_start key_id=%d start=%s end_date=%s", api_key_id, start, end)
    for bucket_width in ("1d", "1w"):
        for metric in ("tokens", "cost"):
            batches = batch_date_ranges(start, end, bucket_width)
            logger.info(
                "backfill_batches key_id=%d metric=%s bucket=%s batches=%d",
                api_key_id, metric, bucket_width, len(batches),
            )
            for batch_start, batch_end in batches:
                ingest_batch(
                    db, api_key_id, api_key_value, metric, bucket_width,
                    batch_start, batch_end,
                )


def run_incremental(
    db: Session,
    api_key_id: int,
    api_key_value: str,
    bucket_width: str,
    days_back: int,
    earliest_date: date | None = None,
) -> None:
    """Run incremental update covering recent buckets, respecting earliest_date."""
    end = date.today()
    if bucket_width == "1d":
        start = end - timedelta(days=days_back - 1)
    else:
        start = end - timedelta(weeks=days_back - 1)

    if earliest_date:
        start = max(start, earliest_date)

    for metric in ("tokens", "cost"):
        batches = batch_date_ranges(start, end, bucket_width)
        for batch_start, batch_end in batches:
            ingest_batch(
                db, api_key_id, api_key_value, metric, bucket_width,
                batch_start, batch_end,
            )
