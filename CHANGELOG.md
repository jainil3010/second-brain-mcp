# Changelog

All notable changes to Second Brain MCP will be documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Initial scaffold of the full v0.1 architecture:
  - `@secondbrain/backend` — Fastify API with SQLite + FTS5, HMAC auth,
    SSRF-guarded URL extraction, rate limiting, pair flow, review queue,
    JSON + Markdown export.
  - `@secondbrain/mcp-server` — MCP stdio + Streamable HTTP transports,
    four tools (`search_memory`, `get_item`, `list_recent`, `add_note`),
    plus `secondbrain-cli` for pairing and admin.
  - `apps/mobile/` — Flutter iOS + Android app with QR pair flow,
    share-sheet receiver, secure-storage token, HMAC request signing,
    recent-items feed.
- Multi-stage Dockerfile + `docker-compose.yml` for 60-second self-host.
- Opt-in HTTPS overlay via Caddy + Let's Encrypt.
- GitHub Actions: CI (matrix Node 20/22), multi-arch Docker publish,
  npm publish on tag, CodeQL, Dependabot.
- 118 vitest tests (98 backend, 20 mcp-server).
- End-to-end smoke test: pair → capture → FTS search verified live.

### Not yet
- iOS native Swift share extension (v0.2).
- Local semantic search via sqlite-vec + ONNX MiniLM (v0.2).
- Chrome / Firefox extension (v0.2).
- Retroactive context injection via MCP Prompts (v0.3).
- Community extractor plugin system (v0.4).
- Multi-user hosted mode (v0.5).

## [0.1.0] — TBD

First public release. Will tag when demo video, README screenshots, and
TestFlight link are ready.
