# HBentory - System Architecture

High-level architecture document for **HBentory**, a microservices-based system for branch inventory management and natural-language queries powered by AI agents.

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    subgraph Users["Users"]
        AnonUser["Anonymous User\n(Browser)"]
        StaffUser["Internal User / Admin\n(Browser)"]
    end

    subgraph Frontend["Web Interfaces"]
        ClientUI["Client Web Interface\n(HTML / CSS / JS)"]
        BackofficeUI["Backoffice UI\n(HTML / CSS / JS)"]
    end

    subgraph Backend["Backend Microservices (Python + uv)"]
        AIService["AI Query Service\n(FastAPI + Google ADK)"]
        MCPServer["Product MCP Server\n(FastMCP)"]
        BackofficeAPI["Backoffice Service\n(FastAPI + SQLAlchemy + RBAC)"]
    end

    subgraph DataAndExternal["Data and External Services"]
        Postgres[("Relational Database\n(PostgreSQL)")]
        ExtProductAPI["External Product API\n(Docker Container - Read-Only)"]
    end

    AnonUser -->|"HTTP / Browser"| ClientUI
    StaffUser -->|"HTTP / Browser"| BackofficeUI

    ClientUI -->|"REST (HTTP POST / JSON)"| AIService
    BackofficeUI -->|"REST (HTTP / JSON + Auth)"| BackofficeAPI

    AIService -->|"MCP over HTTP (Streamable HTTP / SSE)"| MCPServer
    AIService -->|"Internal REST (HTTP GET / JSON)"| BackofficeAPI

    MCPServer -->|"HTTP REST (Read-Only)"| ExtProductAPI
    BackofficeAPI -->|"SQL / TCP (SQLAlchemy ORM)"| Postgres
```

---

## 2. System Architecture Definition

### 2.1 Services and Components

| Component | Main Technology | Responsibility |
| :--- | :--- | :--- |
| **Client Web Interface** | HTML5, CSS3, JavaScript | Lightweight search/chat-style interface enabling anonymous users to ask natural-language questions about products and stock availability. |
| **AI Query Service** | Python 3.11+, FastAPI, Google ADK | Independent backend service hosting one or more AI agents. Interprets user intent, orchestrates MCP tool calls (products), and queries branch stock to build a coherent response. |
| **Product MCP Server** | Python 3.11+, FastMCP | Team-implemented MCP server acting as a bridge between the AI agent and the External Product API, exposing catalog lookup capabilities as standardized tools. |
| **External Product API** | External Docker container (REST) | Read-only source of truth for product catalog data. Not modifiable by the team. |
| **Backoffice Service** | Python 3.11+, FastAPI, SQLAlchemy | Authenticated internal application with role-based access control (RBAC). Manages users, branches, and stock quantities; also exposes a read-only internal endpoint to query stock levels. |
| **Relational Database** | PostgreSQL | Local relational persistence for users, roles, branches, and per-branch stock. |

### 2.2 Inter-Service Communication

- **Client Web Interface <-> AI Query Service:** Synchronous communication over **HTTP REST** (`POST /api/query` with JSON payload). The client sends the plain-text question and receives the agent-generated answer.
- **AI Query Service <-> Product MCP Server:** Communication using the **MCP over HTTP (Streamable HTTP / SSE)** protocol inside the internal Docker Compose network. The Google ADK agent discovers and invokes tools exposed by `FastMCP`.
- **Product MCP Server <-> External Product API:** Communication over **HTTP REST** (read-only `GET` requests) to the external API container.
- **AI Query Service <-> Backoffice Service:** Internal communication over **HTTP REST** (read-only `GET` requests to internal stock endpoints) to fetch available quantities per branch without coupling the AI service directly to the PostgreSQL schema.
- **Backoffice UI <-> Backoffice Service:** Communication over **HTTP REST** protected by authentication (JWT / Bearer Token) and **RBAC** permission validation.
- **Backoffice Service <-> PostgreSQL:** TCP connection using **SQLAlchemy** (ORM and sessions managed with context managers).

### 2.3 Data Distribution and Ownership

1. **Locally stored data (PostgreSQL):**
   - `users`: credentials (hash), account status, and user metadata.
   - `roles` / permissions (RBAC): internal role definitions (e.g., administrator, branch operator).
   - `branches`: branch directory (ID, name, location).
   - `stock`: relation between `branch_id`, `product_id` (external reference), and `quantity`.
   - *Constraint:* No descriptive product details (name, description, price, category, etc.) are stored in PostgreSQL.

2. **Data from the External Product API:**
   - Full product catalog (ID/SKU, name, description, category, price, and attributes).
   - Strictly **read-only** data, consumed on demand through the `Product MCP Server`.

### 2.4 AI Agent Access Flow for Products and Stock

1. An anonymous user types a question in the **Client Web Interface** (e.g., *"Is product X available in the Centro branch?"*).
2. The interface sends the question via `POST` to the **AI Query Service**.
3. The **Google ADK** agent analyzes the query and determines what data it needs:
   - For **product details** (searching by name, getting `product_id`, price, or attributes), it invokes a tool on the **Product MCP Server**, which queries the **External Product API** and returns structured metadata.
   - For **branch availability**, the agent uses an internal tool that queries the **Backoffice Service** stock endpoint, which reads actual quantities from **PostgreSQL** via SQLAlchemy.
4. The agent combines the external catalog information with local PostgreSQL quantities and writes the final natural-language answer for the user.

---

## 3. Relational Database Design (PostgreSQL)

### 3.1 Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    ROLES {
        int role_id PK
        varchar name UK "admin | common"
        text description
    }

    BRANCHES {
        int branch_id PK
        varchar name UK
        text location
        timestamptz created_at
    }

    USERS {
        int user_id PK
        varchar username UK
        text password_hash "Secure hash (PBKDF2-HMAC-SHA256 / Argon2 / bcrypt)"
        int role_id FK
        int branch_id FK "NULL for admin, NOT NULL for common"
        varchar status "active | deleted (Soft-Delete)"
        timestamptz created_at
        timestamptz updated_at
    }

    STOCK {
        int stock_id PK
        int branch_id FK
        int product_id "External ID (External Product API) - UK(branch_id, product_id)"
        int quantity "CHECK (quantity >= 0)"
        timestamptz updated_at
    }

    ROLES ||--o{ USERS : "assigns role (1:N)"
    BRANCHES |o--o{ USERS : "assigns branch (0..1:N)"
    BRANCHES ||--o{ STOCK : "stores inventory (1:N)"
```

