# HBentory

Sistema de gestion de inventario por sucursales basado en microservicios y consultas en lenguaje natural mediante un agente de IA.

- **PostgreSQL:** almacena solo `roles`, `branches`, `users` y `stock` (`branch_id`, `product_id`, `quantity`).
- **External Product API:** fuente unica de verdad (solo lectura) para el catalogo de productos (SKU, nombre, descripcion, categoria, marca y precio).

## Arquitectura

- **PostgreSQL** (`127.0.0.1:5432`, [`compose.yml`](compose.yml)): base relacional de inventario, usuarios, roles y sucursales.
- **External Product API** (`http://127.0.0.1:5001`, [`hbntory-products-api/`](hbntory-products-api/README.md)): catalogo REST de solo lectura.
- **MCP Toolbox for Databases** (`http://127.0.0.1:5000`, [`tools.yaml`](tools.yaml)): consultas SQL parametrizadas de solo lectura sobre `stock` y `branches`.
- **Product MCP Server** (`http://127.0.0.1:8100/mcp`, [`product_mcp.py`](src/hbentory/product_mcp_server/product_mcp.py)): servidor FastMCP HTTP sobre la External Product API.
- **Backoffice Service** (`http://127.0.0.1:8000`, [`backoffice/app.py`](src/hbentory/backoffice/app.py)): API FastAPI + UI administrativa con JWT, Argon2id y RBAC (`admin` / `common`).
- **AI Query Service** (`http://127.0.0.1:8001`, [`ai_service/app.py`](src/hbentory/ai_service/app.py)): FastAPI + Google ADK (`POST /chat`) conectado a ambos MCP.
- **Client Web** (`http://127.0.0.1:8002`, [`client_web/app.py`](src/hbentory/client_web/app.py)): chat web publico y proxy (`POST /api/chat`) hacia `ai_service`.

Mas detalle en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Configuracion

Prerrequisitos: `Python >= 3.11`, `uv`, `Docker` y `Docker Compose`.

```bash
uv sync
cp .env.example .env
```

Variables en `.env` (ver [`.env.example`](.env.example)):

- **Requeridas:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET_KEY`, `PRODUCT_API_URL` (`http://127.0.0.1:5001`), `GOOGLE_API_KEY`, `TOOLBOX_URL` (`http://127.0.0.1:5000`), `MCP_URL` (`http://127.0.0.1:8100/mcp`), `AI_SERVICE_URL` (`http://127.0.0.1:8001`).
- **Opcionales:** `ADMIN_PASSWORD` (`admin_secret_123`), `COMMON_PASSWORD` (`common_secret_123`), `DATABASE_URL`, `PRODUCT_API_TIMEOUT` (`5.0`).

## Ejecucion

Levanta cada servicio en una terminal desde la raiz del repo, en este orden:

1. **PostgreSQL** e inicializacion de tablas y datos seed (solo la primera vez):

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

## Uso Rapido

- **Backoffice:** `http://127.0.0.1:8000/` (Swagger en `/docs`).
  - `admin_user` / `admin_secret_123` (`admin`): gestiona usuarios `common`, consulta sucursales y catalogo; no opera stock (`403`).
  - `common_norte` y `common_centro` / `common_secret_123` (`common`): consultan catalogo y operan stock (`add` / `remove`) solo en su sucursal asignada.
- **Client Web (publico):** `http://127.0.0.1:8002/`. Envia consultas a `POST /api/chat` con `{"query": "..."}` (y `session_id` opcional en memoria).
  - Ejemplos: *"Dame el detalle del producto HB-LAP-1001"*, *"Que productos hay disponibles en Sucursal Norte?"*, *"En que sucursales hay stock de HB-MSE-4201?"*.

## Pruebas

```bash
# Suite automatizada (33 tests)
uv run python -m unittest discover -s src/hbentory -p "test_*.py" -v

# Prueba manual contra Product MCP Server vivo
uv run python -m hbentory.product_mcp_server.tests

# Smoke test de External Product API
python3 hbntory-products-api/scripts/smoke_test.py http://127.0.0.1:5001
```

Verificacion rapida del chat E2E:

```bash
curl -sS -X POST http://127.0.0.1:8002/api/chat -H "Content-Type: application/json" -d '{"query":"Que productos hay disponibles en Sucursal Norte?"}'
```

## Limitaciones Conocidas

- Sin streaming: `POST /api/chat` es sincrono (timeout `60s`).
- Sesiones e historial solo en memoria (`InMemorySessionService` y navegador); no persisten al recargar ni al reiniciar.
- El modelo `gemini-3.5-flash-lite` en capa gratuita puede devolver `429`, expuesto como `503`.
- Backoffice sin TLS, sin creacion de nuevos `admin` y sin paginacion en UI.
