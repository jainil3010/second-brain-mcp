#!/usr/bin/env node
/**
 * secondbrain-cli — small convenience CLI for setup and admin tasks.
 *
 * Usage:
 *   secondbrain-cli pair [--backend-url http://localhost:8467] [--name "Laptop"]
 *   secondbrain-cli review [--backend-url ...] [--device-id ... --secret-key ...]
 *   secondbrain-cli ping   [--backend-url http://localhost:8467]
 */
import { createHmac, createHash } from "node:crypto";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";

type Args = Record<string, string | boolean>;

function parseArgs(argv: string[]): { command: string; args: Args } {
  const [, , command = "help", ...rest] = argv;
  const args: Args = {};
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (!tok) continue;
    if (tok.startsWith("--")) {
      const key = tok.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return { command, args };
}

function firstString(args: Args, key: string, env?: string, fallback?: string): string | undefined {
  const v = args[key];
  if (typeof v === "string" && v.length > 0) return v;
  if (env && process.env[env]) return process.env[env];
  return fallback;
}

async function cmdPair(args: Args) {
  const backendUrl = firstString(
    args,
    "backend-url",
    "SECONDBRAIN_BACKEND_URL",
    "http://localhost:8467",
  )!;
  const defaultName = firstString(args, "name", undefined, "My Device")!;

  stdout.write(`Contacting backend ${backendUrl}...\n`);
  const pairRes = await fetch(new URL("/pair", backendUrl).toString());
  if (!pairRes.ok) {
    throw new Error(`pair failed: ${pairRes.status} ${await pairRes.text()}`);
  }
  const pair = (await pairRes.json()) as {
    pair_id: string;
    pair_secret: string;
    backend_url: string;
    qr_payload: string;
    expires_in_seconds: number;
  };

  stdout.write(
    `\nPair request created.\nValid for ${pair.expires_in_seconds} seconds.\n\n`,
  );
  stdout.write(`Scan this payload from your mobile app (or type it in):\n`);
  stdout.write(`\n${pair.qr_payload}\n\n`);

  const rl = readline.createInterface({ input: stdin, output: stdout });
  const name = (await rl.question(`Device name [${defaultName}]: `)) || defaultName;
  rl.close();

  const confirmRes = await fetch(new URL("/pair/confirm", backendUrl).toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      pair_id: pair.pair_id,
      pair_secret: pair.pair_secret,
      device_name: name,
    }),
  });
  if (!confirmRes.ok) {
    throw new Error(`confirm failed: ${confirmRes.status} ${await confirmRes.text()}`);
  }
  const device = (await confirmRes.json()) as {
    device_id: string;
    secret_key: string;
    name: string;
  };

  stdout.write(`\nPaired! Export these into your MCP client env:\n\n`);
  stdout.write(`export SECONDBRAIN_BACKEND_URL=${backendUrl}\n`);
  stdout.write(`export SECONDBRAIN_DEVICE_ID=${device.device_id}\n`);
  stdout.write(`export SECONDBRAIN_SECRET_KEY=${device.secret_key}\n\n`);
  stdout.write(
    `Then add to your Claude Desktop config (claude_desktop_config.json):\n\n`,
  );
  stdout.write(
    JSON.stringify(
      {
        mcpServers: {
          secondbrain: {
            command: "npx",
            args: ["-y", "@secondbrain/mcp-server"],
            env: {
              SECONDBRAIN_BACKEND_URL: backendUrl,
              SECONDBRAIN_DEVICE_ID: device.device_id,
              SECONDBRAIN_SECRET_KEY: device.secret_key,
            },
          },
        },
      },
      null,
      2,
    ),
  );
  stdout.write(`\n`);
}

async function cmdPing(args: Args) {
  const backendUrl = firstString(
    args,
    "backend-url",
    "SECONDBRAIN_BACKEND_URL",
    "http://localhost:8467",
  )!;
  const res = await fetch(new URL("/health", backendUrl).toString());
  const body = await res.json();
  stdout.write(`${JSON.stringify(body, null, 2)}\n`);
}

