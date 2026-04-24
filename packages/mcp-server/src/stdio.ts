#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadMcpConfig } from "./config.js";
import { BackendClient } from "./client.js";
import { registerTools } from "./tools.js";

async function main() {
  const cfg = loadMcpConfig();
  const backend = new BackendClient(cfg);

  const server = new Server(
    { name: "secondbrain-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  registerTools(server, backend);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // log to stderr so it doesn't pollute stdio transport
  process.stderr.write(
    `secondbrain-mcp (stdio) connected to ${cfg.backendUrl} as device ${cfg.deviceId}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`fatal: ${(err as Error).message}\n`);
  process.exit(1);
});
