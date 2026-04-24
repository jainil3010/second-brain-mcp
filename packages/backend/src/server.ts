import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import sensible from "@fastify/sensible";
import { loadConfig, type Config } from "./config.js";
import { createLoggerOptions, createLogger, type Logger } from "./logger.js";
import { openDatabase } from "./db/index.js";
import type { DB } from "./db/index.js";
import { ItemsRepo } from "./db/items.js";
import { DevicesRepo } from "./db/devices.js";
import { registerHmacAuth } from "./auth/hmac.js";
import { pairRoutes } from "./routes/pair.js";
import { captureRoutes } from "./routes/capture.js";
import { itemsRoutes } from "./routes/items.js";
import { reviewRoutes } from "./routes/review.js";
import { exportRoutes } from "./routes/export.js";
import { devicesRoutes } from "./routes/devices.js";

export interface BuildOptions {
  config?: Partial<Config>;
  db?: DB; // allow tests to pass in-memory db
}

// We deliberately type `app` as the loose `FastifyInstance` alias so declaration
// emit doesn't leak better-sqlite3's private Database type or Fastify's
// logger-generic soup into consumers.
export interface BuiltServer {
  app: FastifyInstance;
  db: DB;
  items: ItemsRepo;
  devices: DevicesRepo;
  config: Config;
  logger: Logger;
}

export async function buildServer(opts: BuildOptions = {}): Promise<BuiltServer> {
  const config = opts.config ? { ...loadConfig(), ...opts.config } : loadConfig();
  // For migrations + app-level logging we use our own Pino instance.
  const logger = createLogger(config);
  const db = opts.db ?? openDatabase(config.databasePath, logger);

  const items = new ItemsRepo(db);
  const devices = new DevicesRepo(db);

  // Fastify builds its own logger from the options we pass; this keeps its
  // internal type parameters aligned. For our own logging in migrations and
  // background tasks we reuse `logger` directly.
  const app = Fastify({
    logger: createLoggerOptions(config),
    trustProxy: true,
    bodyLimit: 10 * 1024 * 1024, // 10 MB — plenty for notes + large article HTML
  });

  // Preserve raw body for HMAC signature verification.
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (req, body: string, done) => {
      (req as unknown as { rawBody: string }).rawBody = body;
      try {
        done(null, body.length ? JSON.parse(body) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  await app.register(sensible);
  await app.register(helmet, {
    contentSecurityPolicy: false, // this is an API; no HTML served
  });
  await app.register(cors, {
    origin: true, // permissive — devs self-host and choose their own front-end
    credentials: false,
  });
  await app.register(rateLimit, {
    global: false, // apply per-route below
  });

  // Public routes (no auth): health, pair
  app.get("/health", async () => ({
    ok: true,
    version: "0.1.0-dev",
    time: new Date().toISOString(),
    items: items.countAll(),
  }));

  app.get("/", async () => ({
    name: "secondbrain-mcp backend",
    version: "0.1.0-dev",
    docs: "https://github.com/secondbrain-mcp/secondbrain-mcp",
  }));

  // HMAC auth for everything that isn't explicitly whitelisted.
  registerHmacAuth(app, devices);

  await app.register(async (s) => {
    await pairRoutes(s, { devices, config });
  });

  // Authenticated routes — these all require the HMAC signed headers.
  await app.register(async (s) => {
    // Per-route rate limits for authed endpoints
    await s.register(rateLimit, {
      max: config.rateLimitCapturePerHour,
      timeWindow: "1 hour",
      keyGenerator: (req) =>
        (req.headers["x-device-id"] as string | undefined) ?? req.ip,
    });
    await captureRoutes(s, { items, config, logger });
  });

  await app.register(async (s) => {
    await s.register(rateLimit, {
      max: config.rateLimitSearchPerHour,
      timeWindow: "1 hour",
      keyGenerator: (req) =>
        (req.headers["x-device-id"] as string | undefined) ?? req.ip,
    });
    await itemsRoutes(s, { items });
  });

  await app.register(async (s) => {
    await reviewRoutes(s, { items });
  });

  await app.register(async (s) => {
    await exportRoutes(s, { items });
  });

  await app.register(async (s) => {
    await devicesRoutes(s, { devices });
  });

  return { app, db, items, devices, config, logger };
}
