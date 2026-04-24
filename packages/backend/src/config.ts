import { z } from "zod";

const ConfigSchema = z.object({
  port: z.coerce.number().int().positive().default(8467),
  databasePath: z.string().default("./data/brain.db"),
  publicUrl: z.string().url().default("http://localhost:8467"),
  rateLimitCapturePerHour: z.coerce.number().int().positive().default(60),
  rateLimitSearchPerHour: z.coerce.number().int().positive().default(600),
  extractionTimeoutMs: z.coerce.number().int().positive().default(10_000),
  extractionMaxBytes: z.coerce.number().int().positive().default(5_242_880),
  mcpHttpEnabled: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  mcpHttpPort: z.coerce.number().int().positive().default(8468),
  logLevel: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  nodeEnv: z.enum(["development", "production", "test"]).default("development"),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(): Config {
  const parsed = ConfigSchema.safeParse({
    port: process.env.PORT,
    databasePath: process.env.DATABASE_PATH,
    publicUrl: process.env.PUBLIC_URL,
    rateLimitCapturePerHour: process.env.RATE_LIMIT_CAPTURE_PER_HOUR,
    rateLimitSearchPerHour: process.env.RATE_LIMIT_SEARCH_PER_HOUR,
    extractionTimeoutMs: process.env.EXTRACTION_TIMEOUT_MS,
    extractionMaxBytes: process.env.EXTRACTION_MAX_BYTES,
    mcpHttpEnabled: process.env.MCP_HTTP_ENABLED,
    mcpHttpPort: process.env.MCP_HTTP_PORT,
    logLevel: process.env.LOG_LEVEL,
    nodeEnv: process.env.NODE_ENV,
  });

  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${msg}`);
  }
  return parsed.data;
}
