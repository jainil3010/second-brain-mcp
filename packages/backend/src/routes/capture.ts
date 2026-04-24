import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ItemsRepo } from "../db/items.js";
import type { Config } from "../config.js";
import type { Logger } from "../logger.js";
import { extractUrl } from "../extract/index.js";
import { sanitizeHtml, htmlToPlainText } from "../sanitize.js";

const CaptureSchema = z.object({
  url: z.string().url().optional(),
  title: z.string().max(2000).optional(),
  text: z.string().max(1_000_000).optional(),
  tags: z.array(z.string().min(1).max(64)).max(20).optional(),
  source: z.string().max(64).optional(), // e.g. "mobile-share-sheet"
  content_type: z.string().max(128).optional(),
}).refine((v) => v.url || v.text, {
  message: "either url or text is required",
});

export async function captureRoutes(
  app: FastifyInstance,
  opts: { items: ItemsRepo; config: Config; logger: Logger },
) {
  const { items, config, logger } = opts;

  app.post("/capture", async (req, reply) => {
    const parse = CaptureSchema.safeParse(req.body);
    if (!parse.success) {
      reply.code(400);
      return { error: "bad_request", details: parse.error.issues };
    }
    const input = parse.data;
    const deviceId = req.deviceId ?? null;

    if (input.url) {
      // Dedupe: if already captured, return existing item.
      const existing = items.findByUrl(input.url);
      if (existing) {
        return {
          id: existing.id,
          deduped: true,
          extraction_status: existing.extraction_status,
        };
      }

      // Insert pending, kick off extraction, return fast.
      const initialTags = input.tags ?? [];
      const created = items.insert({
        url: input.url,
        title: input.title ?? null,
        text_extracted: input.text ?? null,
        source: input.source ?? "mobile-share",
        extraction_status: "pending",
        device_id: deviceId,
        tags: initialTags,
      });

      // Fire-and-forget extraction (don't await — respond fast)
      extractUrl(input.url, config, logger)
        .then((result) => {
          items.updateExtraction(created.id, {
            title: result.title ?? input.title ?? null,
            text_extracted: result.text ?? input.text ?? null,
            extraction_status: result.status,
            extraction_error: result.error,
            content_type: result.contentType,
            site_name: result.siteName,
            author: result.author,
            published_at: result.publishedAt,
            image_url: result.imageUrl,
            metadata_json: result.metadata ? JSON.stringify(result.metadata) : null,
          });
        })
        .catch((e) => {
          logger.error({ err: e.message, itemId: created.id }, "extraction crashed");
          items.updateExtraction(created.id, {
            extraction_status: "failed",
            extraction_error: `crash:${e.message}`,
          });
        });

      return { id: created.id, extraction_status: "pending" };
    }

    // Text-only item (a note captured on mobile without a URL)
    const cleanText = input.text ? htmlToPlainText(sanitizeHtml(input.text)) : null;
    const created = items.insert({
      url: null,
      title: input.title ?? null,
      text_extracted: cleanText,
      source: input.source ?? "mobile-note",
      extraction_status: "ok",
      device_id: deviceId,
      tags: input.tags,
      content_type: input.content_type ?? "text/plain",
    });
    return { id: created.id, extraction_status: "ok" };
  });
}
