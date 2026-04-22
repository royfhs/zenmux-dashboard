.PHONY: dev setup test build docker reset-db lint

# Start both dev servers (backend + frontend)
dev:
	@./scripts/dev.sh

# Install all dependencies and run migrations
setup:
	@./scripts/setup.sh

# Run backend + frontend tests
test:
	@echo "=== Backend tests ==="
	@cd backend && (command -v uv && uv run pytest || pytest)
	@echo ""
	@echo "=== Frontend lint ==="
	@cd frontend && (command -v pnpm && pnpm lint || npm run lint)

# Build frontend for production
build:
	@echo "Building frontend..."
	@cd frontend && (command -v pnpm && pnpm build || npm run build)
	@echo "Copying frontend dist to backend static..."
	@mkdir -p backend/app/static
	@cp -r frontend/dist/. backend/app/static/

# Build Docker image
docker:
	@docker build -t zenmux-insight:local .

# Reset development database (destructive!)
reset-db:
	@./scripts/reset-db.sh

# Lint backend (ruff if available, otherwise nothing)
lint:
	@echo "=== Frontend lint ==="
	@cd frontend && (command -v pnpm && pnpm lint || npm run lint)
