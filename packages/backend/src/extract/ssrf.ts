import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

export class SSRFBlockedError extends Error {
  constructor(
    message: string,
    readonly code:
      | "invalid_url"
      | "disallowed_scheme"
      | "private_ip"
      | "resolve_failed"
      | "disallowed_port",
  ) {
    super(message);
    this.name = "SSRFBlockedError";
  }
}

const ALLOWED_SCHEMES = new Set(["https:", "http:"]);
// We allow http for dev convenience when target is localhost (filtered by IP check).
// In production the backend is behind its own perimeter; extraction traffic is outbound.
const DISALLOWED_PORTS = new Set<number>([
  // basic set of dangerous service ports — not exhaustive; IP check is the real guard
  22, 23, 25, 110, 143, 465, 587, 993, 995,
]);

export function isPrivateIp(addr: string): boolean {
  const family = isIP(addr);
  if (family === 0) return false;

  if (family === 4) {
    const parts = addr.split(".").map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 0) return true; // 0.0.0.0/8
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  // IPv6
  const norm = addr.toLowerCase();
  if (norm === "::1") return true;
  if (norm === "::") return true;
  if (norm.startsWith("fc") || norm.startsWith("fd")) return true; // ULA fc00::/7
  if (norm.startsWith("fe80:")) return true; // link-local fe80::/10
  if (norm.startsWith("ff")) return true; // multicast
  // IPv4-mapped: ::ffff:a.b.c.d
  const mapped = norm.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped && mapped[1]) return isPrivateIp(mapped[1]);
  return false;
}

export interface GuardedUrl {
  url: URL;
  resolvedIp: string;
}

export async function guardUrl(input: string): Promise<GuardedUrl> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new SSRFBlockedError(`invalid URL: ${input}`, "invalid_url");
  }
  if (!ALLOWED_SCHEMES.has(url.protocol)) {
    throw new SSRFBlockedError(
      `disallowed scheme: ${url.protocol}`,
      "disallowed_scheme",
    );
  }
  const port = url.port ? Number.parseInt(url.port, 10) : null;
  if (port !== null && DISALLOWED_PORTS.has(port)) {
    throw new SSRFBlockedError(`disallowed port: ${port}`, "disallowed_port");
  }

  let host = url.hostname;
  // Strip IPv6 brackets
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }

  let resolvedIp: string;
  if (isIP(host) !== 0) {
    resolvedIp = host;
  } else {
    try {
      const res = await lookup(host, { verbatim: true });
      resolvedIp = res.address;
    } catch (e) {
      throw new SSRFBlockedError(
        `DNS resolution failed for ${host}: ${(e as Error).message}`,
        "resolve_failed",
      );
    }
  }

  if (isPrivateIp(resolvedIp)) {
    throw new SSRFBlockedError(
      `resolved to private/reserved IP ${resolvedIp}`,
      "private_ip",
    );
  }

  return { url, resolvedIp };
}
