# ZenMux Insight 部署指南

两条交付路径，任选其一：

- **Path A — Docker**：从源码构建 Docker 镜像，用 `docker run` 或 `docker-compose` 启动。单容器自包含，最省心。
- **Path B — 原生部署**：不使用 Docker，直接把后端 + 前端构建产物部署到目标机器。适合已有 Python 运行环境、不想引入 Docker 的场景。

本仓库**不发布预构建的 Docker 镜像到 Docker Hub**。两条路径都是基于源码。

---

## 系统要求

### 通用

- 磁盘：镜像 ~300 MB / 数据 DB 随用量增长，初期 < 100 MB
- 网络：部署机需能访问 `https://zenmux.ai`（或配置代理）
- 端口：默认 `8000`（后端 + 前端静态资源同端口）

### Path A — Docker

- Docker ≥ 24.0
- Docker Compose v2（可选）

### Path B — 原生部署

- Python 3.12+
- Node 20+（仅构建前端时需要，运行时不需要）
- pnpm 10+（仅构建前端时需要）

---

## Path A — Docker 部署（从源码构建镜像）

### A.1 克隆仓库

```bash
git clone https://github.com/royfhs/zenmux-dashboard.git
cd zenmux-insight
```

### A.2 构建镜像

```bash
docker build -t zenmux-insight:local .
```

构建过程（multi-stage Dockerfile）：
1. **frontend-builder**（node:20-alpine）：`pnpm install --frozen-lockfile && pnpm build` → 产出 `frontend/dist`
2. **backend**（python:3.12-slim）：`pip install -e .` 安装后端包，复制前端 `dist/` 到 `backend/app/static/`，由 FastAPI `StaticFiles` 托管

构建产物：
- 单镜像 `zenmux-insight:local`（约 300 MB）
- 入口：`docker-entrypoint.sh` → `alembic upgrade head` → `uvicorn`
- 暴露：`8000`
- Volume：`/app/data`（SQLite DB 所在）

### A.3 运行（docker run）

```bash
mkdir -p ./data
docker run -d \
  --name zenmux-insight \
  -p 8000:8000 \
  -v "$(pwd)/data:/app/data" \
  -e INSIGHT_LOG_LEVEL=INFO \
  -e TZ=Asia/Shanghai \
  zenmux-insight:local
```

> ⚠️ **必须挂 volume**：`-v .../data:/app/data`。没挂的话容器重启会丢掉所有 API Key 配置和历史采集数据。

启动后：
- 访问 `http://<host>:8000`
- 首次使用前往 `/settings/keys` 添加 ZenMux Management API Key
- 加完 key 后点 Overview 页的 Refresh All 触发首次回填

### A.4 运行（docker-compose，推荐）

仓库根目录自带 `docker-compose.yml`，默认使用 `build: .` 本地构建：

```bash
# 构建并启动（后台）
docker-compose up -d --build

# 查看日志
docker-compose logs -f

# 停止
docker-compose down

# 停止并删除 volume（会丢数据，慎用）
docker-compose down -v
```

### A.5 升级

```bash
cd zenmux-insight
git pull
docker-compose up -d --build
```

DB migration（Alembic）在容器启动时自动跑，schema 变更无需手动处理。

### A.6 故障排查

**容器起不来，日志报 alembic 错**
- 通常是 DB 文件权限。确认 volume 目录（`./data`）可写。

**添加 Key 后采集一直失败**
- 查看 `/api/health` 和 `/health` 页面的 fetch_log 表
- 若看到 `SSL: UNEXPECTED_EOF_WHILE_READING`：部署环境有 TLS 劫持代理（如 Clash、Burp），设 `-e INSIGHT_ZENMUX_VERIFY_SSL=false`。仅推荐在受信任的本地环境使用
- 若看到 DNS 相关错误：检查容器出网。跑 `docker exec zenmux-insight curl -sI https://zenmux.ai` 验证

**需要用代理**
- 加 `-e HTTPS_PROXY=http://proxy:port -e HTTP_PROXY=http://proxy:port`

---

## Path B — 原生部署（不使用 Docker）

### B.1 克隆 + 构建前端

```bash
git clone https://github.com/royfhs/zenmux-dashboard.git
cd zenmux-insight

# 构建前端（产出 frontend/dist/）
cd frontend
pnpm install --frozen-lockfile
pnpm build
cd ..

# 把前端产物塞到后端 static 目录（FastAPI 会托管）
mkdir -p backend/app/static
cp -r frontend/dist/* backend/app/static/
```

### B.2 装后端依赖

推荐用 conda 或 venv 隔离环境：

```bash
# 方式 1：conda
conda create -n zenmux-insight python=3.12 -y
conda activate zenmux-insight

# 方式 2：venv
python3.12 -m venv .venv
source .venv/bin/activate

# 装依赖
cd backend
pip install -e .
```

### B.3 初始化 DB

```bash
# 在 backend 目录下
alembic upgrade head
```

默认 DB 路径：`backend/data/insight.db`。可通过 `INSIGHT_DB_PATH` 环境变量覆盖。

### B.4 启动服务

#### 简易启动（调试用）

