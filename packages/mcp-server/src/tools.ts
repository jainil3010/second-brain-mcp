import { z } from "zod";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { BackendClient, CapturedItem } from "./client.js";

const SEARCH_DESCRIPTION = [
  "Search the user's Second Brain (saved articles, links, notes, social posts).",
  "Use this whenever the user asks about something they've saved, read, or bookmarked,",
  "or when the user mentions 'remember', 'earlier', 'that article', 'saved', or similar.",
  "Returns a list of matching items with titles, URLs, and text excerpts.",
  "Prefer short query strings of key nouns; the backend uses FTS5 full-text search.",
].join(" ");

const GET_ITEM_DESCRIPTION = [
  "Fetch the full saved content of a specific item by id.",
  "Use after search_memory when you need the full text of a result to quote or summarize.",
].join(" ");

const LIST_RECENT_DESCRIPTION = [
  "List items the user saved most recently, newest first.",
  "Use when the user asks about 'what I saved today', 'lately', 'this week',",
  "or wants a chronological catch-up of their captures.",
].join(" ");

const ADD_NOTE_DESCRIPTION = [
  "Write a new note into the user's Second Brain. Use when the user explicitly asks",
  "to remember, save, or note something during the conversation. The note is stored",
  "with source='mcp_client' and may be marked for review depending on the `review`",
  "flag (default: auto-approved). Do not use for routine chat; only when the user",
  "asks you to persist something for later.",
].join(" ");

const searchArgs = z.object({
  query: z.string().min(1).describe("Search query. Key nouns work best."),
  tags: z.array(z.string()).optional().describe("Optional tag filter."),
  limit: z.number().int().positive().max(50).optional().default(10),
  since: z
    .string()
    .optional()
    .describe("ISO-8601 timestamp — only items captured after this time."),
});

const getItemArgs = z.object({
  id: z.string().min(1).describe("Item id returned by search_memory or list_recent."),
});

const listRecentArgs = z.object({
  limit: z.number().int().positive().max(50).optional().default(20),
  since: z.string().optional().describe("ISO-8601 timestamp lower bound."),
});

const addNoteArgs = z.object({
  text: z.string().min(1).describe("Note body. Plain text or markdown."),
  title: z.string().max(2000).optional(),
  tags: z.array(z.string()).max(20).optional(),
  review: z
    .boolean()
    .optional()
    .default(false)
    .describe("If true, item goes to the user's review queue instead of auto-approving."),
});

function summarize(item: CapturedItem, maxLen = 280): string {
  const body = (item.text ?? "").replace(/\s+/g, " ").trim();
  const truncated = body.length > maxLen ? `${body.slice(0, maxLen - 1)}…` : body;
  return truncated;
}

function renderItem(item: CapturedItem, opts: { full?: boolean } = {}): string {
  const lines: string[] = [];
  lines.push(`id: ${item.id}`);
  if (item.title) lines.push(`title: ${item.title}`);
  if (item.url) lines.push(`url: ${item.url}`);
  if (item.site_name) lines.push(`site: ${item.site_name}`);
  if (item.author) lines.push(`author: ${item.author}`);
  if (item.published_at) lines.push(`published: ${item.published_at}`);
  if (item.tags.length) lines.push(`tags: ${item.tags.join(", ")}`);
  lines.push(`saved: ${item.created_at}`);
  if (item.text) {
    lines.push("");
    lines.push(opts.full ? item.text : summarize(item));
  }
  return lines.join("\n");
}

export function registerTools(server: Server, backend: BackendClient) {
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: [
        {
          name: "search_memory",
          description: SEARCH_DESCRIPTION,
          inputSchema: {
            type: "object",
            properties: {
              query: {
                type: "string",
                description: "Search query. Key nouns work best.",
              },
              tags: {
                type: "array",
                items: { type: "string" },
                description: "Optional tag filter.",
              },
              limit: {
                type: "number",
                description: "Max results to return (default 10, cap 50).",
              },
              since: {
                type: "string",
                description: "ISO-8601 lower bound for created_at.",
              },
            },
            required: ["query"],
          },
        },
        {
          name: "get_item",
          description: GET_ITEM_DESCRIPTION,
          inputSchema: {
            type: "object",
            properties: {
              id: { type: "string", description: "Item id." },
            },
            required: ["id"],
          },
        },
        {
          name: "list_recent",
          description: LIST_RECENT_DESCRIPTION,
          inputSchema: {
            type: "object",
            properties: {
              limit: {
                type: "number",
                description: "Max results (default 20, cap 50).",
              },
              since: {
                type: "string",
                description: "ISO-8601 lower bound for created_at.",
              },
            },
          },
        },
        {
          name: "add_note",
          description: ADD_NOTE_DESCRIPTION,
          inputSchema: {
            type: "object",
            properties: {
              text: { type: "string", description: "Note body." },
              title: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              review: {
                type: "boolean",
                description:
                  "If true, item goes to the user's review queue instead of auto-approving.",
              },
            },
            required: ["text"],
          },
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args } = req.params;

    try {
      if (name === "search_memory") {
        const parsed = searchArgs.parse(args ?? {});
        const res = await backend.search({
          q: parsed.query,
          tags: parsed.tags,
          limit: parsed.limit,
          since: parsed.since,
        });
        if (res.items.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No items matched "${parsed.query}". The brain may be empty, or try different keywords.`,
              },
            ],
          };
        }
        const body = res.items
          .map((it, i) => `## Result ${i + 1}\n${renderItem(it)}`)
          .join("\n\n");
        return {
          content: [
            {
              type: "text",
              text: `Found ${res.items.length} item(s).\n\n${body}`,
            },
          ],
        };
      }

      if (name === "get_item") {
        const parsed = getItemArgs.parse(args ?? {});
        const item = await backend.getItem(parsed.id);
        return {
          content: [
            { type: "text", text: renderItem(item, { full: true }) },
          ],
        };
      }

      if (name === "list_recent") {
        const parsed = listRecentArgs.parse(args ?? {});
        const res = await backend.recent(parsed.limit, parsed.since);
        if (res.items.length === 0) {
          return {
            content: [
              { type: "text", text: "No recent items." },
            ],
          };
        }
        const body = res.items
          .map((it, i) => `## ${i + 1}. ${it.title ?? it.url ?? "(untitled)"}\n${renderItem(it)}`)
          .join("\n\n");
        return {
          content: [
            { type: "text", text: body },
          ],
        };
      }

      if (name === "add_note") {
        const parsed = addNoteArgs.parse(args ?? {});
        const res = await backend.addNote(parsed);
        const suffix =
          res.review_status === "pending_review"
            ? " (pending user review — will not appear in search until approved)"
            : "";
        return {
          content: [
            {
              type: "text",
              text: `Saved note ${res.id}${suffix}.`,
            },
          ],
        };
      }

      return {
        isError: true,
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
      };
    } catch (e) {
      const err = e as Error;
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Tool ${name} failed: ${err.message}`,
          },
        ],
      };
    }
  });
}
