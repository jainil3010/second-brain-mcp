import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ItemsRepo, Item } from "../db/items.js";

function serialize(item: Item, tags: string[]) {
  return {
    id: item.id,
    url: item.url,
    title: item.title,
    text: item.text_extracted,
    source: item.source,
    extraction_status: item.extraction_status,
    extraction_error: item.extraction_error,
    site_name: item.site_name,
    author: item.author,
    published_at: item.published_at,
    image_url: item.image_url,
    content_type: item.content_type,
    review_status: item.review_status,
    tags,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

export async function itemsRoutes(
  app: FastifyInstance,
  opts: { items: ItemsRepo },
) {
  const { items } = opts;

  const SearchQuery = z.object({
    q: z.string().optional(),
    tags: z.string().optional(), // comma-separated
    limit: z.coerce.number().int().positive().max(200).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    source: z.string().optional(),
    since: z.string().optional(), // ISO date
  });

  app.get("/search", async (req, reply) => {
    const parse = SearchQuery.safeParse(req.query);
    if (!parse.success) {
      reply.code(400);
      return { error: "bad_request", details: parse.error.issues };
    }
    const q = parse.data;
    const tags = q.tags ? q.tags.split(",").map((t) => t.trim()).filter(Boolean) : undefined;
    const rows = items.search({
      query: q.q,
      tags,
      limit: q.limit,
      offset: q.offset,
      source: q.source,
      sinceIso: q.since,
    });
    return {
      items: rows.map((r) => serialize(r, items.getTagsForItem(r.id))),
      limit: q.limit,
      offset: q.offset,
    };
  });

  const RecentQuery = z.object({
    limit: z.coerce.number().int().positive().max(200).default(20),
    since: z.string().optional(),
  });

  app.get("/recent", async (req, reply) => {
    const parse = RecentQuery.safeParse(req.query);
    if (!parse.success) {
      reply.code(400);
      return { error: "bad_request", details: parse.error.issues };
    }
    const rows = items.listRecent(parse.data.limit, parse.data.since);
    return {
      items: rows.map((r) => serialize(r, items.getTagsForItem(r.id))),
    };
  });

  app.get<{ Params: { id: string } }>("/items/:id", async (req, reply) => {
    const item = items.getById(req.params.id);
    if (!item) {
      reply.code(404);
      return { error: "not_found" };
    }
    return serialize(item, items.getTagsForItem(item.id));
  });

  app.delete<{ Params: { id: string } }>("/items/:id", async (req, reply) => {
    const ok = items.delete(req.params.id);
    if (!ok) {
      reply.code(404);
      return { error: "not_found" };
    }
    return { deleted: true };
  });

  const NoteSchema = z.object({
    text: z.string().min(1).max(1_000_000),
    title: z.string().max(2000).optional(),
    tags: z.array(z.string().min(1).max(64)).max(20).optional(),
    source: z.string().max(64).default("mcp_client"),
    review: z.boolean().default(false),
  });

  // Used by the MCP server's add_note tool. Writes via MCP get review_status=pending_review
  // by default unless source is mobile-note.
  app.post("/notes", async (req, reply) => {
    const parse = NoteSchema.safeParse(req.body);
    if (!parse.success) {
      reply.code(400);
      return { error: "bad_request", details: parse.error.issues };
    }
    const n = parse.data;
    const item = items.insert({
      url: null,
      title: n.title ?? null,
      text_extracted: n.text,
      source: n.source,
      extraction_status: "ok",
      content_type: "text/markdown",
      review_status: n.review ? "pending_review" : "approved",
      device_id: req.deviceId ?? null,
      tags: n.tags,
    });
    return { id: item.id, review_status: item.review_status };
  });
}
