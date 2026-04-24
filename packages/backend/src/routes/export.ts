import type { FastifyInstance } from "fastify";
import type { ItemsRepo, Item } from "../db/items.js";

function itemToMarkdown(item: Item, tags: string[]): string {
  const lines: string[] = [];
  lines.push(`# ${item.title ?? "(untitled)"}`);
  lines.push("");
  if (item.url) lines.push(`- URL: ${item.url}`);
  lines.push(`- Captured: ${item.created_at}`);
  if (item.author) lines.push(`- Author: ${item.author}`);
  if (item.site_name) lines.push(`- Site: ${item.site_name}`);
  if (item.published_at) lines.push(`- Published: ${item.published_at}`);
  if (tags.length) lines.push(`- Tags: ${tags.join(", ")}`);
  lines.push(`- Source: ${item.source}`);
  lines.push("");
  if (item.text_extracted) {
    lines.push(item.text_extracted);
  }
  lines.push("");
  return lines.join("\n");
}

export async function exportRoutes(
  app: FastifyInstance,
  opts: { items: ItemsRepo },
) {
  const { items } = opts;

  app.get("/export/json", async (_req, reply) => {
    const rows = items.search({ limit: 10_000 });
    reply.header("content-type", "application/json");
    return {
      exported_at: new Date().toISOString(),
      count: rows.length,
      items: rows.map((r) => ({
        ...r,
        tags: items.getTagsForItem(r.id),
      })),
    };
  });

  app.get("/export/markdown", async (_req, reply) => {
    const rows = items.search({ limit: 10_000 });
    const bodies = rows.map((r) => itemToMarkdown(r, items.getTagsForItem(r.id)));
    const combined = [
      `# Second Brain export`,
      `Exported at: ${new Date().toISOString()}`,
      `Count: ${rows.length}`,
      "",
      ...bodies.map((b) => `${b}\n---\n`),
    ].join("\n");
    reply.header("content-type", "text/markdown; charset=utf-8");
    reply.header(
      "content-disposition",
      `attachment; filename="secondbrain-export-${new Date().toISOString().slice(0, 10)}.md"`,
    );
    return combined;
  });
}
