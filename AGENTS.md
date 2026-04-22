# AGENTS.md — ZenMux Insight: Complete Mental Model for AI Agents

> **Audience**: Claude Code, Codex, OpenCode, and any engineer inheriting this project.
> **Purpose**: Give a new session enough context to make real changes without asking the original author.

---

## 1. Project Positioning & Boundaries

### What This Is

ZenMux Insight is a **multi-key API usage dashboard** built on top of the
[ZenMux](https://zenmux.ai) Management API. It lets a team audit how each of their
ZenMux API keys spends tokens and money across AI models over time.

Key capabilities:
- Add/edit/delete ZenMux API keys with optional budget thresholds
- Automatic background data collection (daily + weekly) for all active keys
- Overview: total cost/tokens, trend chart, top-5 spenders
- Per-key trend and model breakdown
- Multi-key cost ranking
- Analysis suite: anomaly detection, cost-per-token efficiency, dormant keys,
  model-switching timeline, peak-day flagging, budget tracking
- Collector health page with manual refresh trigger

### What This Is NOT

- **Not an accounting system** — no invoicing, billing, or tax records
- **Not an auth platform** — no login, sessions, roles, or RBAC
- **Not multi-tenant** — one deployment = one team's keys
- **Not a provider abstraction** — ZenMux only, no Anthropic/OpenAI direct APIs
- **Not a prediction engine** — historical reporting only, no forecasting
- **Not an alert bus** — no Slack/email push notifications (UI-only alerts)

### Target Users

Small teams or individuals managing multiple ZenMux API keys who need a local
audit tool. "Internal tool" means security shortcuts are intentional (see §10).

---

## 2. Architecture Overview

### Component Diagram

```
┌─────────────────────────────────────────────────────────┐
│  Browser                                                 │
│  React + Vite + Tailwind + shadcn/ui + ECharts          │
│  TanStack Query (staleTime 30s, retry 1)                │
└────────────────────┬────────────────────────────────────┘
                     │ HTTP /api/*  (proxied in dev via Vite)
                     │ StaticFiles  (served by FastAPI in prod)
┌────────────────────▼────────────────────────────────────┐
│  FastAPI  (uvicorn)                                      │
│  ├── /api/keys        (CRUD)                             │
│  ├── /api/overview    (aggregates)                       │
│  ├── /api/keys/{id}/trend   /models                      │
│  ├── /api/ranking     (multi-key)                        │
│  ├── /api/analysis/*  (6 analytical endpoints)           │
│  ├── /api/refresh     (manual trigger)                   │
│  ├── /api/health      /fetch-log                         │
│  └── APScheduler (background, same process)              │
│       ├── Daily job  UTC 01:00  → incremental 1d         │
│       ├── Weekly job Mon 02:00  → incremental 1w         │
│       └── Backfill  (on-demand, per key)                 │
└────────────────────┬──────────────────────────────────┬─┘
                     │ SQLAlchemy ORM                    │ httpx
                     ▼                                   ▼
             SQLite (WAL)                      ZenMux Management API
             data/insight.db                  /statistics/timeseries
```

### Request Lifecycle (Read Path)

1. Browser → `fetch('/api/overview')` (or any `/api/*` path)
2. In **dev mode**: Vite dev server proxies `VITE_BACKEND_PORT` (default 8000)
3. In **prod (Docker)**: FastAPI serves both the API and frontend static files from
   `backend/app/static/` (built by `make build`)
4. FastAPI route handler queries SQLite via SQLAlchemy
5. JSON response → TanStack Query caches it for `staleTime` ms
6. React component re-renders

### Scheduled Task Chain

```
app startup
  └── setup_scheduler()
        ├── register daily_incremental  (APScheduler cron)
        ├── register weekly_incremental (APScheduler cron)
        └── _check_and_trigger_backfills()
              └── for each active key with no timeseries:
                    scheduler.add_job(_backfill_job)

_backfill_job(key_id, key_value)
  └── run_backfill()
        └── for each (bucket_width × metric):
              batch_date_ranges(history_start → today, batch_size=60)
              └── ingest_batch()  ← one HTTP call per batch window
                    ├── ZenMuxClient.fetch_timeseries()
                    ├── _upsert_records()   ← SQLite UPSERT
                    └── _log_fetch()        ← fetch_log row
```

Manual refresh path:
```
POST /api/refresh  {key_id?: int}
  └── trigger_refresh()
        └── scheduler.add_job(_refresh_job)
              └── run_backfill() or ingest_batch() per date range
```

---

## 3. Core Data Model

### Table: `api_keys`

| Column | Type | Notes |
|--------|------|-------|
| `id` | INTEGER PK | auto-increment |
| `label` | TEXT NOT NULL | human-readable name |
| `api_key` | TEXT NOT NULL | **plaintext** ZenMux bearer token |
| `key_suffix` | TEXT NOT NULL | last 6 chars of key, shown in UI |
| `created_at` | DATETIME | UTC, stored timezone-naive |
| `budget_monthly` | FLOAT | nullable, USD |
| `budget_weekly` | FLOAT | nullable, USD |
| `active` | BOOLEAN | inactive keys skip collection |

Cascade: deleting an `api_keys` row deletes all related `timeseries` and
`fetch_log` rows (SQLAlchemy `cascade="all, delete-orphan"` + SQLite
`PRAGMA foreign_keys=ON`).

### Table: `timeseries`

| Column | Type | Notes |
|--------|------|-------|
| `id` | INTEGER PK | auto-increment |
| `api_key_id` | INTEGER FK | → `api_keys.id` |
| `date` | TEXT | ISO `YYYY-MM-DD`, the bucket start date |
| `period` | TEXT | `YYYYMMDD` for 1d, `YYYYWW` for 1w |
| `bucket_width` | TEXT | `'1d'` or `'1w'` |
| `metric` | TEXT | `'tokens'` or `'cost'` |
| `model` | TEXT | model name string from ZenMux |
| `value` | FLOAT | tokens count or USD amount |
| `fetched_at` | DATETIME | when this row was last written |

**UNIQUE constraint**: `(api_key_id, date, bucket_width, metric, model)`.
All writes use `INSERT OR REPLACE` (SQLAlchemy `sqlite_insert().on_conflict_do_update`),
so re-fetching the same bucket is idempotent — it updates `value` and `fetched_at`.

**Double-counting guard**: Aggregation queries always filter `bucket_width = '1d'`
to avoid counting the same day twice (once from 1d data, once from 1w data).

### Table: `fetch_log`

| Column | Type | Notes |
|--------|------|-------|
| `id` | INTEGER PK | auto-increment |
| `api_key_id` | INTEGER FK | |
| `metric` | TEXT | `'tokens'` or `'cost'` |
| `bucket_width` | TEXT | `'1d'` or `'1w'` |
| `starting_at` | DATETIME | batch window start (date as datetime) |
| `ending_at` | DATETIME | batch window end |
| `status` | TEXT | `'success'`, `'error'`, `'rate_limited'` |
| `error_msg` | TEXT | nullable, error string |
| `duration_ms` | INTEGER | nullable, wall clock ms |
| `fetched_at` | DATETIME | when row was written |

One row is written per `ingest_batch()` call regardless of success or failure.
This is the source of truth for the Health page.

### Entity Relationships

```
api_keys 1──────────────* timeseries
api_keys 1──────────────* fetch_log
```

No joins across those tables in the analysis queries; they aggregate by
`api_key_id` and join back to `api_keys` for labels.

### `earliest_date` Workaround

ZenMux's API can return data from 2025-09-29 for keys that have no actual
usage before a much later date — a known data-source anomaly (account scope
leak or test data bleed-through). To filter this noise, `api_keys` has
an optional `earliest_date DATE` column. When set, the collector skips
ingesting rows before that date, and all query endpoints apply
`WHERE date >= earliest_date` for that key.

---

## 4. ZenMux API Key Constraints

These constraints directly shape the collector design. Violating them causes
422 errors or silently incorrect data.

### Endpoint

```
GET https://zenmux.ai/api/v1/management/statistics/timeseries
Authorization: Bearer <api_key>

Query params:
  metric        "tokens" | "cost"
  bucket_width  "1d" | "1w"
  starting_at   YYYY-MM-DD
  ending_at     YYYY-MM-DD
  limit         int (max 60)
```

### Response Structure

```json
{
  "success": true,
  "data": {
    "series": [
      {
        "date": "2026-01-15",
        "period": "20260115",
        "models": [
          { "model": "claude-3-5-sonnet", "label": "Claude 3.5 Sonnet", "value": 1234.56 }
        ]
      }
    ]
  }
}
```

**Critical**: the data is nested `data.series[].models[]`. There is no flat
list at the top level. The parser in `zenmux_client.py` extracts:
`body["data"]["series"][i]["models"][j]["model"]` and `["value"]`.

### Hard Limits

| Constraint | Value | Impact |
|-----------|-------|--------|
| Granularity | `1d` or `1w` only | No hourly data possible |
| Max buckets per request | 60 | Must split long ranges into ≤60-bucket batches |
| History lower bound | 2025-09-29 | Requests before this return empty or bad data |
| Metrics | `tokens`, `cost` | No request count, latency, etc. |
| Key scope | Per-key, model-grouped | Cannot distinguish users sharing a key |

### Rate Limiting (422)

When the API returns 422, it is a rate limit signal (not a validation error).
The client applies exponential backoff: 1s → 4s → 16s → 60s (4 attempts).
After 4 failures it raises `RateLimitError`, which `ingest_batch()` catches
and logs as `status='rate_limited'`. The scheduler continues to the next key.

A 1-second sleep is also inserted **after every successful request** to avoid
triggering rate limits proactively.

### httpx Default Behavior Warning

`httpx.Client` does **not** automatically retry on `ConnectError`. The
`ZenMuxClient` handles this manually in its retry loop. If you add new HTTP
calls elsewhere, do not assume retries are automatic.

---

## 5. Code Layer Structure

### Backend (`backend/app/`)

```
backend/
├── app/
│   ├── main.py          Entry point: FastAPI app, CORS, lifespan, router registration
│   ├── config.py        Pydantic Settings, env prefix INSIGHT_*, all defaults
│   ├── database.py      SQLAlchemy engine (SQLite WAL), SessionLocal, get_db()
│   ├── models/
│   │   └── models.py    ORM models: ApiKey, Timeseries, FetchLog
│   ├── api/
│   │   ├── keys.py      CRUD for api_keys; triggers backfill on create
│   │   ├── overview.py  GET /api/overview — aggregates, trend, top-5 keys
│   │   ├── analytics.py GET /api/keys/{id}/trend + /models
│   │   ├── ranking.py   GET /api/ranking — multi-key cost/token sort
│   │   ├── analysis.py  GET /api/analysis/* (6 endpoints, see §2)
│   │   ├── health.py    GET /api/health + GET /api/fetch-log
│   │   └── refresh.py   POST /api/refresh
│   └── collector/
│       ├── zenmux_client.py  HTTP client, backoff, response parsing
│       ├── ingest.py         batch_date_ranges, _upsert_records, ingest_batch,
│       │                     run_backfill, run_incremental
│       └── scheduler.py      APScheduler setup, job functions, trigger helpers
├── alembic/
│   ├── versions/
│   │   └── 0001_initial_schema.py   Creates all three tables
│   └── env.py
├── tests/
│   ├── conftest.py            In-memory SQLite fixture, test client
│   ├── test_keys.py           CRUD API tests
│   ├── test_collector.py      ingest logic, batch_date_ranges
│   └── test_ranking_analysis.py  ranking + all 6 analysis endpoints
└── pyproject.toml             uv/hatch build config, pytest config
```

**Layer ownership**:

| Layer | OWNS | USES |
|-------|------|------|
| `config.py` | All settings (env vars, defaults) | Nothing |
| `database.py` | Engine, SessionLocal, Base, get_db | config.py |
| `models/` | ORM table definitions, relationships | database.py |
| `api/` | Route handlers, Pydantic request/response shapes | database.py, models/ |
| `collector/` | ZenMux HTTP calls, UPSERT logic, schedule | config.py, database.py, models/ |
| `main.py` | App wiring, CORS, lifespan | all of the above |

### Frontend (`frontend/src/`)

```
frontend/src/
├── main.tsx             React root, ReactQueryDevtools
├── App.tsx              Router definition, QueryClient setup
├── index.css            Tailwind base styles
├── lib/
│   ├── api.ts           All HTTP calls + TypeScript types for all responses
│   └── utils.ts         cn() Tailwind class merging utility
├── hooks/
│   ├── useKeys.ts       useKeys, useCreateKey, useUpdateKey, useDeleteKey
│   ├── useAnalytics.ts  useOverview, useKeyTrend, useKeyModels
│   ├── useRanking.ts    useRanking
│   ├── useHealth.ts     useHealth, useFetchLog, useRefresh
│   └── (useAnalysis)    analysis hooks embedded in AnalysisPage
├── components/
│   ├── Layout.tsx       Sidebar navigation, Outlet
│   ├── EChart.tsx       Thin wrapper around Apache ECharts (useRef + resize)
│   └── keys/
│       ├── AddKeyDialog.tsx
│       ├── EditKeyDialog.tsx
│       └── DeleteKeyDialog.tsx
├── pages/
│   ├── OverviewPage.tsx   Stat cards + trend chart + top-5 table
│   ├── KeysPage.tsx       Keys list table + dialog triggers
│   ├── KeyDetailPage.tsx  Per-key trend + model stack charts + date controls
│   ├── RankingPage.tsx    Bar chart + table with sort controls
│   ├── AnalysisPage.tsx   6 analysis panels in tabs/accordion
│   └── HealthPage.tsx     Collector status cards + fetch log table
└── components/ui/         shadcn/ui primitives (button, dialog, table, etc.)
```

**Layer ownership**:

| Layer | OWNS | USES |
|-------|------|------|
| `lib/api.ts` | All fetch() calls, TypeScript types | Browser fetch |
| `hooks/` | TanStack Query wrappers (cache, loading, error) | lib/api.ts |
| `components/` | Reusable UI building blocks | shadcn/ui, ECharts |
| `pages/` | Page layout, data display, user interactions | hooks/, components/ |
| `App.tsx` | Route definitions, QueryClient | pages/, Layout |

### shadcn/ui Component Convention

shadcn/ui components live in `frontend/src/components/ui/`. They are copied
(not installed as a package) using the CLI:
```bash
cd frontend && pnpm dlx shadcn@latest add <component-name>
```
This generates a file in `components/ui/`. Never edit these files for business
logic — treat them as primitives.

---

## 6. Known Traps (Agent Must-Read)

### 1. Clash / mitmproxy TLS Interception → SSL Errors

If the host machine runs a transparent proxy (Clash, Charles, mitmproxy),
`httpx` will fail with `SSL: CERTIFICATE_VERIFY_FAILED` when calling ZenMux.

**Fix**: Set `INSIGHT_ZENMUX_VERIFY_SSL=false` in `backend/.env`.

This is **only needed for local development**. Docker deployments on a server
without a proxy work with `verify_ssl=true` (the default).

### 2. httpx Does Not Auto-Retry `ConnectError`

Unlike `requests` with a `Retry` adapter, `httpx.Client` does not retry on
network errors by default. The `ZenMuxClient` implements its own retry loop
(see `zenmux_client.py:fetch_timeseries`). If you add new `httpx` calls
outside of `ZenMuxClient`, add explicit retry logic.

### 3. ZenMux Response Is Nested, Not Flat

The API response structure is:
```json
{"data": {"series": [{"date": "...", "models": [{"model": "...", "value": 0}]}]}}
```

It is **not** a flat list of `{date, model, value}` records. The parser in
`zenmux_client.py:fetch_timeseries()` (lines ~73–84) unpacks this nesting.
If ZenMux changes their response schema, update that block.

### 4. 422 = Rate Limit, Not Validation Error

ZenMux uses HTTP 422 as a rate limit signal. The standard meaning (Unprocessable
Entity) does not apply here. Do not interpret a 422 in logs as a schema bug.

### 5. Local Dev Must Use Proxy for ZenMux

In local development the ZenMux API may require routing through your proxy
(e.g., Clash) to resolve. Docker deployments on a VPS connect directly.
This means tests that mock `ZenMuxClient` are correct; tests that make real
HTTP calls will behave differently on a developer machine vs CI.

### 6. SQLite WAL Mode Is Not Configured by Default

The current `database.py` does NOT enable WAL mode explicitly. SQLite runs in
the default journal mode. With APScheduler's background threads writing
concurrently with FastAPI's sync handlers, you may see `database is locked`
errors under heavy parallel write load. If you add more concurrent write paths,
consider adding:
```python
cursor.execute("PRAGMA journal_mode=WAL")
```
to the `_set_sqlite_pragma` event listener in `database.py`.

### 7. Double-Counting from Mixed Bucket Widths

The `timeseries` table stores both `1d` and `1w` data. Any SUM aggregation
**must** filter on `bucket_width = '1d'` (or `'1w'`) — never aggregate across
both. Every existing endpoint does this correctly. If you add a new aggregation
query, follow the same pattern.

### 8. `period` Column Encoding

- For `1d` buckets: `period = YYYYMMDD` (e.g., `"20260115"`)
- For `1w` buckets: `period = YYYYWW` (ISO week, e.g., `"202603"`)

The `model_switch` analysis endpoint sorts by `period` string to get
chronological order. This works because both formats sort correctly as strings.
Do not change the encoding without updating that sort.

### 9. Key Suffix Is Last-6, Stored Separately

`api_keys.key_suffix` is computed at write time as `api_key[-6:]`. It is stored
to allow display in the UI without exposing the full key. `api_keys.api_key`
holds the full plaintext token. The `/api/keys` GET endpoint returns
`KeyResponse` which excludes `api_key` — the full token is never sent to
the browser.

### 10. ZenMux Data Source Anomaly

ZenMux may return historical data from 2025-09-29 for keys that have no real
usage before a later date. This is a known platform-level issue (possible
account scope leak). If a key's Overview shows suspiciously large early
historical totals, the user can set `earliest_date` on that key via the UI,
which filters both future ingestion and all query results to that date or later.

---

## 7. Development Workflow

### First-Time Setup

```bash
./scripts/setup.sh
# Installs backend deps (uv), runs alembic migrations, installs frontend deps (pnpm)
```

Or step by step:
```bash
cd backend && uv sync && alembic upgrade head
cd ../frontend && pnpm install
```

### Start Dev Servers

```bash
./scripts/dev.sh          # starts both backend (8000) and frontend (5173) in parallel
# or
make dev
```

Backend auto-reloads on file changes (`uvicorn --reload`).
Frontend HMR is handled by Vite.

### Run Tests

```bash
make test
# Backend: pytest (in backend/)
# Frontend: pnpm lint (ESLint)
```

Backend test details:
```bash
cd backend && uv run pytest                    # all tests
cd backend && uv run pytest -x -v tests/test_collector.py  # specific file, verbose
```

Tests use an **in-memory SQLite** database (see `tests/conftest.py`). They do
not make real HTTP calls — `ZenMuxClient.fetch_timeseries` is mocked via
`pytest-mock`.

### Add an Alembic Migration

```bash
cd backend
alembic revision --autogenerate -m "describe the change"
# Review the generated file in alembic/versions/
alembic upgrade head
```

Always write a `downgrade()` function. Check the generated file — autogenerate
can miss nullable constraints or custom types.

### Add a New shadcn Component

```bash
cd frontend
pnpm dlx shadcn@latest add <component-name>
# e.g.: pnpm dlx shadcn@latest add toast
```

The component appears in `src/components/ui/`. Import it from `@/components/ui/<name>`.

### Reset Development Database

```bash
./scripts/reset-db.sh    # deletes data/insight.db and re-runs migrations
```

### Creating Issues for Agent Execution

When creating a Linear issue intended for agent execution:
- Set `team` to `Royfhs`, `project` to `ZenMux Insight`
- Labels must include one from each group: Bug/Feature/Improvement, 前端/后端/设计/调研/测试, 可派发/需协作/需人工/待整理
- Write a spec section with: Background, Scope (backend + frontend changes), Non-Goals, Acceptance Criteria
- Reference related issues (blockers, related)

---

## 8. Deployment

### Docker Image

The project ships as a single container combining FastAPI backend and built
React frontend. The Dockerfile (multi-stage build):

1. **Stage 1 (node-builder)**: Install pnpm, run `pnpm build`, output `frontend/dist/`
2. **Stage 2 (python-builder)**: Install uv, run `uv sync --no-dev`
3. **Stage 3 (runtime)**: Copy built frontend to `backend/app/static/`, copy
   Python venv, copy backend source, expose port 8000

At container startup (`entrypoint.sh`):
1. `alembic upgrade head` (idempotent, safe to run on every restart)
2. `uvicorn app.main:app --host 0.0.0.0 --port 8000`

FastAPI serves the React SPA via `StaticFiles` mounted at `/` with
`html=True` (handles SPA client-side routing by falling through to
`index.html`).

### Run the Container

```bash
docker run -d \
  --name zenmux-insight \
  -p 8000:8000 \
  -v $(pwd)/data:/app/data \
  royfhs/zenmux-dashboard:latest
```

Open `http://localhost:8000`.

### Volume Requirements

**The `-v ./data:/app/data` mount is mandatory.**

Without it:
- SQLite database lives inside the container
- All keys and data are lost on container restart
- No warning is shown — it just silently starts fresh

### Full Environment Variable Reference

All variables are optional with defaults. Set them in the environment or in
`backend/.env` (for local dev) or as Docker `-e` flags.

| Variable | Default | Description |
|----------|---------|-------------|
| `INSIGHT_DB_PATH` | `data/insight.db` | SQLite file path |
| `INSIGHT_ZENMUX_API_BASE_URL` | `https://zenmux.ai/api/v1/management` | ZenMux API base |
| `INSIGHT_ZENMUX_VERIFY_SSL` | `true` | Set `false` behind TLS-intercepting proxy |
| `INSIGHT_LOG_LEVEL` | `INFO` | `DEBUG`/`INFO`/`WARNING`/`ERROR` |
| `INSIGHT_TZ` | `UTC` | APScheduler timezone |
| `INSIGHT_DAILY_CRON_HOUR` | `1` | Hour for daily incremental (UTC) |
| `INSIGHT_DAILY_CRON_MINUTE` | `0` | Minute for daily incremental |
| `INSIGHT_WEEKLY_CRON_HOUR` | `2` | Hour for weekly incremental (UTC, Monday) |
| `INSIGHT_WEEKLY_CRON_MINUTE` | `0` | Minute for weekly incremental |
| `INSIGHT_HISTORY_START` | `2025-09-29` | Backfill start date (ZenMux lower bound) |
| `INSIGHT_BATCH_SIZE` | `60` | Max buckets per ZenMux API request |
| `INSIGHT_ANOMALY_THRESHOLD` | `1.5` | Anomaly detection cost ratio threshold |
| `INSIGHT_ANOMALY_DAYS` | `7` | Anomaly comparison window (days) |

Frontend env vars (build-time only, not runtime):

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_BASE` | `/api` | API base path |
| `VITE_BACKEND_PORT` | `8000` | Dev-mode Vite proxy target port |
| `VITE_PORT` | `5173` | Frontend dev server port |

### Upgrade Strategy

1. Pull new image: `docker pull royfhs/zenmux-dashboard:latest`
2. Stop and remove old container: `docker stop zenmux-insight && docker rm zenmux-insight`
3. Re-run with same `-v` flag
4. `alembic upgrade head` runs automatically on startup — migrations are
   additive and backward-compatible (no DROP/RENAME without migration)

If a migration adds a NOT NULL column, it must supply a default for existing rows
or be nullable. Breaking schema changes require manual steps documented in the
migration file.

---

## 9. Common Task Recipes

### Add a New Analysis Endpoint

**Example**: "Add `GET /api/analysis/week_over_week` that returns cost change % by key."

Files to change:

1. **`backend/app/api/analysis.py`**
   - Define Pydantic response models (e.g., `WeekOverWeekItem`, `WeekOverWeekResponse`)
   - Add `@router.get("/week_over_week", response_model=WeekOverWeekResponse)` handler
   - Query `timeseries` using `_sum_cost_by_key()` helper for two windows
   - Always filter `bucket_width = '1d'`

2. **`backend/tests/test_ranking_analysis.py`**
   - Add fixture data (insert rows via `db.execute(insert(Timeseries).values(...))`)
   - Add `def test_week_over_week_basic(client, db):` test

3. **`frontend/src/lib/api.ts`**
   - Add TypeScript interface for the response
   - Add `weekOverWeek: () => request<WeekOverWeekResponse>("/analysis/week_over_week")` to `analysisApi`

4. **`frontend/src/pages/AnalysisPage.tsx`**
   - Import `analysisApi`
   - Add `useQuery({ queryKey: ["analysis", "weekOverWeek"], queryFn: analysisApi.weekOverWeek })`
   - Add a new panel/section in the page JSX

**Do not** add the router to `main.py` — the `analysis` router is already
registered with `app.include_router(analysis.router)`.

### Add a New Frontend Tab/Page

**Example**: "Add a `/cost-forecast` page."

1. **`frontend/src/pages/CostForecastPage.tsx`** — create new page component

2. **`frontend/src/App.tsx`** — add route:
   ```tsx
   <Route path="cost-forecast" element={<CostForecastPage />} />
   ```

3. **`frontend/src/components/Layout.tsx`** — add nav link in the sidebar
   (follow existing `<NavLink>` pattern)

4. If it needs new API data: add to `lib/api.ts` and create a hook in `hooks/`

### Add a New Overview Chart

**Example**: "Add a tokens-over-time chart to OverviewPage."

The Overview endpoint (`GET /api/overview`) currently returns `trend` for cost.
To add tokens:

1. **`backend/app/api/overview.py`** — extend `OverviewResponse` with a
   `trend_tokens: list[TrendPoint]` field, add the query

2. **`frontend/src/lib/api.ts`** — add `trend_tokens` to `OverviewResponse`

3. **`frontend/src/pages/OverviewPage.tsx`** — add a second `<EChart>`
   component below the existing one, build option with `data.trend_tokens`

EChart usage pattern:
```tsx
import { EChart } from "@/components/EChart"

// Inside component:
const option = useMemo(() => buildTrendOption(data.trend), [data.trend])
return <EChart option={option} style={{ height: 240 }} />
```

`EChart.tsx` is a thin wrapper that initializes an ECharts instance on a
`<div>` ref and calls `setOption`. It handles resize via `ResizeObserver`.

### Fix a Schema: Add a Column

1. Create migration:
   ```bash
   cd backend && alembic revision --autogenerate -m "add <column> to <table>"
   ```
2. Review generated file — ensure `nullable=True` or a `server_default` for
   existing rows
3. Update `backend/app/models/models.py` ORM class
4. Update Pydantic request/response models in `api/<router>.py`
5. Update frontend TypeScript types in `frontend/src/lib/api.ts`
6. Add test coverage in `backend/tests/`

---

## 10. Design Decision History

This section documents the **why** behind non-obvious architectural choices.
Understanding this prevents well-intentioned refactors that would break
important constraints.

### Why SQLite Instead of PostgreSQL

**Decision**: Use SQLite as the only database.

**Reasoning**:
- Single-user, single-container deployment. Concurrent writes from APScheduler
  threads and FastAPI handlers are low-volume and manageable with SQLite's WAL
  mode if needed
- No separate DB container to manage, no connection pool to configure
- Data volume is small: even with 10 keys × 2 metrics × 2 granularities ×
  500 days × ~20 models = ~400K rows, SQLite handles this trivially
- Volume mount (`-v ./data:/app/data`) gives durability without a managed DB

**What to change if this becomes wrong**: When you need multi-instance
deployments or concurrent write throughput exceeds SQLite capacity, migrate
to PostgreSQL via Alembic (`--sql` flag generates migration SQL to run against
Postgres). The SQLAlchemy layer is already dialect-agnostic except for the
`sqlite_insert().on_conflict_do_update` UPSERT in `ingest.py` (replace with
a `on_conflict_do_update` using PostgreSQL syntax or use a SELECT + INSERT/UPDATE
pattern).

### Why Single Container Instead of docker-compose

**Decision**: Frontend is built into a static bundle and served by the
FastAPI process. No `nginx` container, no `docker-compose`.

**Reasoning**:
- Simpler deployment: one `docker run` command, one volume, one port
- Target users are developers running this locally or on a single VPS
- No load balancing or horizontal scaling requirement

**Trade-off**: Changing the frontend requires rebuilding the Docker image.
In dev mode, Vite runs separately on port 5173 and proxies to FastAPI,
so this doesn't affect the dev experience.

### Why Plaintext API Keys in SQLite

**Decision**: `api_keys.api_key` stores the ZenMux bearer token as plaintext text.

**Reasoning**:
- This is an internal tool — only the person who deploys it accesses the UI
- AES-GCM encryption with a master key was considered early on and
  explicitly cut: it adds complexity without meaningful security benefit
  when the attacker with DB access also has access to the master key or the
  running process environment
- The deployment model (self-hosted, single user) makes the threat model
  equivalent to storing a password in a `.env` file

**What to change if this becomes wrong**: If the tool becomes multi-user
or the database is ever exposed to a separate storage layer, replace
`api_key TEXT` with an encrypted blob and store the encryption key in an
HSM or secret manager. The `ZenMuxClient` already accepts `api_key` as a
constructor argument so the decrypt-and-pass pattern is clean.

### Why No Authentication

**Decision**: No login, no session tokens, no RBAC.

**Reasoning**:
- Same argument as plaintext keys: internal tool, single deployer
- The UI is assumed to be on a private network or protected by host-level
  access controls (VPN, SSH tunnel, firewall)
- Adding auth significantly increases complexity for zero security benefit
  in the intended deployment context

**What to change if needed**: Add FastAPI middleware that checks a
`Authorization: Bearer <INSIGHT_UI_TOKEN>` header, where `INSIGHT_UI_TOKEN`
is set as an env var. The frontend would store the token in `localStorage`
and inject it on every `fetch()` call.

### Why Web UI Key Management (Scheme Z) Instead of env vars or JSON file

**Decision**: API keys are managed via a CRUD UI backed by the database.
They are not stored in env vars or a `keys.json` config file.

**Alternatives considered**:
- **Scheme X** (env vars): `INSIGHT_KEYS_0=...`, `INSIGHT_KEYS_1=...` —
  requires container restart on every key change, ugly for many keys
- **Scheme Y** (`keys.json` volume mount): external file management,
  requires restart or polling to pick up changes, file parsing errors
  could crash the app
- **Scheme Z** (DB + Web UI): live CRUD, no restart, consistent data model

**Why Z won**: Keys are core business data. Treating them as config is an
abstraction mismatch. The DB is already the source of truth for usage data;
keeping keys there creates one source of truth.

### Why APScheduler in the Same Process Instead of a Separate Worker

**Decision**: APScheduler runs as a `BackgroundScheduler` (daemon threads)
inside the FastAPI/uvicorn process.

**Reasoning**:
- Keeps the single-container model: no Redis, no Celery worker container,
  no message queue
- Collection jobs are infrequent (once daily, once weekly) and I/O-bound
  (HTTP + SQLite writes). Thread overhead is negligible
- APScheduler `BackgroundScheduler` is appropriate for "run this at a cron
  time" workloads

**Limitation**: If uvicorn restarts (e.g., during a hot-reload in dev),
in-progress collection jobs are lost. This is acceptable — they will retry
at the next scheduled time or via manual refresh.

### Why `ingest_batch` Is Synchronous (Not Async)

**Decision**: All collector code uses synchronous `httpx.Client` and blocking
SQLAlchemy sessions.

**Reasoning**:
- APScheduler `BackgroundScheduler` runs jobs in daemon threads, not an
  asyncio event loop. Mixing sync `httpx` in threads and async FastAPI
  handlers is cleaner than trying to use `asyncio.run()` or `asyncio.get_event_loop()`
  in a background thread
- The collection jobs are I/O-bound but not latency-sensitive; sleeping
  1s between requests is intentional rate-limiting

**What to change if needed**: If you want async collection, switch to
APScheduler's `AsyncScheduler` (APScheduler 4.x) and rewrite `ingest.py`
with `httpx.AsyncClient`. The rest of the backend already uses async handlers.

---

## Quick Reference

### File to Touch for Common Changes

| Change | Primary files |
|--------|--------------|
| New API endpoint | `backend/app/api/<module>.py` + `backend/app/main.py` (register router if new file) |
| New DB column | `models/models.py` + new `alembic/versions/` migration |
| Change collection logic | `collector/ingest.py` + `collector/scheduler.py` |
| New frontend page | `src/pages/<Name>Page.tsx` + `src/App.tsx` + `src/components/Layout.tsx` |
| New chart | `src/pages/<Page>.tsx` using `EChart` component |
| New API call from frontend | `src/lib/api.ts` (type + fetch) + `src/hooks/use<Feature>.ts` |
| Change env var | `backend/app/config.py` + `backend/.env.example` + this AGENTS.md §8 |
| New shadcn component | `cd frontend && pnpm dlx shadcn@latest add <name>` |

### Key Invariants (Never Violate)

1. All cost/token aggregations filter `bucket_width = '1d'` (no double-counting)
2. `api_keys.api_key` is never returned in HTTP responses (`KeyResponse` omits it)
3. New migrations must be backward-compatible (nullable fields or defaults)
4. `ingest_batch()` always writes one `fetch_log` row per call (success or error)
5. ZenMux API calls must use the exponential backoff from `ZenMuxClient`
6. `PRAGMA foreign_keys=ON` is set at connection time — cascade deletes work
