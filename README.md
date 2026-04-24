# Second Brain MCP

> **Share anything to your Second Brain. Ask Claude about it later.**
> Open-source personal knowledge hub. Capture on your phone, query through **your own** Claude / ChatGPT via [MCP](https://modelcontextprotocol.io). No extra AI subscription.

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#mcp-clients">Connect Claude</a> ·
  <a href="#security">Security</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="node" src="https://img.shields.io/badge/node-20%2B-green">
  <img alt="status" src="https://img.shields.io/badge/status-v0.1--dev-orange">
</p>

---

## Why this exists

Every "AI second brain" out there (Reseek, Otio, remio, MyMind, Readwise Reader) charges you a subscription to use *their* AI on your data. You already pay $20/mo for Claude Pro or ChatGPT Plus. You don't need a second AI — you need a place for your saved stuff to live that your existing AI can reach.

**BYOA — Bring Your Own AI.** Second Brain exposes your captured content to any MCP-capable client: Claude Desktop, Claude Code, Cursor, and anything else that speaks Model Context Protocol. Your AI. Your data. Your server.

```
  ┌─────────────┐   share sheet   ┌──────────────┐   MCP    ┌────────────────┐
  │  Mobile app │ ───────────────▶│   Backend    │◀─────────│ Claude Desktop │
  │ (Flutter)   │    POST /capture│  (Fastify +  │          │ Cursor         │
  │  iOS/Android│                 │   SQLite)    │          │ Claude Code    │
  └─────────────┘                 └──────────────┘          │ any MCP client │
                                                            └────────────────┘
```

---

## Features

- **Mobile share-sheet capture** — hit "Share → Second Brain" from Safari, Instagram, X, Chrome. URLs auto-extract to clean text.
- **MCP server** (stdio + Streamable HTTP) exposes four tools: `search_memory`, `get_item`, `list_recent`, `add_note`.
- **SQLite with FTS5 full-text search.** No vector DB, no Postgres, no ops. One `brain.db` file.
- **Self-hostable in 60 seconds** — `docker compose up -d`.
- **HMAC-signed API** with device pairing via QR. No OAuth, no accounts, no cloud.
- **Server-side SSRF guard + sanitization** on every captured URL. Private IPs rejected, content scrubbed with DOMPurify.
- **Rate limited** per device token.
- **Review queue** for notes Claude writes via `add_note` — nothing silent.
- **Data portability** — `GET /export/json` and `GET /export/markdown`.
- **MIT license. No CLAs. No telemetry.**

---

## Quickstart

**Prerequisite:** Docker + Docker Compose, or Node 20+.

### Option A — Docker (recommended)

```bash
git clone https://github.com/secondbrain-mcp/secondbrain-mcp.git
cd secondbrain-mcp
cp .env.example .env       # edit if you want to customize ports
docker compose up -d
```

The backend is now at `http://localhost:8467` and the MCP HTTP transport is at `http://localhost:8468`.

```bash
curl http://localhost:8467/health
# → {"ok":true,"version":"0.1.0-dev","time":"...","items":0}
```

### Option B — Local dev (no Docker)

```bash
pnpm install
pnpm -r build
node packages/backend/dist/index.js    # backend on :8467
```

---

## Pair your first device

Pair the MCP server (or a mobile device) with the backend to get a device id + secret key.

```bash
npx @secondbrain/mcp-server secondbrain-cli pair --backend-url http://localhost:8467
```

The CLI will walk you through, then print:

```
export SECONDBRAIN_BACKEND_URL=http://localhost:8467
export SECONDBRAIN_DEVICE_ID=47e20095-...
export SECONDBRAIN_SECRET_KEY=skJcMES...

# And a ready-to-paste Claude Desktop config:
{
  "mcpServers": {
    "secondbrain": {
      "command": "npx",
      "args": ["-y", "@secondbrain/mcp-server"],
      "env": { ... }
    }
  }
}
```

Copy that block into `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or the equivalent on your OS, restart Claude Desktop, and you're connected.

---

## MCP clients

<details>
<summary><b>Claude Desktop</b></summary>

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "secondbrain": {
      "command": "npx",
      "args": ["-y", "@secondbrain/mcp-server"],
      "env": {
        "SECONDBRAIN_BACKEND_URL": "http://localhost:8467",
        "SECONDBRAIN_DEVICE_ID": "your-device-id",
        "SECONDBRAIN_SECRET_KEY": "your-secret-key"
      }
    }
  }
}
```

Restart Claude Desktop. You should see four new tools in the 🛠️ menu.
</details>

<details>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add secondbrain \
  --env SECONDBRAIN_BACKEND_URL=http://localhost:8467 \
  --env SECONDBRAIN_DEVICE_ID=... \
  --env SECONDBRAIN_SECRET_KEY=... \
  -- npx -y @secondbrain/mcp-server
```
</details>

<details>
<summary><b>Cursor</b></summary>

In **Settings → MCP → Add new MCP server**, point at the same `npx` command as above.
</details>

<details>
<summary><b>Streamable HTTP (hosted setups)</b></summary>

If your backend is reachable over HTTPS, you can skip `npx` and configure any MCP client to point at `https://<backend>/mcp` or a dedicated HTTP MCP endpoint (default `http://<backend>:8468`). See [`docs/mcp-http.md`](docs/mcp-http.md).
</details>

---

## Example prompts

```
What did I save about agent eval last week?

Summarize the three articles I saved on MCP from Lightcone.

Pull up the Twitter thread about Postgres perf I saved in March and quote the part
about checkpoints.

Save this note: "Flutter receive_sharing_intent works on Android, but iOS needs a
native Swift share extension target."
```

Claude calls `search_memory` → `get_item` → answers. Or calls `add_note` to write into your brain.

---

## How it works

### Capture flow

1. User shares a URL from Safari → the mobile app receives it via `receive_sharing_intent`.
2. App POSTs `/capture` with HMAC-signed headers.
3. Backend deduplicates by URL, inserts row with `extraction_status=pending`, returns 200 fast.
4. Background: backend fetches the URL through the **SSRF guard** (private-IP rejection, scheme allowlist, timeout + size caps), runs it through `@extractus/article-extractor`, sanitizes HTML with DOMPurify, extracts title + text + metadata, updates the row.

### Query flow (from Claude)

1. User asks Claude something in natural language.
2. Claude calls `search_memory({query: "...", limit: 10})` over MCP.
3. MCP server signs and forwards to backend `GET /search?q=...`.
4. Backend runs SQLite FTS5 full-text search + optional tag/source filters.
5. Results flow back to Claude, which cites them in its reply.

### Auth

HMAC-SHA256 over `${timestamp}.${METHOD}.${path}.${sha256(body)}` using the device's secret key as HMAC key material. 5-minute skew tolerance. See [`docs/auth.md`](docs/auth.md) for the full spec.

### Storage

One SQLite file. Items table + FTS5 virtual table, triggers to keep FTS in sync on insert/update/delete. Tags normalized. Device pairing secrets hashed at rest with sha256 until consumed. Full schema in [`packages/backend/migrations/001_init.sql`](packages/backend/migrations/001_init.sql).

---

## Security

- **Auth: HMAC bearer tokens + 5-min timestamp skew.** Every authenticated request is individually signed; replay window is 5 minutes.
- **SSRF guard:** every URL sent to `/capture` is resolved server-side; requests to private / reserved / link-local / multicast IPs are rejected before the fetch happens.
- **Scheme allowlist:** `http` + `https` only. No `file://`, `gopher://`, `ftp://`, etc.
- **Size + timeout caps:** 10s extraction timeout, 5 MB max response body (configurable via env).
- **Rate limiting:** per device token, configurable. Defaults: 60 captures/hour, 600 searches/hour.
- **HTML sanitization:** all extracted content passes through DOMPurify server-side; `<script>`, `<iframe>`, `<object>`, `on*` handlers stripped.
- **MCP write-path review queue:** notes written via the `add_note` tool can be routed to a review queue (`POST /notes` with `review: true`). Reviewable via `secondbrain-cli review`.
- **Non-root container:** Docker runtime images run as `app:1000`, read-only root filesystem + tmpfs `/tmp`.
- **No telemetry. No analytics. No phone-home.**

**Threat model caveats** (honest, not scary):
- Device secret keys are stored in the SQLite file as plaintext-equivalent HMAC key material. Protect the DB file. If you run this on a shared host, file permissions matter.
- The review queue is opt-in. By default, notes from MCP clients are auto-approved. Set `review: true` if you want manual moderation.
- SSRF guard checks resolved IPs before fetch, but DNS rebinding is a known limitation — we don't pin the resolved IP for the actual fetch. High-paranoia deployments should put the backend behind egress filtering.

See [`docs/security.md`](docs/security.md) for the full write-up.

---

## HTTPS for self-hosters

For deployments on a VPS with a real domain:

```bash
export DOMAIN=brain.yourdomain.com
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Caddy sidecar gets an auto Let's Encrypt cert. See [`docs/https.md`](docs/https.md) for firewall + DNS setup.

For home-network deployments without a public IP: use [Cloudflare Tunnel](https://www.cloudflare.com/products/tunnel/) or [Tailscale Funnel](https://tailscale.com/kb/1223/tailscale-funnel) and point the mobile app at the tunnel URL.

---

## Backup + restore

```bash
./scripts/backup.sh                          # writes ./data/backups/brain-YYYY-MM-DD.db
./scripts/restore.sh ./data/backups/brain-2026-04-20.db
```

SQLite online backup, integrity-checked, auto-rotates to keep the last 7.

---

## Data portability

```bash
# Markdown — one file, all items, with frontmatter
curl -sS -H "$(./scripts/sign.sh GET /export/markdown)" \
  http://localhost:8467/export/markdown > my-brain.md

# JSON — full dump, every field
curl -sS -H "$(./scripts/sign.sh GET /export/json)" \
  http://localhost:8467/export/json > my-brain.json
```

Nothing here is proprietary. You can import into Obsidian, Logseq, Readwise, whatever.

---

## Project layout

```
secondbrain-mcp/
├── packages/
│   ├── backend/            Fastify API, SQLite, SSRF, HMAC auth
│   │   ├── src/
│   │   ├── migrations/     SQL migrations, versioned
│   │   └── test/           98 vitest tests
│   └── mcp-server/         @modelcontextprotocol/sdk wrapper
│       ├── src/
│       │   ├── stdio.ts    stdio transport entry
│       │   ├── http.ts     streamable HTTP transport entry
│       │   ├── cli.ts      secondbrain-cli (pair, ping, review)
│       │   ├── client.ts   HMAC-signing backend client
│       │   └── tools.ts    4 MCP tools
│       └── test/           20 vitest tests
├── apps/
│   └── mobile/             Flutter (iOS + Android)
│       ├── lib/
│       ├── android/
│       └── ios/
├── scripts/                backup.sh, restore.sh, docker-entrypoint
├── .github/workflows/      CI, release, CodeQL, dependency-review
├── Dockerfile              multi-stage, cross-arch (amd64 + arm64)
├── docker-compose.yml      default self-host stack
├── docker-compose.https.yml  optional Caddy + Let's Encrypt overlay
└── Caddyfile
```

---

## MCP tools exposed

| Tool | What it does | When Claude should call it |
|---|---|---|
| `search_memory(query, tags?, limit?, since?)` | FTS5 full-text search over your saved items. | User asks about something they've read, saved, bookmarked, or wants to recall. |
| `get_item(id)` | Full content of a single saved item. | After `search_memory` when a result looks relevant and needs full text. |
| `list_recent(limit?, since?)` | Chronological feed. | User asks "what did I save today / this week / lately". |
| `add_note(text, title?, tags?, review?)` | Write a new note into the brain. | User explicitly asks Claude to remember / save / note something. |

Full schemas in [`packages/mcp-server/src/tools.ts`](packages/mcp-server/src/tools.ts).

---

## Mobile app

The Flutter app in `apps/mobile/` ships:
- First-run QR-code pair flow (`mobile_scanner` + `flutter_secure_storage`)
- Share-sheet receiver (`receive_sharing_intent`) — one-tap capture from Safari, Instagram, X, Chrome, anywhere Android exposes `ACTION_SEND`
- Recent items feed with pull-to-refresh, swipe-to-delete
- Item detail view with markdown rendering
- Offline queue for captures when the backend is unreachable
- Material 3 theming, dark + light

**v0.1 status:**
- **Android:** native share extension working, APK builds from CI.
- **iOS:** ships with a paste-URL fallback screen. A native Swift share extension (required for true share-sheet integration on iOS) is planned for v0.2 — see [`apps/mobile/ios/README.md`](apps/mobile/ios/README.md).

To run the app locally:

```bash
cd apps/mobile
flutter create . --project-name secondbrain --org com.secondbrain --platforms=android,ios
flutter pub get
flutter run
```

See [`apps/mobile/README.md`](apps/mobile/README.md) for details.

---

## Development

```bash
pnpm install
pnpm -r build           # builds backend + mcp-server
pnpm -r test            # 118 tests, ~5s
pnpm -r typecheck
pnpm --filter @secondbrain/backend dev       # hot reload backend
pnpm --filter @secondbrain/mcp-server dev    # hot reload MCP stdio
```

### Environment variables

See [`.env.example`](.env.example). Common ones:

| Var | Default | What it does |
|---|---|---|
| `PORT` | 8467 | Backend HTTP port |
| `DATABASE_PATH` | `./data/brain.db` | SQLite file location (`:memory:` for tests) |
| `PUBLIC_URL` | `http://localhost:8467` | URL the mobile app sees; used in QR pair payload |
| `RATE_LIMIT_CAPTURE_PER_HOUR` | 60 | Per-device capture rate limit |
| `RATE_LIMIT_SEARCH_PER_HOUR` | 600 | Per-device search rate limit |
| `EXTRACTION_TIMEOUT_MS` | 10000 | URL fetch timeout during extraction |
| `EXTRACTION_MAX_BYTES` | 5242880 | Max body size (5 MB) |
| `MCP_HTTP_PORT` | 8468 | Streamable HTTP MCP transport port |
| `LOG_LEVEL` | info | `trace`/`debug`/`info`/`warn`/`error`/`fatal` |

### Running a single test

```bash
pnpm --filter @secondbrain/backend test -- test/hmac.test.ts
```

### Adding a migration

Drop a new `packages/backend/migrations/00N_description.sql` file. Migrations run lexically by filename on startup, once each, tracked in `schema_version`.

---

## Roadmap

This is v0.1 of a 10-week build.

- [x] **v0.1** — Core capture loop, MCP server, Android share sheet, iOS paste fallback, Docker, HTTPS overlay, E2E tests.
- [ ] **v0.2** — Native iOS Swift share extension. Local semantic search via `sqlite-vec` + ONNX MiniLM. Chrome / Firefox extension for desktop capture.
- [ ] **v0.3** — Retroactive context injection via MCP Prompts (`/recall`), + `CLAUDE.md` / `.cursorrules` snippets for cooperative session bootstrap.
- [ ] **v0.4** — Community extractor plugin system (Reddit, YouTube, Substack, etc. as npm packages).
- [ ] **v0.5** — Multi-user mode for hosted / team deployments.

**Not on the roadmap:** proprietary AI integrations, telemetry, vendor lock-in, commercial licensing of the core.

---

## Why MCP, not a REST SDK?

MCP (Model Context Protocol) is an open standard, shipped natively by Claude Desktop, Cursor, Claude Code, and a growing list of clients. Writing to MCP once means your brain is reachable from anywhere an MCP client runs — today and as new ones ship. A REST SDK would work for Claude-via-API users, but most Claude Pro users don't have API keys; they have a subscription. MCP is the bridge.

---

## FAQ

**Q: Do I need a Claude subscription?**
Yes, this assumes you already have Claude Pro, Claude Code, Cursor, or some other MCP-capable client. That's the point — BYOA. If you want a standalone chatbot, this isn't it.

**Q: Why not just use Notion / Obsidian / Apple Notes?**
Those are great, but they're siloed from your AI. Obsidian MCP exists, but it indexes a vault of markdown files. Second Brain is built for the capture-from-social-apps use case that notes apps handle poorly (URLs from Instagram don't paste nicely into Obsidian).

