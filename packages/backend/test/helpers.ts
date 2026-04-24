import { createHash, createHmac } from "node:crypto";
import Database from "better-sqlite3";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import type { FastifyInstance } from "fastify";
import type { Device } from "../src/db/devices.js";
import { buildServer, type BuiltServer } from "../src/server.js";
import type { DB } from "../src/db/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Create an in-memory SQLite DB with migrations applied, bypassing the logger
 * and file-system paths of the production openDatabase helper. Tests use this
 * to keep everything fast and deterministic.
 */
export function makeInMemoryDb(): DB {
  const db = new Database(":memory:");
  db.pragma("journal_mode = MEMORY");
  db.pragma("foreign_keys = ON");

  // migrations dir: packages/backend/migrations
  const migDir = resolve(__dirname, "..", "migrations");
  const files = readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  for (const file of files) {
    const sql = readFileSync(join(migDir, file), "utf8");
    db.exec(sql);
  }

  return db;
}

/**
 * Build a full Fastify server wired to an in-memory DB. Returns the BuiltServer
 * and a convenience `close()` function.
 */
export async function createTestServer(): Promise<BuiltServer & { close: () => Promise<void> }> {
  // Silence pino while buildServer spins up; we pass a config override and a
  // pre-built DB so buildServer never touches disk.
  const db = makeInMemoryDb();

  // buildServer calls loadConfig() which reads env; vitest.config sets safe test envs.
  const built = await buildServer({
    config: {
      nodeEnv: "test",
      logLevel: "error",
      databasePath: ":memory:",
    },
    db,
  });
  await built.app.ready();

  const close = async () => {
    await built.app.close();
    built.db.close();
  };

  return { ...built, close };
}

/**
 * Signature for the HMAC-protected routes. Returns headers that app.inject()
 * accepts.
 */
export function signedHeaders(
  device: Pick<Device, "id" | "secret_key">,
  method: string,
  path: string,
  body?: unknown,
  opts: { timestampSec?: number } = {},
): Record<string, string> {
  const bodyString =
    body === undefined || body === null
      ? ""
      : typeof body === "string"
        ? body
        : JSON.stringify(body);
  const ts = opts.timestampSec ?? Math.floor(Date.now() / 1000);
  const bodyDigest = createHash("sha256").update(bodyString).digest("hex");
  const payload = `${ts}.${method.toUpperCase()}.${path}.${bodyDigest}`;
  const sig = createHmac("sha256", Buffer.from(device.secret_key, "utf8"))
    .update(payload)
    .digest("hex");
  const h: Record<string, string> = {
    "content-type": "application/json",
    "x-device-id": device.id,
    "x-timestamp": String(ts),
    authorization: `Bearer ${sig}`,
  };
  return h;
}

/**
 * Helper to inject a signed request. Body is optional and JSON.stringified for
 * the signature just like the real client would.
 */
export async function injectSigned(
  app: FastifyInstance,
  device: Pick<Device, "id" | "secret_key">,
  method: "GET" | "POST" | "DELETE" | "PUT",
  url: string,
  body?: unknown,
) {
  // For the HMAC signature the path excludes the querystring
  const path = url.split("?")[0] ?? url;
  const headers = signedHeaders(device, method, path, body);
  return app.inject({
    method,
    url,
    headers,
    ...(body !== undefined ? { payload: body } : {}),
  });
}

/**
 * Create + immediately confirm a device for HMAC tests. Shortcut around the
 * pair flow for when a test only needs authenticated credentials.
 */
export function makeDevice(built: BuiltServer, name = "test-device"): Device {
  const { id, secret } = built.devices.createPairRequest();
  const device = built.devices.consumePairRequest(id, secret, name);
  if (!device) throw new Error("failed to mint test device");
  return device;
}

export function quietLogger() {
  return pino({ level: "silent" });
}
