import { createHmac, createHash } from "node:crypto";
import type { McpConfig } from "./config.js";

export interface CapturedItem {
  id: string;
  url: string | null;
  title: string | null;
  text: string | null;
  source: string;
  extraction_status: string;
  site_name: string | null;
  author: string | null;
  published_at: string | null;
  image_url: string | null;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface SearchResult {
  items: CapturedItem[];
  limit: number;
  offset: number;
}

export class BackendClient {
  constructor(private cfg: McpConfig) {}

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const bodyString = body === undefined ? "" : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    const bodyDigest = createHash("sha256").update(bodyString).digest("hex");
    // Sign over path only (no query string) to match the backend's HMAC
    // verification which strips the query before computing the expected sig.
    const signedPath = path.split("?")[0] ?? path;
    const payload = `${ts}.${method}.${signedPath}.${bodyDigest}`;
    const signature = createHmac("sha256", Buffer.from(this.cfg.secretKey, "utf8"))
      .update(payload)
      .digest("hex");

    const url = new URL(path, this.cfg.backendUrl).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);

    try {
      const res = await fetch(url, {
        method,
        headers: {
          "content-type": "application/json",
          "x-device-id": this.cfg.deviceId,
          "x-timestamp": String(ts),
          authorization: `Bearer ${signature}`,
        },
        body: body === undefined ? undefined : bodyString,
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`backend ${method} ${path} failed ${res.status}: ${text}`);
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        return (await res.json()) as T;
      }
      return (await res.text()) as unknown as T;
    } finally {
      clearTimeout(timer);
    }
  }

  search(params: {
    q?: string;
    tags?: string[];
    limit?: number;
    offset?: number;
    since?: string;
    source?: string;
  }): Promise<SearchResult> {
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.tags && params.tags.length) qs.set("tags", params.tags.join(","));
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    if (params.offset !== undefined) qs.set("offset", String(params.offset));
    if (params.since) qs.set("since", params.since);
    if (params.source) qs.set("source", params.source);
    const path = `/search${qs.size ? `?${qs.toString()}` : ""}`;
    return this.request<SearchResult>("GET", path);
  }

  recent(limit = 20, since?: string): Promise<{ items: CapturedItem[] }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (since) qs.set("since", since);
    return this.request<{ items: CapturedItem[] }>("GET", `/recent?${qs.toString()}`);
  }

  getItem(id: string): Promise<CapturedItem> {
    return this.request<CapturedItem>("GET", `/items/${encodeURIComponent(id)}`);
  }

  addNote(input: {
    text: string;
    title?: string;
    tags?: string[];
    review?: boolean;
  }): Promise<{ id: string; review_status: string }> {
    return this.request<{ id: string; review_status: string }>(
      "POST",
      "/notes",
      input,
    );
  }
}
