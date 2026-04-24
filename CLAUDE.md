# CLAUDE.md — project context for AI assistants

> This file is read automatically by Claude Code and similar AI assistants when
> working on this repo. It captures project-specific conventions and invariants
> that aren't obvious from the code alone.

## What this project is

**Second Brain MCP** — an open-source personal knowledge hub. Users capture
content (URLs, notes, shared social posts) via a mobile share sheet; content
is stored server-side (self-hosted) and exposed to any MCP-capable AI client
(Claude Desktop, Cursor, Claude Code) via the Model Context Protocol.

The key design thesis: **BYOA — Bring Your Own AI.** Users pay $20/mo for
Claude Pro already. We provide the persistence layer; they bring the AI.

## High-leverage context

### Monorepo layout

- `packages/backend/` — Fastify + SQLite API. The thing that stores stuff.
- `packages/mcp-server/` — `@modelcontextprotocol/sdk` wrapper. Stdio + HTTP
  transports. Also houses `secondbrain-cli`.
- `apps/mobile/` — Flutter iOS + Android. Share-sheet capture.

Workspaces managed by pnpm 10. Node 20+. TypeScript strict. FTS5 full-text
search only (no vector DB in v0.1).

### Non-obvious invariants

1. **SSRF guard is mandatory on every outbound fetch.** Every URL-touching
   code path routes through `packages/backend/src/extract/ssrf.ts`. Do not
   bypass. Do not "temporarily disable for dev" — use `127.0.0.1` test doubles
   that the guard correctly rejects, or mock the fetch.

2. **HMAC auth keys are stored as the secret string, not a hash, because they
   are HMAC key material.** Protect the DB file like you protect a password
   store. `devices.secret_key` must stay in-process. Never log it. Never
   return it except once at pair time.

3. **The body-digest in HMAC is over the raw UTF-8 body string.** Empty body
   = sha256 of empty string. This is why we register a custom JSON parser in
   `packages/backend/src/server.ts` that preserves `req.rawBody`.

4. **Migrations are lexical, idempotent, and run on every boot.** The
   `schema_version` table tracks applied numbers. When adding one, name it
   `migrations/00N_description.sql` and make it additive — no `DROP TABLE`
   without an explicit data migration.

5. **FTS5 is populated via triggers.** See `migrations/001_init.sql`. Don't
   write raw inserts that skip the FTS sync — use `ItemsRepo.insert()` /
   `updateExtraction()` only.

6. **`add_note` from MCP writes with `source='mcp_client'`.** The review
   queue surfaces these for manual approval when `review: true`. Default is
   auto-approve. Do not change the default without discussion — silent writes
   to the brain are a trust violation.

7. **Timestamp skew for HMAC is 5 minutes.** This is intentional — covers
   typical clock drift on phones + servers but blocks replay windows longer
   than that. Do not widen without a threat-model update.

## Conventions

- **Zod everywhere user input enters.** Every route body / query string goes
  through `safeParse`. No casual `as` casts on request data.
- **Pino logger, not `console.log`.** Fastify builds its own internally from
  the options we pass; app-level logs use the `logger` returned by `buildServer`.
- **No default exports.** Named only, so refactors don't silently change
  consumer-visible names.
- **One test file per source file when practical.** `src/foo.ts` →
  `test/foo.test.ts`.
- **No `any` without a comment.** Exceptions for DOMPurify / jsdom types
  (documented in `sanitize.ts`).

## Testing

```bash
pnpm -r test                                    # all tests, ~5s
pnpm --filter @secondbrain/backend test         # backend only
pnpm --filter @secondbrain/backend test -- test/hmac.test.ts  # one file
```

Tests use in-memory SQLite (`:memory:`) via `test/helpers.ts`. No real
network. DNS mocked for SSRF tests via `vi.mock("node:dns/promises", ...)`.

## Build + run

```bash
pnpm install
pnpm -r build
node packages/backend/dist/index.js       # backend on :8467
node packages/mcp-server/dist/http.js     # MCP HTTP transport on :8468
node packages/mcp-server/dist/stdio.js    # MCP stdio — for Claude Desktop
node packages/mcp-server/dist/cli.js pair # interactive pair flow
```

Docker:

```bash
docker compose up -d                             # default self-host
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d  # with Caddy TLS
```

## Common gotchas

- **`better-sqlite3` native binding.** First install sometimes fails to build.
  Fix: `pnpm --filter @secondbrain/backend exec npm rebuild better-sqlite3`.
- **Fastify 5 logger:** pass a config *object*, not a pre-built pino instance,
  to avoid TS type-parameter drift across route files. `createLoggerOptions()`
  handles this.
- **pnpm `onlyBuiltDependencies`:** the root `package.json` has `pnpm:
  { onlyBuiltDependencies: ["better-sqlite3", "esbuild"] }` so pnpm runs
  their build scripts. Don't remove.
- **iOS share extension:** not in v0.1. iOS users paste URLs into the
  fallback screen. v0.2 adds a native Swift target.

## When working on this repo

- New content extractors (Reddit, YouTube, etc.) go in
  `packages/backend/src/extract/*.ts`. Register in `extract/index.ts` handler
  list. Must route through SSRF guard. Must have a test.
- New MCP tools go in `packages/mcp-server/src/tools.ts`. Add schema to
  `ListToolsRequestSchema` handler + case branch in `CallToolRequestSchema`
  handler. Add test in `tools.test.ts`.
- New backend routes go in `packages/backend/src/routes/*.ts`. Register in
  `server.ts`. Path in `UNAUTHENTICATED_PATHS` only if genuinely public
  (health, pair). Everything else requires HMAC.

## What NOT to do

- **Don't** add a web admin UI in v0.1. Review flow is CLI-only
  (`secondbrain-cli review`) on purpose.
- **Don't** add embeddings / vector search in v0.1. FTS5 ships; sqlite-vec
  lands in v0.2.
- **Don't** add user accounts. Single-user per instance is the whole design.
  Multi-user is v0.5 hosted-mode territory.
- **Don't** introduce a new dependency without a clear reason. The deploy
  story is "60 seconds with Docker." Every dep either moves that needle or
  justifies its weight in tests.

## Ship criteria

v0.1 ships when:
- [x] Backend + MCP server build clean
- [x] 118 tests pass
- [x] Pair → capture → search flow verified end-to-end
- [x] Docker Compose one-liner works
- [ ] `pnpm --filter @secondbrain/mcp-server publish --dry-run` succeeds
- [ ] Android APK builds from CI
- [ ] README demo GIF recorded
- [ ] iOS TestFlight link live (v0.1 with paste-URL fallback)

Don't mark "done" on partial implementations.
