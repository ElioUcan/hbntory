# HBentory

Microservices-based branch inventory management system with natural-language queries powered by an AI agent.

- **PostgreSQL:** stores only `roles`, `branches`, `users`, and `stock` (`branch_id`, `product_id`, `quantity`).
- **External Product API:** single source of truth (read-only) for the product catalog (SKU, name, description, category, brand, and price).

## Architecture

- **PostgreSQL** (`127.0.0.1:5432`, [`compose.yml`](compose.yml)): relational database for inventory, users, roles, and branches.
- **External Product API** (`http://127.0.0.1:5001`, [`hbntory-products-api/`](hbntory-products-api/README.md)): read-only REST product catalog.
- **MCP Toolbox for Databases** (`http://127.0.0.1:5000`, [`tools.yaml`](tools.yaml)): parameterized read-only SQL queries over `stock` and `branches`.
- **Product MCP Server** (`http://127.0.0.1:8100/mcp`, [`product_mcp.py`](src/hbentory/product_mcp_server/product_mcp.py)): FastMCP HTTP server wrapping the External Product API.
- **Backoffice Service** (`http://127.0.0.1:8000`, [`backoffice/app.py`](src/hbentory/backoffice/app.py)): FastAPI API + admin UI with JWT, Argon2id, and RBAC (`admin` / `common`).
- **AI Query Service** (`http://127.0.0.1:8001`, [`ai_service/app.py`](src/hbentory/ai_service/app.py)): FastAPI + Google ADK (`POST /chat`) connected to both MCP servers.
- **Client Web** (`http://127.0.0.1:8002`, [`client_web/app.py`](src/hbentory/client_web/app.py)): public web chat and proxy (`POST /api/chat`) to `ai_service`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for more details.

## Setup

Prerequisites: `Python >= 3.11`, `uv`, `Docker`, and `Docker Compose`.

```bash
uv sync
cp .env.example .env
```

Environment variables in `.env` (see [`.env.example`](.env.example)):

- **Required:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET_KEY`, `PRODUCT_API_URL` (`http://127.0.0.1:5001`), `GOOGLE_API_KEY`, `TOOLBOX_URL` (`http://127.0.0.1:5000`), `MCP_URL` (`http://127.0.0.1:8100/mcp`), `AI_SERVICE_URL` (`http://127.0.0.1:8001`).
- **Optional:** `ADMIN_PASSWORD` (`admin_secret_123`), `COMMON_PASSWORD` (`common_secret_123`), `DATABASE_URL`, `PRODUCT_API_TIMEOUT` (`5.0`).

## Running the Services

Start each service in its own terminal from the repository root, in this order:

1. **PostgreSQL** and initial schema/seed data (first run only):

   ```bash
   docker compose up -d --wait db
   uv run python -m hbentory.backoffice.seed
   ```

2. **External Product API**:

   ```bash
   docker compose -f hbntory-products-api/docker-compose.yml up -d --build
   ```

3. **MCP Toolbox for Databases**:

   ```bash
   docker run --rm --network host --env-file .env -v "$(pwd)/tools.yaml:/app/tools.yaml:ro" us-central1-docker.pkg.dev/database-toolbox/toolbox/toolbox:latest --tools-file /app/tools.yaml --address 127.0.0.1 --port 5000 --allowed-hosts 127.0.0.1:5000,localhost:5000 --allowed-origins http://127.0.0.1:5000,http://localhost:5000
   ```

4. **Product MCP Server**:

   ```bash
   uv run python -m hbentory.product_mcp_server.product_mcp
   ```

5. **Backoffice Service**:

   ```bash
   uv run uvicorn hbentory.backoffice.app:app --host 127.0.0.1 --port 8000
   ```

6. **AI Query Service**:

   ```bash
   uv run uvicorn hbentory.ai_service.app:app --host 127.0.0.1 --port 8001
   ```

7. **Client Web**:

   ```bash
   uv run uvicorn hbentory.client_web.app:app --host 127.0.0.1 --port 8002
   ```

## Quick Usage

- **Backoffice:** `http://127.0.0.1:8000/` (Swagger UI at `/docs`).
  - `admin_user` / `admin_secret_123` (`admin`): manages `common` users, views branches and catalog; cannot operate stock (`403`).
  - `common_norte` and `common_centro` / `common_secret_123` (`common`): view catalog and update stock (`add` / `remove`) only for their assigned branch.
- **Client Web (public):** `http://127.0.0.1:8002/`. Sends queries to `POST /api/chat` with `{"query": "..."}` (and optional in-memory `session_id`).
  - Examples: *"Give me the details for product HB-LAP-1001"*, *"What products are available in Sucursal Norte?"*, *"Which branches have stock of HB-MSE-4201?"*.

## Testing

```bash
# Automated test suite (33 tests)
uv run python -m unittest discover -s src/hbentory -p "test_*.py" -v

# Manual test against a live Product MCP Server
uv run python -m hbentory.product_mcp_server.tests

# External Product API smoke test
python3 hbntory-products-api/scripts/smoke_test.py http://127.0.0.1:5001
```

Quick E2E chat check:

```bash
curl -sS -X POST http://127.0.0.1:8002/api/chat -H "Content-Type: application/json" -d '{"query":"What products are available in Sucursal Norte?"}'
```

## Known Limitations

- No streaming: `POST /api/chat` is synchronous (`60s` timeout).
- Sessions and history are in-memory only (`InMemorySessionService` and browser memory); they do not persist across page reloads or service restarts.
- The `gemini-3.5-flash-lite` model on the free tier may return `429`, which is surfaced as `503`.
- Backoffice has no TLS, no creation of additional `admin` users, and no client-side pagination in the UI.