### 3.2 Integrity Constraints and Schema Rules

| Table | PostgreSQL Constraint / Mechanism | Rule and Purpose |
| :--- | :--- | :--- |
| `stock` | `UNIQUE (branch_id, product_id)` | Guarantees a single stock row per product in each branch, preventing duplicates and enabling idempotent, atomic add/remove operations (`INSERT ... ON CONFLICT` or composite-key `UPDATE`). |
| `stock` | `CHECK (quantity >= 0)` | Prevents negative stock directly at the database engine level, acting as the last line of defense against race conditions or incomplete application-layer checks. |
| `users` | Branch scope rule (`role_id` vs `branch_id`) during initialization and RBAC layer | Enforced at initialization and in the RBAC service layer: every `common` user must have exactly one assigned `branch_id` (`NOT NULL`), while the single `admin` user keeps `branch_id = NULL` because it manages users and branches without operating stock. |
| `users` | `admin` uniqueness during initialization and RBAC layer | Enforced at initialization and in the RBAC service layer (and can be reinforced in production with a partial unique index on active `admin` role), ensuring a single initial administrator in the system. |
| `roles`, `branches`, `users` | Unique keys (`UK`) and `CHECK (status IN ('active', 'deleted'))` | Ensure uniqueness of role names (`admin`, `common`), branch names, and `username`, while restricting valid statuses for user soft-deletion. |

### 3.3 Database Design Rationale (Why Each Decision Was Made)

1. **Why there is NO local `products` table (Data Boundary and *Single Source of Truth*):** The product catalog belongs exclusively to the read-only `External Product API`. Storing only `product_id` as a logical reference in `stock` satisfies the hard requirement not to store product metadata (name, description, price, images) in PostgreSQL, avoids *stale data* when the provider updates catalog entries, and keeps microservices loosely coupled.
2. **Why `branches` and `stock` are separated (3NF Normalization and N:M cardinality with external catalog):** A branch can have multiple assigned operators and dozens of distinct products in inventory. Separating `stock` from `branches` avoids duplicating branch or user data per product, enables safe concurrent updates on individual `(branch_id, product_id)` rows, and delegates the non-negativity guarantee (`quantity >= 0`) to PostgreSQL.
3. **Why `users` directly references `branches` (`branch_id` N:1) and `roles` (Strict RBAC):** Domain rules require a common user to be assigned to **1 branch** and only operate that branch's stock, while the administrator manages users and assignments without touching inventory. Modeling `branch_id` as a direct foreign key on `users` (nullable only for `admin`) structurally enforces the 1-branch-per-operator relationship and simplifies RBAC checks in every FastAPI endpoint.
4. **Why soft-delete (`status`) and `password_hash` are used:** Administrators must be able to deactivate users (*soft-delete*) and reassign branches without destroying historical records or breaking references; additionally, storing only `password_hash` with adaptive algorithms (PBKDF2-HMAC-SHA256 / Argon2 / bcrypt) protects credentials against unauthorized database access.

### 3.4 Stock Validation Rules and Secure Initialization

The four inventory integrity rules are enforced simply across two complementary layers:

