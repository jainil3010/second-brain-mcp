import { describe, it, expect, beforeEach, vi } from "vitest";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { registerTools } from "../src/tools.js";
import type { BackendClient, CapturedItem, SearchResult } from "../src/client.js";

function makeItem(overrides: Partial<CapturedItem> = {}): CapturedItem {
  return {
    id: "item-1",
    url: "https://example.com/a",
    title: "An article",
    text: "Body text goes here.",
    source: "mobile-share",
    extraction_status: "ok",
    site_name: "Example",
    author: "Jane",
    published_at: null,
    image_url: null,
    tags: ["rust"],
    created_at: "2025-01-01T00:00:00.000Z",
    updated_at: "2025-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * Create a wired-up server+client pair over in-memory transports so we can
 * exercise the real MCP request/response plumbing without sockets.
 */
async function wire(backend: BackendClient) {
  const server = new Server(
    { name: "test-server", version: "0.0.0" },
    { capabilities: { tools: {} } },
  );
  registerTools(server, backend);

  const client = new Client(
    { name: "test-client", version: "0.0.0" },
    { capabilities: {} },
  );

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

function fakeBackend(overrides: Partial<BackendClient> = {}): BackendClient {
  const defaults: Partial<BackendClient> = {
    search: vi.fn(
      async (): Promise<SearchResult> => ({
        items: [makeItem()],
        limit: 10,
        offset: 0,
      }),
    ),
    recent: vi.fn(async () => ({ items: [makeItem()] })),
    getItem: vi.fn(async () => makeItem()),
    addNote: vi.fn(async () => ({ id: "new-note-id", review_status: "approved" })),
  };
  return { ...defaults, ...overrides } as BackendClient;
}

describe("MCP tools registration", () => {
  it("lists all four tools", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    const res = await client.listTools();
    const names = res.tools.map((t) => t.name).sort();
    expect(names).toEqual(["add_note", "get_item", "list_recent", "search_memory"]);
  });

  it("each tool has a non-empty description and input schema", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    const res = await client.listTools();
    for (const tool of res.tools) {
      expect(tool.description && tool.description.length).toBeGreaterThan(10);
      expect(tool.inputSchema.type).toBe("object");
    }
  });
});

describe("search_memory", () => {
  it("returns formatted results including title and url", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "search_memory",
      arguments: { query: "rust" },
    });

    expect(backend.search).toHaveBeenCalledWith({
      q: "rust",
      tags: undefined,
      limit: 10,
      since: undefined,
    });
    const content = (res.content as Array<{ type: string; text: string }>)[0]!;
    expect(content.type).toBe("text");
    expect(content.text).toContain("Found 1 item(s)");
    expect(content.text).toContain("An article");
    expect(content.text).toContain("https://example.com/a");
  });

  it("returns the empty-results message when nothing matches", async () => {
    const backend = fakeBackend({
      search: vi.fn(async () => ({ items: [], limit: 10, offset: 0 })),
    });
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "search_memory",
      arguments: { query: "nothing here" },
    });
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('No items matched "nothing here"');
  });

  it("passes tags and limit through to backend", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    await client.callTool({
      name: "search_memory",
      arguments: { query: "x", tags: ["a", "b"], limit: 5 },
    });
    expect(backend.search).toHaveBeenCalledWith(
      expect.objectContaining({ q: "x", tags: ["a", "b"], limit: 5 }),
    );
  });

  it("surfaces backend errors via isError", async () => {
    const backend = fakeBackend({
      search: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "search_memory",
      arguments: { query: "x" },
    });
    expect(res.isError).toBe(true);
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("search_memory failed");
    expect(text).toContain("boom");
  });
});

describe("get_item", () => {
  it("passes the id to the backend and renders full text", async () => {
    const backend = fakeBackend({
      getItem: vi.fn(async (id) =>
        makeItem({ id, title: "Fetched", text: "Full body text." }),
      ),
    });
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "get_item",
      arguments: { id: "item-xyz" },
    });
    expect(backend.getItem).toHaveBeenCalledWith("item-xyz");
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("id: item-xyz");
    expect(text).toContain("Full body text.");
  });
});

describe("list_recent", () => {
  it("uses default limit of 20 when not provided", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    await client.callTool({ name: "list_recent", arguments: {} });
    expect(backend.recent).toHaveBeenCalledWith(20, undefined);
  });

  it("passes the provided limit and since", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    await client.callTool({
      name: "list_recent",
      arguments: { limit: 5, since: "2025-01-01" },
    });
    expect(backend.recent).toHaveBeenCalledWith(5, "2025-01-01");
  });

  it("returns empty-state message when no items", async () => {
    const backend = fakeBackend({
      recent: vi.fn(async () => ({ items: [] })),
    });
    const { client } = await wire(backend);
    const res = await client.callTool({ name: "list_recent", arguments: {} });
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toBe("No recent items.");
  });
});

describe("add_note", () => {
  it("writes a note and reports the id for auto-approved", async () => {
    const backend = fakeBackend();
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "add_note",
      arguments: { text: "remember this" },
    });
    expect(backend.addNote).toHaveBeenCalledWith(
      expect.objectContaining({ text: "remember this", review: false }),
    );
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("Saved note new-note-id");
    expect(text).not.toContain("pending user review");
  });

  it("honors the review flag and mentions the pending state in the response", async () => {
    const backend = fakeBackend({
      addNote: vi.fn(async () => ({ id: "n2", review_status: "pending_review" })),
    });
    const { client } = await wire(backend);
    const res = await client.callTool({
      name: "add_note",
      arguments: { text: "maybe save", review: true },
    });
    expect(backend.addNote).toHaveBeenCalledWith(
      expect.objectContaining({ text: "maybe save", review: true }),
    );
    const text = (res.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("pending user review");
  });
});
