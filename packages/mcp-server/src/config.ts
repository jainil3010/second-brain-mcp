import { z } from "zod";

const McpConfigSchema = z.object({
  backendUrl: z.string().url(),
  deviceId: z.string().min(1),
  secretKey: z.string().min(1),
  timeoutMs: z.coerce.number().int().positive().default(15_000),
});

export type McpConfig = z.infer<typeof McpConfigSchema>;

export function loadMcpConfig(): McpConfig {
  const parsed = McpConfigSchema.safeParse({
    backendUrl: process.env.SECONDBRAIN_BACKEND_URL,
    deviceId: process.env.SECONDBRAIN_DEVICE_ID,
    secretKey: process.env.SECONDBRAIN_SECRET_KEY,
    timeoutMs: process.env.SECONDBRAIN_TIMEOUT_MS,
  });
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n  - ");
    const hint = [
      "secondbrain-mcp configuration error:",
      `  - ${missing}`,
      "",
      "Required environment variables:",
      "  SECONDBRAIN_BACKEND_URL   e.g. http://localhost:8467 or https://brain.example.com",
      "  SECONDBRAIN_DEVICE_ID     from the pair flow",
      "  SECONDBRAIN_SECRET_KEY    from the pair flow (protect this value)",
      "",
      "Run `secondbrain-cli pair` to obtain a device id + secret key.",
    ].join("\n");
    throw new Error(hint);
  }
  return parsed.data;
}
