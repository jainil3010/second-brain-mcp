import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { BackendClient } from "../src/client.js";
import type { McpConfig } from "../src/config.js";

const CFG: McpConfig = {
  backendUrl: "http://127.0.0.1:8467",
  deviceId: "device-abc",
  secretKey: "super-secret-key",
  timeoutMs: 5000,
};

function expectedSignature(
  secretKey: string,
  ts: number,
  method: string,
  path: string,
  bodyString: string,
): string {
  const bodyDigest = createHash("sha256").update(bodyString).digest("hex");
  const payload = `${ts}.${method}.${path}.${bodyDigest}`;
  return createHmac("sha256", Buffer.from(secretKey, "utf8")).update(payload).digest("hex");
}

/**
 * Create a fetch mock that captures the request and returns a JSON response.
 */
function mockFetch(response: unknown, opts: { status?: number; contentType?: string } = {}) {
  const status = opts.status ?? 200;
  const contentType = opts.contentType ?? "application/json";
  const bodyText =
    typeof response === "string" ? response : JSON.stringify(response);
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    return new Response(bodyText, {
      status,
      headers: { "content-type": contentType },
    });
  });
}

describe("BackendClient", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sends required HMAC headers for GET", async () => {
    const mock = mockFetch({ items: [], limit: 20, offset: 0 });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await client.search({ q: "rust" });

    expect(mock).toHaveBeenCalledOnce();
    const [url, init] = mock.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:8467/search?q=rust");

    const headers = init?.headers as Record<string, string>;
    expect(headers["x-device-id"]).toBe(CFG.deviceId);
    expect(headers["content-type"]).toBe("application/json");
    expect(headers.authorization.startsWith("Bearer ")).toBe(true);

    const ts = Number.parseInt(headers["x-timestamp"]!, 10);
    expect(Number.isFinite(ts)).toBe(true);

    // Backend strips query string from path before HMAC verification, so the
    // client signs over the path without query — they must match.
    const expected = expectedSignature(CFG.secretKey, ts, "GET", "/search", "");
    expect(headers.authorization).toBe(`Bearer ${expected}`);
  });

  it("signs POST body correctly", async () => {
    const mock = mockFetch({ id: "note-1", review_status: "approved" });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await client.addNote({ text: "hello" });

    const [url, init] = mock.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:8467/notes");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ text: "hello" }));

    const headers = init?.headers as Record<string, string>;
    const ts = Number.parseInt(headers["x-timestamp"]!, 10);
    const expected = expectedSignature(
      CFG.secretKey,
      ts,
      "POST",
      "/notes",
      JSON.stringify({ text: "hello" }),
    );
    expect(headers.authorization).toBe(`Bearer ${expected}`);
  });

  it("builds search URL with tags and since", async () => {
    const mock = mockFetch({ items: [], limit: 20, offset: 0 });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await client.search({ q: "rust", tags: ["systems", "lang"], limit: 5, since: "2025-01-01" });

    const [url] = mock.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname).toBe("/search");
    expect(u.searchParams.get("q")).toBe("rust");
    expect(u.searchParams.get("tags")).toBe("systems,lang");
    expect(u.searchParams.get("limit")).toBe("5");
    expect(u.searchParams.get("since")).toBe("2025-01-01");
  });

  it("builds /recent URL", async () => {
    const mock = mockFetch({ items: [] });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await client.recent(7, "2025-01-01");

    const [url] = mock.mock.calls[0]!;
    const u = new URL(String(url));
    expect(u.pathname).toBe("/recent");
    expect(u.searchParams.get("limit")).toBe("7");
    expect(u.searchParams.get("since")).toBe("2025-01-01");
  });

  it("URL-encodes the getItem id", async () => {
    const mock = mockFetch({ id: "abc/def" });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await client.getItem("abc/def");

    const [url] = mock.mock.calls[0]!;
    expect(String(url)).toContain("/items/abc%2Fdef");
  });

  it("throws with informative message on 4xx", async () => {
    const mock = mockFetch({ error: "not_found" }, { status: 404 });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await expect(client.getItem("nope")).rejects.toThrow(/failed 404/);
  });

  it("throws on 5xx", async () => {
    const mock = mockFetch("server error", { status: 500, contentType: "text/plain" });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    await expect(client.recent()).rejects.toThrow(/failed 500/);
  });

  it("returns parsed JSON on success", async () => {
    const mock = mockFetch({ items: [{ id: "x", title: "hi" }], limit: 10, offset: 0 });
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(mock as never);

    const client = new BackendClient(CFG);
    const res = await client.search({ q: "hi" });
    expect(res.items[0]?.id).toBe("x");
  });
});
