import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestServer, injectSigned, makeDevice } from "./helpers.js";
import type { BuiltServer } from "../src/server.js";
import type { Device } from "../src/db/devices.js";

// Stub out the URL extractor so /capture URL tests never make real network /
// DNS calls and never race the DB teardown. Each test can override via the
// exposed mock.
const extractUrlMock = vi.hoisted(() =>
  vi.fn(async (url: string) => ({
    status: "ok" as const,
    url,
    title: "Mocked Title",
    text: "Mocked body",
    siteName: null,
    author: null,
    publishedAt: null,
    imageUrl: null,
    contentType: "text/html",
    error: null,
    metadata: null,
  })),
);
vi.mock("../src/extract/index.js", () => ({
  extractUrl: extractUrlMock,
}));

describe("POST /capture", () => {
  let built: BuiltServer & { close: () => Promise<void> };
  let device: Device;

  beforeEach(async () => {
    extractUrlMock.mockClear();
    built = await createTestServer();
    device = makeDevice(built);
  });

  afterEach(async () => {
    // Let any fire-and-forget extraction promises drain so they don't race DB teardown.
    await new Promise((r) => setImmediate(r));
    await built.close();
    vi.restoreAllMocks();
  });

  it("stores a text-only note and returns extraction_status=ok", async () => {
    const res = await injectSigned(built.app, device, "POST", "/capture", {
      text: "A quick idea I want to remember",
      title: "Idea",
      tags: ["idea"],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { id: string; extraction_status: string };
    expect(body.id).toBeTruthy();
    expect(body.extraction_status).toBe("ok");

    const stored = built.items.getById(body.id);
    expect(stored?.title).toBe("Idea");
    expect(stored?.text_extracted).toContain("quick idea");
    expect(stored?.source).toBe("mobile-note");
    expect(built.items.getTagsForItem(body.id)).toEqual(["idea"]);
  });

  it("validates that either url or text is provided", async () => {
    const res = await injectSigned(built.app, device, "POST", "/capture", {});
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "bad_request" });
  });

  it("rejects invalid URLs via zod before dedupe runs", async () => {
    const res = await injectSigned(built.app, device, "POST", "/capture", {
      url: "not a url",
    });
    expect(res.statusCode).toBe(400);
  });

  it("dedupes URL captures (returns the existing id)", async () => {
    const url = "https://example.com/article-1";
    const first = await injectSigned(built.app, device, "POST", "/capture", { url });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as { id: string; extraction_status: string; deduped?: boolean };
    expect(firstBody.deduped).toBeUndefined();

    const second = await injectSigned(built.app, device, "POST", "/capture", { url });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json() as { id: string; deduped: boolean };
    expect(secondBody.deduped).toBe(true);
    expect(secondBody.id).toBe(firstBody.id);
  });

  it("sanitizes HTML in text-only notes", async () => {
    const res = await injectSigned(built.app, device, "POST", "/capture", {
      text: "<p>hello</p><script>alert(1)</script>",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { id: string };
    const stored = built.items.getById(body.id);
    expect(stored?.text_extracted).not.toContain("<script>");
    expect(stored?.text_extracted).not.toContain("alert(1)");
    expect(stored?.text_extracted).toContain("hello");
  });
});
