import { extractFromHtml } from "@extractus/article-extractor";
import type { Config } from "../config.js";
import type { Logger } from "../logger.js";
import { guardUrl, SSRFBlockedError } from "./ssrf.js";
import { sanitizeHtml, htmlToPlainText } from "../sanitize.js";

export interface ExtractResult {
  status: "ok" | "partial" | "failed";
  url: string;
  title: string | null;
  text: string | null;
  siteName: string | null;
  author: string | null;
  publishedAt: string | null;
  imageUrl: string | null;
  contentType: string | null;
  error: string | null;
  metadata: Record<string, unknown> | null;
}

export async function extractUrl(
  rawUrl: string,
  config: Config,
  logger: Logger,
): Promise<ExtractResult> {
  const base: ExtractResult = {
    status: "failed",
    url: rawUrl,
    title: null,
    text: null,
    siteName: null,
    author: null,
    publishedAt: null,
    imageUrl: null,
    contentType: null,
    error: null,
    metadata: null,
  };

  // 1. SSRF guard
  let guarded;
  try {
    guarded = await guardUrl(rawUrl);
  } catch (e) {
    const err = e as Error;
    if (err instanceof SSRFBlockedError) {
      return { ...base, status: "failed", error: `ssrf_blocked:${err.code}` };
    }
    return { ...base, status: "failed", error: `guard_error:${err.message}` };
  }

  const absoluteUrl = guarded.url.toString();
  base.url = absoluteUrl;

  // 2. Fetch with size + timeout caps
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.extractionTimeoutMs);
  let res: Response;
  try {
    res = await fetch(absoluteUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        // Present as a generic browser; many sites 403 default fetch UA
        "user-agent":
          "Mozilla/5.0 (compatible; SecondBrainBot/0.1; +https://github.com/secondbrain-mcp/secondbrain-mcp)",
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
  } catch (e) {
    clearTimeout(timer);
    return { ...base, error: `fetch_error:${(e as Error).message}` };
  }

  clearTimeout(timer);
  if (!res.ok) {
    return { ...base, error: `http_${res.status}` };
  }

  const contentType = res.headers.get("content-type") ?? null;
  base.contentType = contentType;

  const cl = res.headers.get("content-length");
  if (cl && Number.parseInt(cl, 10) > config.extractionMaxBytes) {
    return { ...base, error: "too_large" };
  }

  // Stream read with byte cap
  const html = await readBoundedText(res, config.extractionMaxBytes);
  if (html === null) {
    return { ...base, error: "too_large" };
  }

  // 3. Non-HTML content types: record but don't try to parse
  if (contentType && !/text\/html|application\/xhtml\+xml/.test(contentType)) {
    return {
      ...base,
      status: "partial",
      title: null,
      text: null,
      error: `non_html:${contentType}`,
    };
  }

  // 4. Extract via article-extractor
  try {
    const article = await extractFromHtml(html, absoluteUrl);
    if (!article) {
      return { ...base, status: "partial", title: null, text: null, error: "no_article" };
    }

    // Sanitize HTML content server-side before storing as plain text
    const cleanHtml = article.content ? sanitizeHtml(article.content) : null;
    const text = cleanHtml ? htmlToPlainText(cleanHtml) : null;

    return {
      ...base,
      status: article.content ? "ok" : "partial",
      title: article.title ?? null,
      text,
      siteName: article.source ?? null,
      author: article.author ?? null,
      publishedAt: article.published ?? null,
      imageUrl: article.image ?? null,
      error: null,
      metadata: { description: article.description ?? null, links: article.links ?? null },
    };
  } catch (e) {
    logger.warn({ err: (e as Error).message, url: absoluteUrl }, "extraction failed");
    return { ...base, status: "failed", error: `extract_error:${(e as Error).message}` };
  }
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        return null;
      }
      chunks.push(value);
    }
  }
  const combined = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    combined.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}
