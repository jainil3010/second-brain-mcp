import type { FastifyInstance } from "fastify";
import type { ItemsRepo } from "../db/items.js";

export async function reviewRoutes(
  app: FastifyInstance,
  opts: { items: ItemsRepo },
) {
  const { items } = opts;

  app.get("/review", async () => {
    const pending = items.listPendingReview(50);
    return {
      items: pending.map((p) => ({
        id: p.id,
        title: p.title,
        text: p.text_extracted,
        source: p.source,
        created_at: p.created_at,
      })),
    };
  });

  app.post<{ Params: { id: string } }>("/review/:id/approve", async (req, reply) => {
    const item = items.getById(req.params.id);
    if (!item) {
      reply.code(404);
      return { error: "not_found" };
    }
    items.setReviewStatus(item.id, "approved");
    return { id: item.id, review_status: "approved" };
  });

  app.post<{ Params: { id: string } }>("/review/:id/reject", async (req, reply) => {
    const item = items.getById(req.params.id);
    if (!item) {
      reply.code(404);
      return { error: "not_found" };
    }
    items.delete(item.id);
    return { id: item.id, deleted: true };
  });
}