```bash
# 在 backend 目录下，环境已激活
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

访问 `http://<host>:8000`，和 Docker 方式一样：`/settings/keys` 加 Key，点 Refresh 触发回填。

#### systemd 服务（Linux 长期运行，推荐）

新建 `/etc/systemd/system/zenmux-insight.service`：

```ini
[Unit]
Description=ZenMux Insight
After=network.target

[Service]
Type=simple
User=zenmux
WorkingDirectory=/opt/zenmux-insight/backend
Environment="PATH=/opt/zenmux-insight/.venv/bin"
Environment="INSIGHT_LOG_LEVEL=INFO"
Environment="INSIGHT_DB_PATH=/opt/zenmux-insight/data/insight.db"
Environment="TZ=Asia/Shanghai"
ExecStart=/opt/zenmux-insight/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
# 创建用户和数据目录
sudo useradd -r -s /bin/false zenmux
sudo mkdir -p /opt/zenmux-insight/data
sudo chown -R zenmux:zenmux /opt/zenmux-insight/data

sudo systemctl daemon-reload
sudo systemctl enable --now zenmux-insight
sudo systemctl status zenmux-insight
sudo journalctl -u zenmux-insight -f
```

#### macOS launchd（可选）

新建 `~/Library/LaunchAgents/ai.zenmux.insight.plist`，模板类似 systemd 版本，使用 `ProgramArguments` 启动 uvicorn。需要时参考 macOS 官方文档。

#### 反向代理（可选）

前面加 Nginx / Caddy 接管 TLS 和域名：

```nginx
# Nginx 片段
server {
    listen 443 ssl;
    server_name insight.example.com;
    # ... ssl_certificate ...
    
    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

### B.5 升级

```bash
cd /opt/zenmux-insight
git pull

# 重建前端
cd frontend
pnpm install --frozen-lockfile
pnpm build
cp -r dist/* ../backend/app/static/

# 更新后端依赖 + migration
cd ../backend
source ../.venv/bin/activate
pip install -e .
alembic upgrade head

# 重启服务
sudo systemctl restart zenmux-insight
```

### B.6 故障排查

**启动时报 module not found**
- 确认激活了正确的 venv / conda 环境
- `pip install -e .` 在 `backend/` 目录下执行

**前端页面 404**
- 检查 `backend/app/static/index.html` 是否存在
- 若不存在，重跑 B.1 最后两步（构建前端并 copy 到 static）

**SSL / 代理问题**
- 同 Path A 的 A.6
- 设 `export INSIGHT_ZENMUX_VERIFY_SSL=false` 或 `export HTTPS_PROXY=...` 后重启服务

---

## 环境变量（两条路径通用）

详见 [README.md 环境变量章节](../README.md#环境变量)。

**最常用的几个**：

| 变量 | 默认值 | 何时需要改 |
|------|--------|-----------|
| `INSIGHT_DB_PATH` | `data/insight.db`（native）/ `/app/data/insight.db`（docker）| 自定义 DB 位置 |
| `INSIGHT_LOG_LEVEL` | `INFO` | 调 `DEBUG` 排查问题 |
| `INSIGHT_TZ` | `UTC` | 调度器时区，一般保持 UTC |
| `TZ` | `UTC` | 容器/系统时区，影响日志时间戳显示 |
| `INSIGHT_ZENMUX_VERIFY_SSL` | `true` | 本地开发走 TLS 劫持代理时置 `false` |
| `INSIGHT_HISTORY_START` | `2025-09-29` | 全局回填起点（ZenMux API 支持的最早日期）|

---

## 数据备份

无论哪种部署方式，只需备份 **SQLite 数据库文件** 即可保留所有 Key 配置和历史采集数据：

- **Docker**：`./data/insight.db`（volume 挂载点）
- **Native**：`INSIGHT_DB_PATH` 指向的文件（默认 `backend/data/insight.db`）

备份建议：
```bash
# 简单备份
cp /path/to/insight.db /backup/insight.db.$(date +%Y%m%d)

# 或用 SQLite 原生在线备份（服务运行时也安全）
sqlite3 /path/to/insight.db ".backup /backup/insight.db.$(date +%Y%m%d)"
```

恢复：停服 → 覆盖 DB 文件 → 起服。

---

## 可选：发布自己的 Docker Hub 镜像

如果你 fork 了这个项目并想发布到自己的 Docker Hub：

1. 到 Docker Hub 创建 repo（如 `myusername/zenmux-insight`）
2. 生成 Access Token：Account Settings → Security → New Access Token
3. 到 fork 的 GitHub 仓库 Settings → Secrets and variables → Actions，添加两个 secret：
   - `DOCKERHUB_USERNAME` = 你的 Docker Hub 用户名
   - `DOCKERHUB_TOKEN` = 上一步的 token
4. 修改 `.github/workflows/docker-publish.yml` 中的镜像名（把 `royfhs/zenmux-dashboard` 改成你的）
5. 打 tag 触发首次发布：
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

GitHub Actions 自动构建 `linux/amd64` + `linux/arm64` 双架构镜像并推送。之后每次打 tag 都会自动发布。

本仓库本身**不发布官方 Docker Hub 镜像**——从源码构建是默认路径。
