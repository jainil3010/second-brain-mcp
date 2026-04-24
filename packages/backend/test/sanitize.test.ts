import { describe, it, expect } from "vitest";
import { sanitizeHtml, htmlToPlainText } from "../src/sanitize.js";

describe("sanitizeHtml", () => {
  it("strips <script> tags", () => {
    const out = sanitizeHtml('<div>ok</div><script>alert(1)</script>');
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("alert");
    expect(out).toContain("ok");
  });

  it("strips inline event handlers like onerror", () => {
    const out = sanitizeHtml('<img src="x" onerror="alert(1)" />');
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("alert");
  });

  it("strips iframes", () => {
    const out = sanitizeHtml('<iframe src="http://evil.example"></iframe>');
    expect(out).not.toContain("iframe");
  });

  it("removes style attribute injection", () => {
    const out = sanitizeHtml('<p style="background:url(x);">x</p>');
    expect(out).not.toContain("style=");
  });

  it("preserves safe structural tags", () => {
    const out = sanitizeHtml("<p><strong>hi</strong></p>");
    expect(out).toContain("<strong>");
    expect(out).toContain("hi");
  });
});

describe("htmlToPlainText", () => {
  it("extracts text from HTML", () => {
    expect(htmlToPlainText("<p>hello <b>world</b></p>")).toBe("hello world");
  });

  it("collapses whitespace", () => {
    expect(htmlToPlainText("<p>a\n\n   b\t\tc</p>")).toBe("a b c");
  });

  it("returns empty string for empty HTML", () => {
    expect(htmlToPlainText("")).toBe("");
  });

  it("handles nested structures", () => {
    // textContent concatenates without inserting whitespace between elements;
    // we just want to confirm the text of each node is preserved.
    const out = htmlToPlainText("<div><h1>Title</h1><p>Body text.</p></div>");
    expect(out).toContain("Title");
    expect(out).toContain("Body text.");
  });
});
