import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { DevicesRepo } from "../db/devices.js";

const HMAC_SKEW_SECONDS = 300; // 5 minutes

declare module "fastify" {
  interface FastifyRequest {
    deviceId?: string;
  }
}

const UNAUTHENTICATED_PATHS = new Set<string>([
  "/",
  "/health",
  "/pair",
  "/pair/confirm",
  "/favicon.ico",
]);

function isUnauthenticated(path: string): boolean {
  if (UNAUTHENTICATED_PATHS.has(path)) return true;
  if (path.startsWith("/pair/qr/")) return true;
  return false;
}

/**
 * HMAC authentication middleware.
 *
 * Client signs:
 *   payload = `${timestamp}.${METHOD}.${path}.${sha256hex(body)}`
 *   signature = HMAC-SHA256(device_secret_key, payload)  as hex
 *
 * Required request headers:
 *   X-Device-Id: <device id>
 *   X-Timestamp: <unix seconds>
 *   Authorization: Bearer <hex_hmac>
 *
 * The body digest is sha256 of the raw request body bytes.
 * Empty body => sha256 of empty string.
 */
export function registerHmacAuth(app: FastifyInstance, devices: DevicesRepo): void {
  app.addHook("preHandler", async (req: FastifyRequest, reply: FastifyReply) => {
    const path = (req.raw.url ?? "").split("?")[0] ?? "";
    if (isUnauthenticated(path)) return;

    const deviceId = (req.headers["x-device-id"] as string | undefined)?.trim();
    const ts = (req.headers["x-timestamp"] as string | undefined)?.trim();
    const auth = (req.headers.authorization as string | undefined) ?? "";

    if (!deviceId || !ts || !auth.startsWith("Bearer ")) {
      reply.code(401).send({ error: "missing_auth" });
      return;
    }

    const tsNum = Number.parseInt(ts, 10);
    if (!Number.isFinite(tsNum)) {
      reply.code(401).send({ error: "bad_timestamp" });
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - tsNum) > HMAC_SKEW_SECONDS) {
      reply.code(401).send({ error: "timestamp_skew" });
      return;
    }

    const device = devices.getById(deviceId);
    if (!device || device.revoked_at) {
      reply.code(401).send({ error: "unknown_device" });
      return;
    }

    const rawBody = (req as unknown as { rawBody?: Buffer | string }).rawBody ?? "";
    const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
    const expected = computeSignature(
      device.secret_key,
      tsNum,
      req.method,
      path,
      bodyString,
    );

    const presentedHex = auth.slice("Bearer ".length).trim();
    let presented: Buffer;
    try {
      presented = Buffer.from(presentedHex, "hex");
    } catch {
      reply.code(401).send({ error: "bad_signature" });
      return;
    }

    const expectedBuf = Buffer.from(expected, "hex");
    if (
      presented.length !== expectedBuf.length ||
      !timingSafeEqual(presented, expectedBuf)
    ) {
      reply.code(401).send({ error: "bad_signature" });
      return;
    }

    req.deviceId = deviceId;
    devices.touch(deviceId);
  });
}

export function computeSignature(
  secretKeyBase64Url: string,
  timestampSec: number,
  method: string,
  path: string,
  bodyString: string,
): string {
  const bodyDigest = createHash("sha256").update(bodyString).digest("hex");
  const payload = `${timestampSec}.${method.toUpperCase()}.${path}.${bodyDigest}`;
  return createHmac("sha256", Buffer.from(secretKeyBase64Url, "utf8"))
    .update(payload)
    .digest("hex");
}
