# Security

Second Brain is a piece of self-hosted software that accepts arbitrary URLs
from a paired mobile client, fetches them, stores them, and exposes them to
your AI. That creates a handful of specific attack surfaces. This document
says what we do about each one and where the known gaps are.

## Threat model (in scope)

- A malicious share payload sent to `/capture` tries to SSRF the backend's
  network (hit internal services, cloud metadata endpoints, etc.).
- A leaked device secret key lets an attacker read + write a user's brain
  until the device is revoked.
- Extracted HTML contains stored XSS that executes when a future web UI
  renders items.
- A MITM on the mobile ↔ backend link reads or tampers with requests.
- A malicious npm package in the dependency tree ships code that exfiltrates
  data or the SQLite file.

## Threat model (out of scope for v0.1)

- Nation-state adversaries targeting a specific individual.
- Physical access to the server or the phone.
- DNS rebinding attacks on the SSRF guard (documented limitation — see
  below).

## Mitigations

### 1. SSRF guard (`packages/backend/src/extract/ssrf.ts`)

Every URL hit by `/capture` goes through `guardUrl()` before any network
traffic is issued:

- URL must parse as a valid URL. Bad → reject.
- Scheme must be `http` or `https`. `file://`, `gopher://`, `ldap://`,
  `ftp://`, etc. → reject.
- Explicit disallowed port list: 22, 23, 25, 110, 143, 465, 587, 993, 995.
  (Not exhaustive — the IP check is the real guard.)
- Hostname resolved via `dns.lookup` before the fetch. Resolved IP checked
  against:
  - IPv4: loopback (127/8), link-local (169.254/16), private
    (10/8, 172.16/12, 192.168/16), reserved / multicast (>=224).
  - IPv6: loopback (::1), ULA (fc00::/7), link-local (fe80::/10),
    multicast (ff00::/8), IPv4-mapped private addresses.
  - `0.0.0.0` and unspecified addresses.

Any of those → `SSRFBlockedError`.

**Known limitation — DNS rebinding.** We resolve once before the fetch, but
we don't pin the resolved IP into the actual `fetch()` call. A hostile DNS
server could return a public IP during the check and a private IP during the
actual fetch. For high-paranoia deployments, put the backend behind egress
filtering (network-layer denial of private IP destinations).

Addressed tests: `packages/backend/test/ssrf.test.ts` (14 cases).

### 2. Request size + time caps (`packages/backend/src/extract/index.ts`)

- 10-second timeout on every extraction fetch (configurable via
  `EXTRACTION_TIMEOUT_MS`).
- 5 MB max response body (configurable via `EXTRACTION_MAX_BYTES`). The body
  is streamed; once the cap is hit the reader is cancelled and the item is
  marked `extraction_status: failed, extraction_error: "too_large"`.
- Fastify body limit: 10 MB. Anything larger is rejected before handlers run.

### 3. HTML sanitization (`packages/backend/src/sanitize.ts`)

Extracted HTML is run through DOMPurify (server-side, via jsdom) with:

- `FORBID_TAGS`: `style`, `script`, `iframe`, `object`, `embed`, `form`, `input`.
- `FORBID_ATTR`: `style`, `onerror`, `onload`, `onclick`.
- `USE_PROFILES: { html: true }` — standard safe-html profile.

Only the sanitized HTML is converted to plain text and stored. Raw HTML is
not retained.

Addressed tests: `packages/backend/test/sanitize.test.ts` (9 cases).

### 4. HMAC auth (`packages/backend/src/auth/hmac.ts`)

- SHA-256 HMAC over `${ts}.${METHOD}.${path}.${sha256(body)}`.
- 5-minute timestamp skew tolerance.
- `timingSafeEqual` comparison to prevent timing oracles.
- No error-message differentiation between "wrong device" and "bad signature"
  — both return `bad_signature` / `unknown_device` with the same shape so an
  attacker can't enumerate device IDs.

Device secrets are 32 bytes of `crypto.randomBytes` base64-url encoded.

**Known tradeoff:** `devices.secret_key` is stored effectively plaintext.
HMAC requires the shared key at verification time; the alternatives (Ed25519
signature with stored public key only, or envelope encryption with a backend
master key) are v0.2+ work. For v0.1 the guidance is: protect the DB file.
The Docker image mounts `./data/` with `chown 1000:1000` and the container
runs as UID 1000 non-root.

Addressed tests: `packages/backend/test/hmac.test.ts` (14 cases).

### 5. Rate limiting

`@fastify/rate-limit` with per-device-token keying.

Defaults (configurable via env):
- `/capture`: 60 requests / hour per device
- `/search` + `/recent` + `/items/*`: 600 requests / hour per device

Unauthenticated paths (`/pair`, `/health`) are subject to Fastify's default
IP-based limit — consider putting a CDN or reverse-proxy with stricter IP
limits in front if you expose the backend publicly.

### 6. Review queue for MCP writes

The `add_note` MCP tool writes via `POST /notes`. When the client sets
`review: true`, the item is stored with `review_status: "pending_review"`
and is invisible to `search_memory` / `list_recent` until explicitly approved.

Review via:

```bash
secondbrain-cli review \
  --backend-url http://localhost:8467 \
  --device-id $DEVICE_ID --secret-key $SECRET_KEY
```

**Default is auto-approve.** Users who want strict moderation pass `review:
true` explicitly in the tool call. Documented in README + CLAUDE.md.

### 7. Container hardening

- `node:20-bookworm-slim` base (glibc, not musl — avoids native-binding bugs).
- Non-root user `app:1000`.
- `read_only: true` root filesystem, `tmpfs` for `/tmp`.
- `no-new-privileges: true` securityopt.
- Healthcheck uses `curl` against `/health` (allowlisted unauthenticated path).

### 8. HTTPS

The default `docker-compose.yml` binds to `127.0.0.1` by default (via
`${BACKEND_BIND_HOST:-127.0.0.1}` in the host port mapping) — the backend
is not reachable from the public internet unless you explicitly change that.

The `docker-compose.https.yml` overlay runs Caddy as a sidecar with
automatic Let's Encrypt. HSTS + `X-Content-Type-Options: nosniff` +
`X-Frame-Options: DENY` headers are set.

### 9. Supply chain

- Dependabot configured for npm (root + both packages), docker, github-actions,
  gradle (android), and pub (flutter). Weekly updates, Monday 06:00 UTC.
- CodeQL scan on every push + weekly cron.
- `actions/dependency-review` gates PRs on `fail-on-severity: high`.
- npm publish uses `--provenance` (via `id-token: write`) so downstream users
  can verify the published package matches a specific git commit in CI.

## Reporting vulnerabilities

**Do not open a public issue.** Email the maintainer (contact on GitHub
profile). Include:

- Affected component (backend / mcp-server / mobile / docker)
- Reproduction steps
- Impact assessment

We respond within 72 hours. Fixes ship as a patch release with a GHSA advisory.

## What we don't do

- **No telemetry.** No phone-home. No analytics. No crash reporting unless
  the user explicitly opts in (not implemented in v0.1).
- **No cloud dependencies.** You can run this on a Raspberry Pi with no
  internet except for inbound share traffic.
- **No accounts.** No OAuth providers, no "sign in with", no email. Device
  pairing is the whole identity system.
