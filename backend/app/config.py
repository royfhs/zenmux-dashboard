from datetime import date

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    db_path: str = "data/insight.db"
    zenmux_api_base_url: str = "https://zenmux.ai/api/v1/management"
    zenmux_verify_ssl: bool = True

    # Logging
    log_level: str = "INFO"

    # Scheduler timezone and cron times
    tz: str = "UTC"
    daily_cron_hour: int = 1
    daily_cron_minute: int = 0
    weekly_cron_hour: int = 2
    weekly_cron_minute: int = 0

    # Collector
    history_start: date = date(2025, 9, 29)
    batch_size: int = 60

    # Analysis defaults
    anomaly_threshold: float = 1.5
    anomaly_days: int = 7

    model_config = {"env_prefix": "INSIGHT_"}


settings = Settings()
