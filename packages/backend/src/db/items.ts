import { randomUUID } from "node:crypto";
import type { DB } from "./index.js";

export interface Item {
  id: string;
  url: string | null;
  title: string | null;
  text_extracted: string | null;
  source: string;
  extraction_status: "pending" | "ok" | "partial" | "failed";
  extraction_error: string | null;
  content_type: string | null;
  site_name: string | null;
  author: string | null;
  published_at: string | null;
  image_url: string | null;
  metadata_json: string | null;
  review_status: "approved" | "pending_review";
  device_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InsertItemInput {
  url?: string | null;
  title?: string | null;
  text_extracted?: string | null;
  source?: string;
  extraction_status?: Item["extraction_status"];
  extraction_error?: string | null;
  content_type?: string | null;
  site_name?: string | null;
  author?: string | null;
  published_at?: string | null;
  image_url?: string | null;
  metadata_json?: string | null;
  review_status?: Item["review_status"];
  device_id?: string | null;
  tags?: string[];
}

export interface SearchOptions {
  query?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
  source?: string;
  sinceIso?: string;
  includeReviewPending?: boolean;
}

export class ItemsRepo {
  constructor(private db: DB) {}

  insert(input: InsertItemInput): Item {
    const id = randomUUID();
    const now = new Date().toISOString();
    const tags = input.tags ?? [];

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO items (
            id, url, title, text_extracted, source, extraction_status,
            extraction_error, content_type, site_name, author, published_at,
            image_url, metadata_json, review_status, device_id, created_at, updated_at
          ) VALUES (
            @id, @url, @title, @text_extracted, @source, @extraction_status,
            @extraction_error, @content_type, @site_name, @author, @published_at,
            @image_url, @metadata_json, @review_status, @device_id, @now, @now
          )`,
        )
        .run({
          id,
          url: input.url ?? null,
          title: input.title ?? null,
          text_extracted: input.text_extracted ?? null,
          source: input.source ?? "mobile",
          extraction_status: input.extraction_status ?? "pending",
          extraction_error: input.extraction_error ?? null,
          content_type: input.content_type ?? null,
          site_name: input.site_name ?? null,
          author: input.author ?? null,
          published_at: input.published_at ?? null,
          image_url: input.image_url ?? null,
          metadata_json: input.metadata_json ?? null,
          review_status: input.review_status ?? "approved",
          device_id: input.device_id ?? null,
          now,
        });

      for (const tagName of tags) {
        this.attachTag(id, tagName);
      }
    });
    tx();

    const row = this.getById(id);
    if (!row) throw new Error("failed to insert item");
    return row;
  }

  attachTag(itemId: string, tagName: string): void {
    const clean = tagName.trim().toLowerCase();
    if (!clean) return;
    this.db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(clean);
    const tag = this.db.prepare("SELECT id FROM tags WHERE name = ?").get(clean) as
      | { id: number }
      | undefined;
    if (!tag) return;
    this.db
      .prepare("INSERT OR IGNORE INTO item_tags (item_id, tag_id) VALUES (?, ?)")
      .run(itemId, tag.id);
  }

  getById(id: string): Item | null {
    const row = this.db.prepare("SELECT * FROM items WHERE id = ?").get(id) as Item | undefined;
    return row ?? null;
  }

  getTagsForItem(id: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT t.name AS name FROM tags t
         JOIN item_tags it ON it.tag_id = t.id
         WHERE it.item_id = ?
         ORDER BY t.name ASC`,
      )
      .all(id) as { name: string }[];
    return rows.map((r) => r.name);
  }

  updateExtraction(
    id: string,
    patch: Partial<
      Pick<
        Item,
        | "title"
        | "text_extracted"
        | "extraction_status"
        | "extraction_error"
        | "content_type"
        | "site_name"
        | "author"
        | "published_at"
        | "image_url"
        | "metadata_json"
      >
    >,
  ): void {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (keys.length === 0) return;
    const setSql = keys.map((k) => `${k} = @${k}`).join(", ");
    this.db
      .prepare(
        `UPDATE items SET ${setSql}, updated_at = @now WHERE id = @id`,
      )
      .run({ ...patch, id, now: new Date().toISOString() });
  }

