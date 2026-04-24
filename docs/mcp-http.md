# MCP over Streamable HTTP

Second Brain ships two MCP transports:

- **Stdio** (`secondbrain-mcp` binary) — the default for Claude Desktop,
  Claude Code, Cursor, and anything that launches a child process.
- **Streamable HTTP** (`secondbrain-mcp-http` binary) — for hosted setups
  where the MCP client connects over the network.

## When to use which

| Use stdio when… | Use HTTP when… |
|---|---|
| MCP client runs on the same machine as the backend | MCP client is on a different machine from the backend |
| You're using Claude Desktop / Cursor / Claude Code locally | You're running a hosted instance (VPS, Fly, Render) |
| Simplest possible setup | You want one MCP endpoint serving multiple clients |

## Stdio configuration (default)

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "secondbrain": {
      "command": "npx",
      "args": ["-y", "@secondbrain/mcp-server"],
      "env": {
        "SECONDBRAIN_BACKEND_URL": "http://localhost:8467",
        "SECONDBRAIN_DEVICE_ID": "...",
        "SECONDBRAIN_SECRET_KEY": "..."
      }
    }
  }
}
```

`npx` launches `packages/mcp-server/dist/stdio.js` as a child process.

## HTTP configuration

### Run the HTTP transport

```bash
SECONDBRAIN_BACKEND_URL=https://brain.yourdomain.com \
SECONDBRAIN_DEVICE_ID=... \
SECONDBRAIN_SECRET_KEY=... \
MCP_HTTP_PORT=8468 \
npx @secondbrain/mcp-server secondbrain-mcp-http
```

Or via Docker Compose: `mcp-http` service is already defined in
`docker-compose.yml` and listens on port 8468.

Expose it via Caddy (see `Caddyfile`):

```
https://brain.yourdomain.com/mcp/* → http://mcp-http:8468
```

The Caddyfile already has this route with `flush_interval -1` and long
timeouts for streaming responses.

### Connect a client

MCP clients that support Streamable HTTP transport (as of the 2025-11-25
MCP spec) can connect by URL. Exact syntax varies per client; refer to
their docs.

Example for a hypothetical client config:

```json
{
  "servers": {
    "secondbrain-remote": {
      "url": "https://brain.yourdomain.com/mcp",
      "transport": "streamable-http"
    }
  }
}
```

### Why not SSE?

SSE was an earlier MCP transport option. The 2025-11-25 spec replaces it
with Streamable HTTP. Our server uses the latter. If your client only
supports SSE, upgrade — or fall back to stdio + a remote desktop bridge.

## Authentication over HTTP

The MCP HTTP server authenticates to the backend using the same
`SECONDBRAIN_DEVICE_ID` / `SECONDBRAIN_SECRET_KEY` that the stdio transport
uses. One device per MCP server process. To share one backend across many
users, run one MCP server process per user (each with its own device
credentials).

**What the MCP HTTP server does NOT do:** authenticate the CLIENT talking
to it. Anyone who can reach the HTTP transport can invoke its tools as the
configured device. Put HTTP MCP behind network ACLs / Tailscale / VPN if
you don't want that. Public-facing MCP HTTP is v0.5+ territory (multi-user
hosted mode).

## Health probe

```bash
curl https://brain.yourdomain.com/mcp/health
# → {"ok":true,"backend":"https://brain.yourdomain.com"}
```