1. **Database layer (PostgreSQL / SQLAlchemy):**
   - `CHECK (quantity >= 0)` (`ck_stock_positive`) prevents negative stock quantities in `stock`.
   - `UNIQUE (branch_id, product_id)` (`uq_branch_product`) ensures a single stock row per product and branch.
   - `FOREIGN KEY (branch_id)` requires referencing an existing valid branch in `branches`.
2. **Application layer (`update_stock` in `src/hbentory/backoffice/seed.py`):**
   - Requires `quantity` to be a positive integer (`int`, not `bool`, and `> 0`).
   - Verifies within the session that `branch_id` exists in `branches`.
   - When `check_api=True`, queries `GET {PRODUCT_API_URL}/api/v1/products/{product_id}` to confirm that `product_id` exists in the External Product API (`HTTP 200`).
   - Rejects `remove` operations that would bring resulting stock below `0`.
3. **Secure password initialization (`hash_password`):**
   - The seed generates a random 16-byte salt with `secrets.token_hex(16)` and derives the hash with `hashlib.pbkdf2_hmac("sha256", ..., 100_000)`, storing the `salt$digest` format without saving plaintext passwords.

---

## 4. Architecture Decision Records (ADR)

### Decision 1: Backoffice — REST + HTML/CSS/JS vs. Server-Side Rendering (SSR)

- **Selected option:** **REST API (FastAPI) + Decoupled Frontend (HTML/CSS/JS)**.
- **Main benefit:** Cleanly separates business logic and data access from presentation. FastAPI automatically generates OpenAPI docs for testing authentication, RBAC, and stock endpoints, and the same REST API serves both the Backoffice UI and internal stock queries from the `AI Query Service`.
- **Main trade-off / limitation:** Requires explicit client-side handling of auth tokens, loading states, and CORS configuration, adding slightly more frontend code compared to rendering HTML templates directly on the server with Jinja2.

### Decision 2: Client Web Interface — REST vs. WebSockets

- **Selected option:** **REST (standard HTTP POST)**.
- **Main benefit:** Maximum simplicity for implementation, testing, and debugging in a direct request-response flow. Avoids maintaining persistent connections, browser reconnection logic, or backend socket state.
- **Main trade-off / limitation:** Does not support progressive token streaming or real-time push updates; the user must wait for the agent to finish full inference and tool calls before seeing the response.

### Decision 3: AI Query Service <-> Product MCP Server

- **Selected option:** **MCP over HTTP (Streamable HTTP / SSE) with FastMCP**.
- **Main benefit:** Allows running the `AI Query Service` and `Product MCP Server` as independent microservices in separate Docker containers (decoupling processes, deployments, and dependencies).
- **Main trade-off / limitation:** Introduces local network latency between containers and requires configuring timeouts, HTTP error handling, and service URLs via environment variables, compared to direct in-process `stdio` communication.

---

## 5. Minimum Viable Product (MVP) Definition

The goal of the MVP is to guarantee complete end-to-end integration of all mandatory components before adding secondary improvements.

### 5.1 What Will Be Implemented First (MVP Core)

1. **Base infrastructure (`compose.yml`):** Orchestration of services (`postgres`, `external-product-api`, `backoffice`, `product-mcp-server`, `ai-service`, `client-web`) on a shared internal network.
2. **PostgreSQL schema and Backoffice Service:**
   - SQLAlchemy models for `users`, `roles`, `branches`, and `stock`.
   - FastAPI authentication (JWT login) and basic RBAC (e.g., `admin` vs `staff`).
   - CRUD REST endpoints to manage branches and update stock, plus an internal read-only stock endpoint.
   - Minimal working HTML/CSS/JS interface for login and stock management.
3. **Product MCP Server:**
   - `FastMCP` server exposing essential read-only tools over the External Product API (list/search products and fetch details by ID).
4. **AI Query Service:**
   - FastAPI service with a Google ADK agent connected to the `Product MCP Server` and able to query Backoffice stock.
   - `POST` endpoint that receives a question and returns the response in JSON.
5. **Client Web Interface:**
   - Simple static page with an anonymous text box/chat connected via REST `fetch` to the `AI Query Service`.

### 5.2 What Will Be Deferred (Post-MVP)

- Real-time response streaming (migration or parallel WebSockets / SSE support to the client).
- Persistent per-session conversation history in the Client Web Interface.
- Caching (e.g., Redis) for frequent External Product API responses.
- Detailed inventory movement auditing (historical log of stock changes).

### 5.3 Optional Features (Only If Time Permits)

- Advanced filtering, search, and pagination in Backoffice UI tables.
- Branch stock report exports (CSV/JSON).
- Specialized multi-agent architecture in Google ADK (e.g., separate catalog agent and inventory agent).
- Automated end-to-end integration test suite in CI.
