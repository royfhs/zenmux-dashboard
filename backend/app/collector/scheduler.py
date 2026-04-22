import logging
from datetime import date

from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.collector.ingest import run_backfill, run_incremental
from app.config import settings
from app.database import SessionLocal
from app.models.models import ApiKey, Timeseries

logger = logging.getLogger(__name__)

scheduler = BackgroundScheduler(timezone=settings.tz)


def _get_active_keys(db: Session) -> list[ApiKey]:
    return list(db.execute(select(ApiKey).where(ApiKey.active == True)).scalars())  # noqa: E712


def _has_timeseries(db: Session, api_key_id: int) -> bool:
    row = db.execute(
        select(Timeseries.id).where(Timeseries.api_key_id == api_key_id).limit(1)
    ).first()
    return row is not None


def _backfill_job(api_key_id: int, api_key_value: str, earliest_date: date | None = None) -> None:
    logger.info("scheduler_backfill_start key_id=%d earliest_date=%s", api_key_id, earliest_date)
    with SessionLocal() as db:
        run_backfill(db, api_key_id, api_key_value, earliest_date=earliest_date)
    logger.info("scheduler_backfill_done key_id=%d", api_key_id)


def _daily_incremental_job() -> None:
    logger.info("scheduler_daily_start")
    with SessionLocal() as db:
        keys = _get_active_keys(db)
    for key in keys:
        try:
            with SessionLocal() as db:
                run_incremental(db, key.id, key.api_key, "1d", days_back=7, earliest_date=key.earliest_date)
        except Exception as exc:
            logger.error("scheduler_daily_error key_id=%d error=%s", key.id, exc)
    logger.info("scheduler_daily_done keys=%d", len(keys))


def _weekly_incremental_job() -> None:
    logger.info("scheduler_weekly_start")
    with SessionLocal() as db:
        keys = _get_active_keys(db)
    for key in keys:
        try:
            with SessionLocal() as db:
                run_incremental(db, key.id, key.api_key, "1w", days_back=4, earliest_date=key.earliest_date)
        except Exception as exc:
            logger.error("scheduler_weekly_error key_id=%d error=%s", key.id, exc)
    logger.info("scheduler_weekly_done keys=%d", len(keys))


def _check_and_trigger_backfills() -> None:
    """Check each active key and schedule backfill if timeseries is empty."""
    try:
        with SessionLocal() as db:
            keys = _get_active_keys(db)
            needs_backfill = [k for k in keys if not _has_timeseries(db, k.id)]

        for key in needs_backfill:
            logger.info("scheduler_queue_backfill key_id=%d", key.id)
            scheduler.add_job(
                _backfill_job,
                args=[key.id, key.api_key],
                id=f"backfill_{key.id}",
                replace_existing=True,
            )
    except Exception as exc:
        logger.error("scheduler_check_backfill_error error=%s", exc)


def trigger_backfill_for_key(api_key_id: int, api_key_value: str, earliest_date: date | None = None) -> None:
    """Enqueue a backfill job for a specific key (called from API or on key creation)."""
    job_id = f"backfill_{api_key_id}"
    scheduler.add_job(
        _backfill_job,
        args=[api_key_id, api_key_value, earliest_date],
        id=job_id,
        replace_existing=True,
    )
    logger.info("scheduler_trigger_backfill key_id=%d job_id=%s earliest_date=%s", api_key_id, job_id, earliest_date)


def trigger_refresh(
    api_key_id: int | None = None,
    starting_at: date | None = None,
    ending_at: date | None = None,
) -> None:
    """Trigger a manual refresh, optionally scoped to one key and date range."""
    import time as _time

    job_id = f"refresh_{api_key_id or 'all'}_{int(_time.time())}"

    def _refresh_job():
        logger.info("scheduler_manual_refresh_start key_id=%s", api_key_id)
        with SessionLocal() as db:
            if api_key_id is not None:
                key = db.get(ApiKey, api_key_id)
                keys = [key] if key and key.active else []
            else:
                keys = _get_active_keys(db)

        for key in keys:
            try:
                with SessionLocal() as db:
                    if starting_at and ending_at:
                        from app.collector.ingest import ingest_batch
                        for metric in ("tokens", "cost"):
                            for bw in ("1d", "1w"):
                                from app.collector.ingest import batch_date_ranges
                                for bs, be in batch_date_ranges(starting_at, ending_at, bw):
                                    ingest_batch(db, key.id, key.api_key, metric, bw, bs, be)
                    else:
                        run_backfill(db, key.id, key.api_key)
            except Exception as exc:
                logger.error("scheduler_manual_refresh_error key_id=%d error=%s", key.id, exc)
        logger.info("scheduler_manual_refresh_done")

    scheduler.add_job(_refresh_job, id=job_id)
    logger.info("scheduler_trigger_refresh job_id=%s", job_id)


def setup_scheduler() -> None:
    """Configure periodic jobs and start the scheduler."""
    scheduler.add_job(
        _daily_incremental_job,
        "cron",
        hour=settings.daily_cron_hour,
        minute=settings.daily_cron_minute,
        id="daily_incremental",
        replace_existing=True,
    )
    scheduler.add_job(
        _weekly_incremental_job,
        "cron",
        day_of_week="mon",
        hour=settings.weekly_cron_hour,
        minute=settings.weekly_cron_minute,
        id="weekly_incremental",
        replace_existing=True,
    )
    scheduler.start()
    logger.info("scheduler_started")
    _check_and_trigger_backfills()


def shutdown_scheduler() -> None:
    """Gracefully stop the scheduler."""
    if scheduler.running:
        scheduler.shutdown(wait=True)
        logger.info("scheduler_stopped")
