import type { FastifyInstance } from "fastify";
import type { DevicesRepo } from "../db/devices.js";

export async function devicesRoutes(
  app: FastifyInstance,
  opts: { devices: DevicesRepo },
) {
  const { devices } = opts;

  app.get("/devices", async () => {
    const rows = devices.listActive();
    return {
      devices: rows.map((d) => ({
        id: d.id,
        name: d.name,
        created_at: d.created_at,
        last_seen_at: d.last_seen_at,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>("/devices/:id", async (req, reply) => {
    const d = devices.getById(req.params.id);
    if (!d) {
      reply.code(404);
      return { error: "not_found" };
    }
    devices.revoke(d.id);
    return { id: d.id, revoked: true };
  });
}