  listRecent(limit = 20, sinceIso?: string): Item[] {
    const stmt = sinceIso
      ? this.db.prepare(
          `SELECT * FROM items
           WHERE review_status = 'approved' AND created_at > ?
           ORDER BY created_at DESC LIMIT ?`,
        )
      : this.db.prepare(
          `SELECT * FROM items WHERE review_status = 'approved'
           ORDER BY created_at DESC LIMIT ?`,
        );
    const rows = sinceIso ? stmt.all(sinceIso, limit) : stmt.all(limit);
    return rows as Item[];
  }

  search(opts: SearchOptions): Item[] {
    const limit = Math.min(opts.limit ?? 20, 200);
    const offset = opts.offset ?? 0;

    const where: string[] = [];
    const params: Record<string, unknown> = { limit, offset };

    if (!opts.includeReviewPending) {
      where.push("items.review_status = 'approved'");
    }
    if (opts.source) {
      where.push("items.source = @source");
      params.source = opts.source;
    }
    if (opts.sinceIso) {
      where.push("items.created_at > @since");
      params.since = opts.sinceIso;
    }

    let joinFts = "";
    if (opts.query && opts.query.trim().length > 0) {
      joinFts = "JOIN items_fts ON items_fts.rowid = items.rowid";
      where.push("items_fts MATCH @ftsQuery");
      params.ftsQuery = sanitizeFtsQuery(opts.query);
    }

    let joinTags = "";
    if (opts.tags && opts.tags.length > 0) {
      const names = opts.tags.map((t) => t.trim().toLowerCase()).filter(Boolean);
      if (names.length > 0) {
        const placeholders = names.map((_, i) => `@tag${i}`).join(", ");
        names.forEach((n, i) => {
          params[`tag${i}`] = n;
        });
        joinTags = `
          JOIN item_tags it ON it.item_id = items.id
          JOIN tags t ON t.id = it.tag_id AND t.name IN (${placeholders})
        `;
      }
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const order = opts.query ? "ORDER BY rank" : "ORDER BY items.created_at DESC";

    const sql = `
      SELECT DISTINCT items.* FROM items
      ${joinFts}
      ${joinTags}
      ${whereSql}
      ${order}
      LIMIT @limit OFFSET @offset
    `;

    return this.db.prepare(sql).all(params) as Item[];
  }

  findByUrl(url: string): Item | null {
    const row = this.db.prepare("SELECT * FROM items WHERE url = ? LIMIT 1").get(url) as
      | Item
      | undefined;
    return row ?? null;
  }

  setReviewStatus(id: string, status: Item["review_status"]): void {
    this.db
      .prepare(
        "UPDATE items SET review_status = ?, updated_at = ? WHERE id = ?",
      )
      .run(status, new Date().toISOString(), id);
  }

  listPendingReview(limit = 50): Item[] {
    return this.db
      .prepare(
        `SELECT * FROM items WHERE review_status = 'pending_review'
         ORDER BY created_at ASC LIMIT ?`,
      )
      .all(limit) as Item[];
  }

  countAll(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number };
    return row.n;
  }

  delete(id: string): boolean {
    const info = this.db.prepare("DELETE FROM items WHERE id = ?").run(id);
    return info.changes > 0;
  }
}

function sanitizeFtsQuery(q: string): string {
  // FTS5 syntax is powerful but also treats chars like " - : ( ) specially.
  // We split on whitespace, drop tokens that are empty or look risky, then
  // quote each to treat as a phrase. Users get AND-of-terms semantics.
  const tokens = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (tokens.length === 0) return '""';
  return tokens.map((t) => `"${t.replace(/"/g, "")}"`).join(" ");
}
