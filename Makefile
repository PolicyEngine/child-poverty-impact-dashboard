.PHONY: install install-python install-frontend dev dev-frontend test format clean

# Install all dependencies
install: install-python install-frontend

# Install the Python environment for tests/ and scripts/ only
install-python:
	uv venv
	. .venv/bin/activate && uv pip install -e ".[dev]"

# Install frontend only
install-frontend:
	cd frontend && bun install

# Run the frontend (statewide and household results need
# NEXT_PUBLIC_MODAL_CPID_URL in frontend/.env.local)
dev: dev-frontend

dev-frontend:
	cd frontend && bun run dev

# Run tests
test:
	. .venv/bin/activate && pytest tests/

# Format code
format:
	. .venv/bin/activate && black .
	. .venv/bin/activate && isort .
	. .venv/bin/activate && ruff check --fix .
	cd frontend && bun run lint --fix || true

# Clean build artifacts
clean:
	rm -rf .venv
	rm -rf frontend/node_modules
	rm -rf frontend/.next
	rm -rf __pycache__ */__pycache__ */*/__pycache__
	rm -rf *.egg-info
	rm -rf .pytest_cache
	rm -rf .ruff_cache
