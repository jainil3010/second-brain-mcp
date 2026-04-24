# Architecture

A one-page tour of how the pieces fit together. For implementation details,
read the code — it's commented where the why isn't obvious.

## The big picture

```
┌──────────────────┐           ┌────────────────────────┐
│   Flutter app    │           │   Backend              │
│   (iOS/Android)  │           │   packages/backend/    │
│                  │           │                        │
│  receive_sharing │  POST     │  Fastify               │
│  _intent         │  /capture │   ├─ /pair             │
│  mobile_scanner  │ ────────▶ │   ├─ /capture          │
│  secure_storage  │           │   ├─ /search           │
│                  │  GET      │   ├─ /recent           │
│  HMAC-signed     │  /recent  │   ├─ /items/:id        │
│  requests        │ ────────▶ │   ├─ /notes            │
│                  │           │   ├─ /review           │
└──────────────────┘           │   └─ /export           │
                               │                        │
                               │  SSRF guard            │
                               │  HMAC auth             │
                               │  Rate limit            │
                               │  article-extractor     │
                               │  DOMPurify             │
                               │                        │
                               │  ┌──────────────────┐  │
                               │  │ SQLite + FTS5    │  │
                               │  │ items, tags,     │  │
                               │  │ devices, pair    │  │
                               │  └──────────────────┘  │
                               └──────────┬─────────────┘
                                          │
                                          │ HMAC-signed
                                          │ HTTP requests
                                          │
                               ┌──────────▼─────────────┐
                               │   MCP server           │
                               │   packages/mcp-server/ │
                               │                        │
                               │   stdio transport      │
                               │   streamable HTTP      │
                               │                        │
                               │   Tools:               │
                               │   ├─ search_memory     │
                               │   ├─ get_item          │
                               │   ├─ list_recent       │
                               │   └─ add_note          │
                               └──────────┬─────────────┘
                                          │
                                          │ MCP
                                          │
                               ┌──────────▼─────────────┐
                               │   Claude Desktop       │
                               │   Claude Code          │
                               │   Cursor               │
                               │   (user's AI client)   │
                               └────────────────────────┘
```

## Component responsibilities

### Flutter app (`apps/mobile/`)

- Receive shared URLs + text from the OS share sheet.
- First-run pair flow: scan QR from backend, confirm to get `device_id` +
  `secret_key`, persist to secure storage.
- Sign every subsequent request with HMAC-SHA256.
- Show a recent-items feed for review/deletion.
- Handle 401s by pushing back to the pair page.

### Backend (`packages/backend/`)

Stateful core.

- **Fastify HTTP server.** Routes under `src/routes/`.
- **HMAC auth middleware.** `src/auth/hmac.ts`. Whitelists public paths
  (`/`, `/health`, `/pair`, `/pair/confirm`), signs everything else.
- **URL extraction pipeline.** `src/extract/`. SSRF guard → bounded fetch →
  article-extractor → DOMPurify sanitize → HTML-to-text → DB write.
- **SQLite persistence.** `better-sqlite3` with WAL. FTS5 virtual table
  synchronized via triggers. Migrations in `migrations/00N_*.sql`, tracked
  in `schema_version`.
- **Rate limiting.** `@fastify/rate-limit` keyed on device id.

### MCP server (`packages/mcp-server/`)

Stateless. Acts as a translator between MCP protocol and the backend's HMAC REST API.

- **Stdio transport** (`src/stdio.ts`) — for in-process MCP clients (Claude Desktop).
- **Streamable HTTP transport** (`src/http.ts`) — for remote MCP clients.
- **BackendClient** (`src/client.ts`) — wraps `fetch()` with HMAC signing.
- **Four tools** (`src/tools.ts`) — thin adapters that call BackendClient,
  format text responses.
- **CLI** (`src/cli.ts`) — `pair`, `ping`, `review` commands.

## Data flow: capturing an article

1. User shares a URL from Safari.
2. Flutter app intercepts via `receive_sharing_intent`.
3. App POSTs to `/capture` with HMAC-signed headers + JSON body.
4. Backend HMAC middleware verifies the signature, checks timestamp skew,
   loads `devices` row, confirms not revoked.
5. Rate-limit middleware increments device token's counter.
6. `/capture` handler:
   a. Parses body via zod schema.
   b. If URL already exists in `items`, returns the existing id (dedup).
   c. Else: inserts a `pending` row, returns 200 immediately.
   d. Fires async extraction: `ssrf.guardUrl(url)` → `fetch` with timeout +
      size cap → `article-extractor` → `DOMPurify.sanitize` → `htmlToPlainText`
      → `items.updateExtraction(...)`.
7. FTS5 triggers keep `items_fts` in sync on INSERT/UPDATE/DELETE of `items`.

## Data flow: Claude asks a question

1. User types in Claude: "What did I save about agent eval last week?"
2. Claude decides to call `search_memory({query: "agent eval", limit: 10})`.
3. MCP server (stdio child process) receives the CallTool request.
4. `tools.ts` parses args with zod, calls `backendClient.search(...)`.
5. BackendClient computes HMAC signature, adds headers, fetches
   `GET /search?q=agent+eval&limit=10`.
6. Backend HMAC middleware verifies. Rate-limit increments.
7. `/search` handler runs `ItemsRepo.search({query, limit})`:
   a. Builds SQL with FTS5 join: `JOIN items_fts ON items_fts.rowid = items.rowid WHERE items_fts MATCH ?`.
   b. Sanitizes query into FTS5 phrase tokens (each word quoted, AND-joined).
   c. Returns results ordered by `rank`.
8. Handler serializes each item + tags, returns JSON.
9. MCP server formats results as text content, returns to Claude.
10. Claude synthesizes an answer citing the saved items.

## Deployment modes

### Local dev

`node packages/backend/dist/index.js` + Claude Desktop configured with stdio
MCP via npx. Everything on localhost. No TLS.

### Self-host on VPS

`docker compose -f docker-compose.yml -f docker-compose.https.yml up -d`.
Caddy sidecar terminates TLS, reverse-proxies to backend + mcp-http. Mobile
app points at `https://brain.yourdomain.com`.

### Home network + tunnel

Backend runs locally; Cloudflare Tunnel or Tailscale Funnel exposes it
publicly. Mobile app connects to the tunnel URL.

## Why these choices

**SQLite + FTS5, not Postgres + pgvector.** Ship date. 60-second self-host
matters more than scaling to 10M items. pgvector + semantic search lands in
v0.2 via `sqlite-vec` (stays in SQLite), not Postgres.

**HMAC, not OAuth.** No identity provider, no redirects, no token refresh
flows. Pair once, sign every request.

**MCP, not a REST SDK.** MCP is the standard that Claude Desktop / Cursor /
Claude Code ship natively. Writing to MCP once works across all of them,
today and as new ones appear.

**Flutter, not React Native.** User preference. Shares the iOS distribution
tax with RN either way; Dart is a decent trade for single-codebase
quality.

**TypeScript everywhere on the server.** MCP's TS SDK is the most mature,
Fastify is ergonomic, types catch mistakes the rate limiter would otherwise
let through.
