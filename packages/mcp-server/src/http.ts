#!/usr/bin/env node
import { createServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadMcpConfig } from "./config.js";
import { BackendClient } from "./client.js";
import { registerTools } from "./tools.js";

const PORT = Number.parseInt(process.env.MCP_HTTP_PORT ?? "8468", 10);

async function main() {
  const cfg = loadMcpConfig();
  const backend = new BackendClient(cfg);

  const server = new Server(
    { name: "secondbrain-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  registerTools(server, backend);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless — session id in client header if set
  });
  await server.connect(transport);

  const httpServer = createServer(async (req, res) => {
    // Health probe
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, backend: cfg.backendUrl }));
      return;
    }
    try {
      await transport.handleRequest(req, res);
    } catch (e) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }
  });

  httpServer.listen(PORT, () => {
    process.stderr.write(
      `secondbrain-mcp (streamable HTTP) listening on http://0.0.0.0:${PORT} → ${cfg.backendUrl}\n`,
    );
  });

  const shutdown = async (signal: string) => {
    process.stderr.write(`shutdown signal=${signal}\n`);
    httpServer.close();
    try {
      await server.close();
    } catch {}
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  process.stderr.write(`fatal: ${(err as Error).message}\n`);
  process.exit(1);
});
