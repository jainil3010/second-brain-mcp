import type { FastifyInstance } from "fastify";
import { z } from "zod";
import qrcode from "qrcode";
import type { DevicesRepo } from "../db/devices.js";
import type { Config } from "../config.js";

export async function pairRoutes(
  app: FastifyInstance,
  opts: { devices: DevicesRepo; config: Config },
) {
  const { devices, config } = opts;

  // Create a pair request. Returns a payload the mobile app scans.
  app.get("/pair", async () => {
    const { id, secret } = devices.createPairRequest();
    const payload = {
      kind: "secondbrain-pair",
      version: 1,
      backend_url: config.publicUrl,
      pair_id: id,
      pair_secret: secret,
    };
    const payloadJson = JSON.stringify(payload);
    const dataUrl = await qrcode.toDataURL(payloadJson, { margin: 1, scale: 6 });
    return {
      pair_id: id,
      pair_secret: secret,
      backend_url: config.publicUrl,
      qr_data_url: dataUrl,
      qr_payload: payloadJson,
      expires_in_seconds: 300,
    };
  });

  // Render the QR as a PNG for browser setup flow
  app.get<{ Params: { id: string } }>("/pair/qr/:id", async (req, reply) => {
    // This endpoint is just a convenience viewer.
    // The real secret is only returned by /pair. Scanning requires the already-issued secret.
    reply.code(404).send({ error: "ephemeral_qr_only_available_via_/pair" });
    return;
  });

  // Confirm pairing. Client POSTs pair_id + pair_secret + device_name.
  // We respond with device_id + secret_key — the app stores these.
  const ConfirmSchema = z.object({
    pair_id: z.string().min(1),
    pair_secret: z.string().min(1),
    device_name: z.string().min(1).max(64),
  });

  app.post("/pair/confirm", async (req, reply) => {
    const parse = ConfirmSchema.safeParse(req.body);
    if (!parse.success) {
      reply.code(400);
      return { error: "bad_request", details: parse.error.issues };
    }
    const { pair_id, pair_secret, device_name } = parse.data;
    const device = devices.consumePairRequest(pair_id, pair_secret, device_name);
    if (!device) {
      reply.code(400);
      return { error: "invalid_or_expired_pair" };
    }
    return {
      device_id: device.id,
      secret_key: device.secret_key,
      name: device.name,
      backend_url: config.publicUrl,
    };
  });
}
