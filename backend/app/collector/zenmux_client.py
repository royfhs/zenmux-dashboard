import logging
import time
from datetime import date

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

# 422 exponential backoff delays in seconds
_BACKOFF_DELAYS = [1, 4, 16, 60]


class RateLimitError(Exception):
    """Raised after exhausting all 422 retries."""


class ZenMuxClient:
    def __init__(self, api_key: str, base_url: str) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")

    def fetch_timeseries(
        self,
        metric: str,
        bucket_width: str,
        starting_at: date,
        ending_at: date,
        limit: int = 60,
    ) -> list[dict]:
        """Fetch timeseries data for one batch.

        Returns list of dicts with keys: date, model, value.
        Raises RateLimitError after 4 consecutive 422 responses.
        Retries on timeout and non-422 HTTP errors with the same backoff table.
        Sleeps 1s after each successful request to avoid triggering rate limits.
        """
        url = f"{self._base_url}/statistics/timeseries"
        params = {
            "metric": metric,
            "bucket_width": bucket_width,
            "starting_at": starting_at.isoformat(),
            "ending_at": ending_at.isoformat(),
            "limit": limit,
        }
        headers = {"Authorization": f"Bearer {self._api_key}"}

        last_exc: Exception | None = None
        for attempt, delay in enumerate(_BACKOFF_DELAYS):
            try:
                with httpx.Client(timeout=30.0, verify=settings.zenmux_verify_ssl) as client:
                    resp = client.get(url, params=params, headers=headers)

                if resp.status_code == 422:
                    logger.warning(
                        "zenmux_rate_limit attempt=%d delay=%ds metric=%s bucket_width=%s",
                        attempt + 1,
                        delay,
                        metric,
                        bucket_width,
                    )
                    if attempt < len(_BACKOFF_DELAYS) - 1:
                        time.sleep(delay)
                        continue
                    raise RateLimitError(
                        f"Rate limited after {len(_BACKOFF_DELAYS)} attempts"
                    )

                resp.raise_for_status()
                body = resp.json()
                # Response shape: {"success": true, "data": {"series": [{"date", "period", "models": [{"model", "label", "value"}]}]}}
                data = body.get("data") or {}
                series = data.get("series") if isinstance(data, dict) else None
                records: list[dict] = []
                if isinstance(series, list):
                    for bucket in series:
                        bucket_date = bucket.get("date") or bucket.get("period")
                        for m in bucket.get("models") or []:
                            records.append({
                                "date": bucket_date,
                                "model": m.get("model") or m.get("label") or "unknown",
                                "value": m.get("value", 0),
                            })
                # Sleep to stay within rate limits before caller makes next request
                time.sleep(1)
                return records

            except RateLimitError:
                raise
            except (
                httpx.TimeoutException,
                httpx.HTTPStatusError,
                httpx.ConnectError,
                httpx.ReadError,
                httpx.RemoteProtocolError,
            ) as exc:
                last_exc = exc
                logger.warning(
                    "zenmux_request_error attempt=%d error=%s metric=%s",
                    attempt + 1,
                    exc,
                    metric,
                )
                if attempt < len(_BACKOFF_DELAYS) - 1:
                    time.sleep(delay)
                    continue
                break

        raise last_exc or RuntimeError("Exhausted retries without specific error")
