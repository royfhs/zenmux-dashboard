# Stage 1: Build frontend
FROM node:20-alpine AS frontend-builder

RUN npm install -g pnpm@10

WORKDIR /build
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY frontend/ ./
RUN pnpm build

# Stage 2: Backend runtime
FROM python:3.12-slim

WORKDIR /app/backend

# Install Python package and its dependencies
COPY backend/pyproject.toml ./
COPY backend/app ./app
RUN pip install --no-cache-dir -e .

# Copy Alembic migration files
COPY backend/alembic ./alembic
COPY backend/alembic.ini ./

# Copy frontend build into static/ (served by FastAPI)
COPY --from=frontend-builder /build/dist ./app/static/

# Entrypoint: runs alembic upgrade head then starts uvicorn
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

# DB lives on a volume so it survives restarts
ENV INSIGHT_DB_PATH=/app/data/insight.db
VOLUME /app/data

EXPOSE 8000
ENTRYPOINT ["/docker-entrypoint.sh"]
