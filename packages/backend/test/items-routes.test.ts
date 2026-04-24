import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createTestServer, injectSigned, makeDevice } from "./helpers.js";
import type { BuiltServer } from "../src/server.js";
import type { Device } from "../src/db/devices.js";

describe("items routes", () => {
  let built: BuiltServer & { close: () => Promise<void> };
  let device: Device;

  beforeEach(async () => {
    built = await createTestServer();
    device = makeDevice(built);
  });

  afterEach(async () => {
    await built.close();
  });

  describe("GET /search", () => {
    it("searches by query string (FTS)", async () => {
      built.items.insert({
        title: "Distributed Systems",
        text_extracted: "raft consensus",
      });
      built.items.insert({ title: "Baking Sourdough" });

      const res = await injectSigned(built.app, device, "GET", "/search?q=raft");
      expect(res.statusCode).toBe(200);
      const body = res.json() as { items: Array<{ title: string }> };
      expect(body.items.length).toBe(1);
      expect(body.items[0]?.title).toBe("Distributed Systems");
    });

    it("searches by tags", async () => {
      built.items.insert({ title: "A", tags: ["rust"] });
      built.items.insert({ title: "B", tags: ["cooking"] });

      const res = await injectSigned(built.app, device, "GET", "/search?tags=rust");
      expect(res.statusCode).toBe(200);
      const body = res.json() as { items: Array<{ title: string; tags: string[] }> };
      expect(body.items.length).toBe(1);
      expect(body.items[0]?.title).toBe("A");
      expect(body.items[0]?.tags).toContain("rust");
    });

    it("accepts a limit query param", async () => {
      for (let i = 0; i < 5; i++) built.items.insert({ title: `t${i}` });
      const res = await injectSigned(built.app, device, "GET", "/search?limit=2");
      expect(res.statusCode).toBe(200);
      const body = res.json() as { items: unknown[]; limit: number };
      expect(body.limit).toBe(2);
      expect(body.items.length).toBe(2);
    });
  });

  describe("GET /recent", () => {
    it("returns items newest-first", async () => {
      built.items.insert({ title: "old" });
      await new Promise((r) => setTimeout(r, 5));
      built.items.insert({ title: "new" });

      const res = await injectSigned(built.app, device, "GET", "/recent");
      expect(res.statusCode).toBe(200);
      const body = res.json() as { items: Array<{ title: string }> };
      expect(body.items.map((i) => i.title)).toEqual(["new", "old"]);
    });
  });

  describe("GET /items/:id", () => {
    it("returns the serialized item", async () => {
      const created = built.items.insert({
        title: "X",
        text_extracted: "body",
        tags: ["tag1"],
      });
      const res = await injectSigned(built.app, device, "GET", `/items/${created.id}`);
      expect(res.statusCode).toBe(200);
      const body = res.json() as { id: string; text: string; tags: string[] };
      expect(body.id).toBe(created.id);
      expect(body.text).toBe("body");
      expect(body.tags).toEqual(["tag1"]);
    });

    it("returns 404 for unknown id", async () => {
      const res = await injectSigned(built.app, device, "GET", "/items/missing");
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: "not_found" });
    });
  });

  describe("DELETE /items/:id", () => {
    it("deletes the item", async () => {
      const created = built.items.insert({ title: "X" });
      const res = await injectSigned(built.app, device, "DELETE", `/items/${created.id}`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ deleted: true });
      expect(built.items.getById(created.id)).toBeNull();
    });

    it("returns 404 for unknown id", async () => {
      const res = await injectSigned(built.app, device, "DELETE", "/items/none");
      expect(res.statusCode).toBe(404);
    });
  });

  describe("POST /notes", () => {
    it("auto-approves by default", async () => {
      const res = await injectSigned(built.app, device, "POST", "/notes", {
        text: "remember the milk",
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { id: string; review_status: string };
      expect(body.review_status).toBe("approved");
      const stored = built.items.getById(body.id);
      expect(stored?.source).toBe("mcp_client");
      expect(stored?.content_type).toBe("text/markdown");
    });

    it("routes to review when review=true", async () => {
      const res = await injectSigned(built.app, device, "POST", "/notes", {
        text: "tentative idea",
        review: true,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { review_status: string };
      expect(body.review_status).toBe("pending_review");
    });

    it("attaches tags", async () => {
      const res = await injectSigned(built.app, device, "POST", "/notes", {
        text: "idea",
        tags: ["mcp", "todo"],
      });
      const body = res.json() as { id: string };
      const tags = built.items.getTagsForItem(body.id);
      expect(tags.sort()).toEqual(["mcp", "todo"].sort());
    });

    it("rejects empty text", async () => {
      const res = await injectSigned(built.app, device, "POST", "/notes", { text: "" });
      expect(res.statusCode).toBe(400);
    });
  });
});
