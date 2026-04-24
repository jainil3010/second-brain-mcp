import { describe, it, expect, beforeEach } from "vitest";
import { ItemsRepo } from "../src/db/items.js";
import { makeInMemoryDb } from "./helpers.js";
import type { DB } from "../src/db/index.js";

describe("ItemsRepo", () => {
  let db: DB;
  let items: ItemsRepo;

  beforeEach(() => {
    db = makeInMemoryDb();
    items = new ItemsRepo(db);
  });

  describe("insert / getById", () => {
    it("inserts a note and returns it via getById", () => {
      const created = items.insert({
        title: "Hello",
        text_extracted: "some body",
        source: "mobile-note",
        extraction_status: "ok",
      });

      expect(created.id).toBeDefined();
      expect(created.title).toBe("Hello");
      expect(created.text_extracted).toBe("some body");
      expect(created.review_status).toBe("approved");

      const fetched = items.getById(created.id);
      expect(fetched).not.toBeNull();
      expect(fetched?.id).toBe(created.id);
    });

    it("returns null for unknown id", () => {
      expect(items.getById("does-not-exist")).toBeNull();
    });

    it("applies default source and extraction_status", () => {
      const created = items.insert({ title: "x" });
      expect(created.source).toBe("mobile");
      expect(created.extraction_status).toBe("pending");
    });
  });

  describe("listRecent", () => {
    it("orders by created_at DESC and excludes pending_review", async () => {
      const a = items.insert({ title: "A" });
      // Small delay to ensure created_at differs at ms precision
      await new Promise((r) => setTimeout(r, 5));
      const b = items.insert({ title: "B" });
      await new Promise((r) => setTimeout(r, 5));
      const c = items.insert({ title: "C", review_status: "pending_review" });

      const recent = items.listRecent(10);
      const ids = recent.map((r) => r.id);
      expect(ids).toEqual([b.id, a.id]);
      expect(ids).not.toContain(c.id);
    });

    it("filters via sinceIso", async () => {
      items.insert({ title: "old" });
      await new Promise((r) => setTimeout(r, 5));
      const cutoff = new Date().toISOString();
      await new Promise((r) => setTimeout(r, 5));
      const fresh = items.insert({ title: "new" });

      const recent = items.listRecent(10, cutoff);
      expect(recent.map((r) => r.id)).toEqual([fresh.id]);
    });
  });

  describe("search by query (FTS5)", () => {
    it("finds items by title token", () => {
      const a = items.insert({ title: "Rust ownership and borrowing" });
      items.insert({ title: "Cooking pasta from scratch" });

      const hits = items.search({ query: "rust" });
      expect(hits.map((h) => h.id)).toContain(a.id);
      expect(hits.length).toBe(1);
    });

    it("finds items by body text", () => {
      items.insert({ title: "Post A", text_extracted: "functional reactive programming" });
      items.insert({ title: "Post B", text_extracted: "databases and storage" });

      const hits = items.search({ query: "reactive" });
      expect(hits.length).toBe(1);
      expect(hits[0]?.title).toBe("Post A");
    });

    it("returns empty for no matches", () => {
      items.insert({ title: "Only this" });
      const hits = items.search({ query: "zzznomatch" });
      expect(hits).toEqual([]);
    });

    it("sanitizes FTS special characters without throwing", () => {
      items.insert({ title: "Paren Test", text_extracted: "some text here" });
      // These tokens would normally be FTS operators
      expect(() => items.search({ query: 'paren - "test"' })).not.toThrow();
    });
  });

  describe("search by tags", () => {
    it("filters to items having any of the requested tags", () => {
      const a = items.insert({ title: "A", tags: ["rust", "systems"] });
      const b = items.insert({ title: "B", tags: ["cooking"] });
      items.insert({ title: "C", tags: ["bio"] });

      const rustOnly = items.search({ tags: ["rust"] });
      expect(rustOnly.map((i) => i.id)).toEqual([a.id]);

      const eitherOr = items.search({ tags: ["rust", "cooking"] });
      const ids = eitherOr.map((i) => i.id).sort();
      expect(ids).toEqual([a.id, b.id].sort());
    });

    it("ignores empty/whitespace tags", () => {
      items.insert({ title: "A", tags: ["rust"] });
      const hits = items.search({ tags: ["   ", ""] });
      // No valid tag filters → falls back to listing all approved items
      expect(hits.length).toBe(1);
    });
  });

  describe("search filters", () => {
    it("filters by source", () => {
      const mob = items.insert({ title: "m", source: "mobile-share" });
      items.insert({ title: "c", source: "mcp_client" });

      const hits = items.search({ source: "mobile-share" });
      expect(hits.map((i) => i.id)).toEqual([mob.id]);
    });

    it("filters by sinceIso", async () => {
      items.insert({ title: "old" });
      await new Promise((r) => setTimeout(r, 5));
      const since = new Date().toISOString();
      await new Promise((r) => setTimeout(r, 5));
      const fresh = items.insert({ title: "new" });

      const hits = items.search({ sinceIso: since });
      expect(hits.map((i) => i.id)).toEqual([fresh.id]);
    });

    it("hides pending_review items by default and surfaces them with flag", () => {
      const pending = items.insert({ title: "pending", review_status: "pending_review" });
      const approved = items.insert({ title: "approved" });

      const hidden = items.search({});
      expect(hidden.map((i) => i.id)).toEqual([approved.id]);

      const all = items.search({ includeReviewPending: true });
      const ids = all.map((i) => i.id).sort();
      expect(ids).toEqual([approved.id, pending.id].sort());
    });
  });

  describe("updateExtraction", () => {
    it("updates the listed fields and the updated_at timestamp", async () => {
      const created = items.insert({
        title: "Before",
        extraction_status: "pending",
      });

      await new Promise((r) => setTimeout(r, 10));

      items.updateExtraction(created.id, {
        title: "After",
        text_extracted: "body",
        extraction_status: "ok",
        extraction_error: null,
      });

      const updated = items.getById(created.id);
      expect(updated?.title).toBe("After");
      expect(updated?.text_extracted).toBe("body");
      expect(updated?.extraction_status).toBe("ok");
      expect(updated?.updated_at).not.toBe(created.updated_at);
    });

    it("no-ops an empty patch", () => {
      const c = items.insert({ title: "x" });
      expect(() => items.updateExtraction(c.id, {})).not.toThrow();
    });
  });

  describe("attachTag dedupe", () => {
    it("does not duplicate tags with the same name or casing", () => {
      const c = items.insert({ title: "x" });
      items.attachTag(c.id, "rust");
      items.attachTag(c.id, "Rust");
      items.attachTag(c.id, "RUST");
      items.attachTag(c.id, " rust ");

      const tags = items.getTagsForItem(c.id);
      expect(tags).toEqual(["rust"]);
    });

    it("ignores empty tags", () => {
      const c = items.insert({ title: "x" });
      items.attachTag(c.id, "   ");
      items.attachTag(c.id, "");
      expect(items.getTagsForItem(c.id)).toEqual([]);
    });
  });

  describe("findByUrl", () => {
    it("returns the matching item by URL", () => {
      const a = items.insert({ url: "https://example.com/a" });
      items.insert({ url: "https://example.com/b" });
      const found = items.findByUrl("https://example.com/a");
      expect(found?.id).toBe(a.id);
    });

    it("returns null when no URL match", () => {
      expect(items.findByUrl("https://nope.example")).toBeNull();
    });
  });

  describe("setReviewStatus", () => {
    it("transitions an item to approved", () => {
      const c = items.insert({ title: "x", review_status: "pending_review" });
      items.setReviewStatus(c.id, "approved");
      expect(items.getById(c.id)?.review_status).toBe("approved");
    });
  });

  describe("listPendingReview", () => {
    it("lists only pending_review items", () => {
      const a = items.insert({ title: "a", review_status: "pending_review" });
      items.insert({ title: "b" });
      const list = items.listPendingReview();
      expect(list.map((i) => i.id)).toEqual([a.id]);
    });
  });

  describe("delete cascade", () => {
    it("removes the item and its item_tags rows", () => {
      const c = items.insert({ title: "x", tags: ["a", "b"] });
      expect(items.getTagsForItem(c.id).length).toBe(2);

      const ok = items.delete(c.id);
      expect(ok).toBe(true);
      expect(items.getById(c.id)).toBeNull();

      const linkCount = (
        db.prepare("SELECT COUNT(*) AS n FROM item_tags WHERE item_id = ?").get(c.id) as {
          n: number;
        }
      ).n;
      expect(linkCount).toBe(0);
    });

    it("returns false when deleting a missing id", () => {
      expect(items.delete("none")).toBe(false);
    });
  });
});
