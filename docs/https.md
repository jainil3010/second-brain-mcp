# HTTPS setup

For self-hosting on a public VPS with a real domain.

## Prerequisite

- A domain name with DNS access (e.g., `brain.yourdomain.com`).
- A VPS or home server with:
  - Ports 80 and 443 open to the internet.
  - Docker + Docker Compose installed.
- A DNS `A` record pointing at your server's public IP.

## Setup

```bash
git clone https://github.com/secondbrain-mcp/secondbrain-mcp.git
cd secondbrain-mcp
cp .env.example .env
```

Edit `.env`:

```bash
PUBLIC_URL=https://brain.yourdomain.com
DOMAIN=brain.yourdomain.com          # required for the HTTPS overlay
# optional: bind backend to the bridge network only (not 127.0.0.1)
BACKEND_BIND_HOST=127.0.0.1
MCP_BIND_HOST=127.0.0.1
```

Bring the stack up with both compose files:

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Caddy will:
1. Get a Let's Encrypt cert via HTTP-01 challenge on port 80.
2. Serve everything on port 443.
3. Reverse-proxy `/mcp/*` → `mcp-http:8468` (streaming-friendly, long timeouts).
4. Reverse-proxy everything else → `backend:8467`.

Verify:

```bash
curl https://brain.yourdomain.com/health
# → {"ok":true,"version":"0.1.0-dev",...}
```

Point your mobile app + MCP clients at `https://brain.yourdomain.com`.

## Staging certs (avoid Let's Encrypt rate limits while iterating)

Let's Encrypt production has a tight issuance limit (5 per week per
certificate name). If you're iterating, switch to staging:

```bash
CADDY_ACME_CA=https://acme-staging-v02.api.letsencrypt.org/directory \
  docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Your browser will warn about the cert (staging certs aren't in the trust
store). That's fine for testing. Remove `CADDY_ACME_CA` to get a real cert.

## Home network deployments (no public IP)

If you're hosting at home and can't open ports 80/443, use a tunnel:

### Cloudflare Tunnel

```bash
cloudflared tunnel create secondbrain
cloudflared tunnel route dns secondbrain brain.yourdomain.com
cloudflared tunnel run --url http://localhost:8467 secondbrain
```

Skip the `docker-compose.https.yml` overlay; Cloudflare terminates TLS.

### Tailscale Funnel

```bash
tailscale funnel 8467
```

Gives you a public HTTPS URL that routes to your local backend. No config
changes needed — Tailscale handles auth at the network layer.

## Firewall

If your VPS has `ufw`:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw deny 8467
sudo ufw deny 8468
```

Backend and MCP should not be reachable directly — only through Caddy.

## Renewing certs

Caddy handles renewal automatically. No cron needed.

## Troubleshooting

**`no such host` during ACME challenge:**
DNS hasn't propagated yet. Wait 5 minutes or use `dig +short brain.yourdomain.com`.

**`acme: timeout`:**
Port 80 is blocked. Check your firewall + cloud provider security group.

**`rate limited`:**
You hit Let's Encrypt's per-domain limit. Switch to staging (see above)
until you're done iterating, then flip to prod.
