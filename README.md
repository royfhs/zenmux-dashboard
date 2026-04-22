# ZenMux Insight

基于 [ZenMux](https://zenmux.ai) Management API 的多 Key 用量可视化 Dashboard。内部审计 / 管理小工具。

---

## 🚀 最简易的上手方式：让 Claude Code 带你跑

**三步到 Dashboard 可用**。除了贴一段话和回答几个问题，你不需要懂 Docker / Python / Node 任何一样。

### 第 1 步：下载代码

```bash
git clone https://github.com/royfhs/zenmux-dashboard.git
cd zenmux-insight
```

### 第 2 步：在仓库目录下打开 [Claude Code](https://claude.com/product/claude-code)，把下面这段整段发给它

<details>
<summary>👉 点开复制这段提示词</summary>

> 我想在这台机器上部署 ZenMux Insight。请按以下步骤带我走完：
>
> 1. 先读项目根目录的 `AGENTS.md`，掌握整个项目的心智模型
> 2. 再读 `docs/DEPLOY.md`，理解两条部署路径
> 3. 问我要不要用 Docker（推荐）。如果我不确定，帮我检查本机有没有 Docker，没有就走原生部署路径
> 4. 问我 Dashboard 监听的端口（默认 8000，如有占用换一个）
> 5. 问我数据目录放哪儿（默认仓库下的 `./data`）
> 6. 按我的选择执行构建 + 启动，过程中遇到错误主动诊断修复
> 7. 启动成功后告诉我访问地址，并引导我去 `/settings/keys` 加第一个 ZenMux Management API Key
> 8. 加完 Key 后帮我触发一次全量回填，在 Overview 页看到真实数据为止

</details>

### 第 3 步：按 Claude Code 的提问回答

它会问你：用 Docker 吗？监听哪个端口？数据放哪里？回答完它自己跑完剩下的全部步骤。

> 💡 **ZenMux Management API Key** 去哪拿：登录 [zenmux.ai](https://zenmux.ai) → Account / Settings → Management API Keys → 生成一个新的。粘到 `/settings/keys` 页面里。这个 key 只用于读你账户的用量数据，不会产生费用。

---

> **给深度工程师 / AI 编程 Agent**：读 [AGENTS.md](./AGENTS.md) 掌握完整心智模型（架构、数据模型、ZenMux API 约束、已知陷阱、设计决策历史），读 [docs/DEPLOY.md](./docs/DEPLOY.md) 看详细部署步骤。下面是手动安装的参考命令。

---

## Tech Stack

- Backend: Python + FastAPI + SQLAlchemy + APScheduler
- Frontend: React + Vite + Tailwind + shadcn/ui + ECharts + TanStack Query
- DB: SQLite
- 交付: 从源码构建 Docker 镜像（或原生部署）

## 手动快速开始（不走 Claude Code）

```bash
# 1. 安装依赖（创建 DB、安装 Python + Node 包）
./scripts/setup.sh

# 2. 启动开发服务器（backend + frontend）
./scripts/dev.sh
```

或使用 Makefile：

```bash
make setup   # 安装依赖
make dev     # 启动开发服务器
make test    # 运行测试
make build   # 构建前端 → 生成 backend/app/static/
make docker  # 构建 Docker 镜像
```

## 本地开发（手动）

```bash
# backend
cd backend
uv sync                          # 安装依赖（或 pip install -e ".[dev]"）
alembic upgrade head             # 初始化数据库
uvicorn app.main:app --reload    # 启动服务 (http://localhost:8000)

# 运行测试
pytest

# frontend
cd frontend
pnpm install
pnpm dev
```

## 环境变量

所有变量均可选，带默认值。复制对应 `.env.example` 到 `.env` 后按需修改。

### Backend（`backend/.env.example` → `backend/.env`）

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `INSIGHT_DB_PATH` | `data/insight.db` | SQLite 数据库路径 |
| `INSIGHT_ZENMUX_API_BASE_URL` | `https://zenmux.ai/api/v1/management` | ZenMux API 基础 URL |
| `INSIGHT_ZENMUX_VERIFY_SSL` | `true` | 是否验证 SSL 证书 |
| `INSIGHT_LOG_LEVEL` | `INFO` | 日志级别（DEBUG/INFO/WARNING/ERROR）|
| `INSIGHT_TZ` | `UTC` | 调度器时区 |
| `INSIGHT_DAILY_CRON_HOUR` | `1` | 每日增量采集的小时数（UTC）|
| `INSIGHT_DAILY_CRON_MINUTE` | `0` | 每日增量采集的分钟数 |
| `INSIGHT_WEEKLY_CRON_HOUR` | `2` | 每周增量采集的小时数（UTC，周一）|
| `INSIGHT_WEEKLY_CRON_MINUTE` | `0` | 每周增量采集的分钟数 |
| `INSIGHT_HISTORY_START` | `2025-09-29` | 回填历史数据的起始日期 |
| `INSIGHT_BATCH_SIZE` | `60` | 每批次最大 bucket 数 |
| `INSIGHT_ANOMALY_THRESHOLD` | `1.5` | 异常告警倍数阈值 |
| `INSIGHT_ANOMALY_DAYS` | `7` | 异常告警默认比较窗口（天数）|

### Frontend（`frontend/.env.example` → `frontend/.env`）

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `VITE_API_BASE` | `/api` | API 基础路径 |
| `VITE_BACKEND_PORT` | `8000` | dev 模式下 Vite 代理到的 backend 端口 |
| `VITE_PORT` | `5173` | frontend dev server 监听端口 |

## API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查（DB 连通 + 版本号）|
| GET | `/api/fetch-log` | 最近采集日志 |
| GET | `/api/keys` | 列出所有 Key（脱敏）|
| POST | `/api/keys` | 添加 Key |
| PATCH | `/api/keys/{id}` | 修改 label / 预算 / active 状态 |
| DELETE | `/api/keys/{id}` | 删除 Key（级联删除相关数据）|
| POST | `/api/refresh` | 手动触发采集刷新 |
| GET | `/api/overview` | 全局汇总（总花费、趋势、Top Keys）|
| GET | `/api/keys/{id}/trend` | 单 Key 趋势 |
| GET | `/api/keys/{id}/models` | 单 Key Top-N 模型堆叠 |
| GET | `/api/ranking` | 多 Key 消耗排名 |
| GET | `/api/analysis/anomalies` | 花费异常告警 |
| GET | `/api/analysis/cost_per_token` | 效率榜（$/1K tokens）|
| GET | `/api/analysis/dormant` | 指定周期内零使用的 Key |
| GET | `/api/analysis/model_switch` | Top-model 切换时间线 |
| GET | `/api/analysis/top_days` | 每 Key 消耗最大的 Top-N 日 |
| GET | `/api/analysis/budget` | 本周/本月消耗 vs 预算 |

## 部署

本仓库**不发布预构建 Docker 镜像到 Docker Hub**，所有部署都是基于源码。两条路径任选其一，详细步骤见 [docs/DEPLOY.md](./docs/DEPLOY.md)。

### Path A — Docker（从源码构建镜像）

```bash
# 构建 + 启动（推荐：compose 默认 build: .）
docker-compose up -d --build

# 或手工
docker build -t zenmux-insight:local .
docker run -d -p 8000:8000 -v $(pwd)/data:/app/data zenmux-insight:local
```

> ⚠️ **必须挂 volume**：`-v .../data:/app/data`，否则重启丢数据。

启动后访问 `http://localhost:8000`，前往 `/settings/keys` 添加 ZenMux API Key。

### Path B — 原生部署（不用 Docker）

构建前端 + 装后端 + 跑 uvicorn（可挂 systemd）：

```bash
# 1. 构建前端
cd frontend && pnpm install --frozen-lockfile && pnpm build && cd ..
mkdir -p backend/app/static && cp -r frontend/dist/* backend/app/static/

# 2. 装后端依赖 + 初始化 DB
cd backend
python3.12 -m venv ../.venv && source ../.venv/bin/activate   # 或 conda
pip install -e .
alembic upgrade head

# 3. 启动
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

systemd service 文件、反向代理、升级步骤、故障排查等见 [docs/DEPLOY.md](./docs/DEPLOY.md)。

### 可选：发布自己的 Docker Hub 镜像

仓库自带 `.github/workflows/docker-publish.yml`，fork 后配置 `DOCKERHUB_USERNAME` + `DOCKERHUB_TOKEN` secrets，打 tag 即自动构建推送。详见 [docs/DEPLOY.md 最后一节](./docs/DEPLOY.md#可选发布自己的-docker-hub-镜像)。

## License

Private. Internal tool.
