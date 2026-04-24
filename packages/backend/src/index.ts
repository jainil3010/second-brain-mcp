#!/usr/bin/env node
import { buildServer } from "./server.js";

async function main() {
  const { app, config, logger } = await buildServer();
  try {
    await app.listen({ host: "0.0.0.0", port: config.port });
    logger.info(
      {
        port: config.port,
        publicUrl: config.publicUrl,
        databasePath: config.databasePath,
      },
      "secondbrain-backend ready",
    );
  } catch (err) {
    logger.error({ err }, "failed to start server");
    process.exit(1);
  }

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "shutting down");
    try {
      await app.close();
    } catch (e) {
      logger.error({ err: (e as Error).message }, "error closing fastify");
    }
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