**Q: Why not just use Readwise Reader / Matter / Pocket?**
Those are great readers, but they charge you monthly and their AI lives inside their app. Your Claude can't see your Readwise Reader highlights. Second Brain is the thing that makes your captures visible to your AI.

**Q: Can I use this with OpenAI / ChatGPT?**
ChatGPT supports MCP too as of 2025. Yes. Anthropic isn't required. If you have MCP, you can read your brain.

**Q: Is there a hosted version?**
Not yet. The point of v0.1 is the self-host story. A hosted instance for non-technical users may come in v0.5. The core will always be OSS.

**Q: Why SQLite, not Postgres?**
Ship date. 60-second deploys matter more than scaling to 1M items. If you have >1M items in your Second Brain, please get in touch — you're our ideal user and we want to see what broke.

**Q: Is the mobile app open source too?**
Yes, same repo, same MIT license. No separate closed-source app.

**Q: I want to help. What should I do?**
Read [`CONTRIBUTING.md`](CONTRIBUTING.md). Good first issues are labeled. Extractors for new content sources (Reddit, YouTube, etc.) are the best low-barrier contribution.

---

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

Quick start:
```bash
pnpm install
pnpm -r test
```

If tests pass, you're ready to hack.

---

## License

[MIT](LICENSE). Fork it, sell it, run it, embed it. Attribution appreciated, not required.

---

## Acknowledgments

Built on [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/sdk), [Fastify](https://fastify.dev), [better-sqlite3](https://github.com/WiseLibs/better-sqlite3), [@extractus/article-extractor](https://github.com/extractus/article-extractor), [Flutter](https://flutter.dev). Standing on the shoulders of a thousand OSS maintainers — thank you.
