import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";

// DOMPurify's types want `WindowLike` but jsdom's Window is runtime-compatible;
// cast once here and keep the rest of the module fully typed.
const window = new JSDOM("").window as unknown as Parameters<typeof createDOMPurify>[0];
const DOMPurify = createDOMPurify(window);

export function sanitizeHtml(dirty: string): string {
  return DOMPurify.sanitize(dirty, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form", "input"],
    FORBID_ATTR: ["style", "onerror", "onload", "onclick"],
  });
}

export function htmlToPlainText(html: string): string {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  const text = dom.window.document.body.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}