async function cmdReview(args: Args) {
  const backendUrl = firstString(
    args,
    "backend-url",
    "SECONDBRAIN_BACKEND_URL",
    "http://localhost:8467",
  )!;
  const deviceId = firstString(args, "device-id", "SECONDBRAIN_DEVICE_ID")!;
  const secretKey = firstString(args, "secret-key", "SECONDBRAIN_SECRET_KEY")!;

  const sign = (method: string, path: string, body = "") => {
    const ts = Math.floor(Date.now() / 1000);
    const digest = createHash("sha256").update(body).digest("hex");
    const payload = `${ts}.${method.toUpperCase()}.${path}.${digest}`;
    const sig = createHmac("sha256", Buffer.from(secretKey, "utf8"))
      .update(payload)
      .digest("hex");
    return {
      "x-device-id": deviceId,
      "x-timestamp": String(ts),
      authorization: `Bearer ${sig}`,
      "content-type": "application/json",
    };
  };

  const listRes = await fetch(new URL("/review", backendUrl).toString(), {
    headers: sign("GET", "/review"),
  });
  const body = (await listRes.json()) as {
    items: { id: string; title: string | null; text: string | null; created_at: string }[];
  };

  if (body.items.length === 0) {
    stdout.write("No items pending review.\n");
    return;
  }

  const rl = readline.createInterface({ input: stdin, output: stdout });
  for (const item of body.items) {
    stdout.write(`\n--- ${item.id} (${item.created_at}) ---\n`);
    if (item.title) stdout.write(`title: ${item.title}\n`);
    if (item.text) stdout.write(`${item.text.slice(0, 500)}\n`);
    const answer = (await rl.question("approve / reject / skip? [a/r/s] ")).trim().toLowerCase();
    if (answer === "a") {
      const path = `/review/${encodeURIComponent(item.id)}/approve`;
      const r = await fetch(new URL(path, backendUrl).toString(), {
        method: "POST",
        headers: sign("POST", path),
      });
      stdout.write(r.ok ? "approved.\n" : `err: ${await r.text()}\n`);
    } else if (answer === "r") {
      const path = `/review/${encodeURIComponent(item.id)}/reject`;
      const r = await fetch(new URL(path, backendUrl).toString(), {
        method: "POST",
        headers: sign("POST", path),
      });
      stdout.write(r.ok ? "rejected.\n" : `err: ${await r.text()}\n`);
    } else {
      stdout.write("skipped.\n");
    }
  }
  rl.close();
}

function cmdHelp() {
  stdout.write(
    `secondbrain-cli — manage your Second Brain backend.

Usage:
  secondbrain-cli pair    [--backend-url URL] [--name NAME]
    Run the pair flow. Prints env vars and Claude Desktop config.

  secondbrain-cli ping    [--backend-url URL]
    Hit /health on the backend.

  secondbrain-cli review  [--backend-url URL] [--device-id ID --secret-key KEY]
    Interactive review queue for items written via MCP add_note.

Env vars: SECONDBRAIN_BACKEND_URL, SECONDBRAIN_DEVICE_ID, SECONDBRAIN_SECRET_KEY
`,
  );
}

async function main() {
  const { command, args } = parseArgs(process.argv);
  try {
    switch (command) {
      case "pair":
        await cmdPair(args);
        break;
      case "ping":
        await cmdPing(args);
        break;
      case "review":
        await cmdReview(args);
        break;
      case "help":
      case "--help":
      case "-h":
        cmdHelp();
        break;
      default:
        stdout.write(`unknown command: ${command}\n\n`);
        cmdHelp();
        process.exit(2);
    }
  } catch (e) {
    process.stderr.write(`error: ${(e as Error).message}\n`);
    process.exit(1);
  }
}

main();
