/**
 * Regression: map-note text must render as text, never as HTML.
 * Mirrors the popup paragraph in MapView and the Audit detail cell.
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";

const XSS = `<img src=x onerror=alert(1)><script>alert(1)</script>`;

/** Browser-like textContent for a single React element whose children are a string. */
function inspectTextNode(markup: string): { textContent: string; childTags: string[] } {
  const openEnd = markup.indexOf(">");
  const closeStart = markup.lastIndexOf("</");
  assert.ok(openEnd > 0 && closeStart > openEnd, `expected a single wrapper element: ${markup}`);
  const inner = markup.slice(openEnd + 1, closeStart);
  const childTags = [...inner.matchAll(/<\/?([A-Za-z][A-Za-z0-9]*)\b[^>]*>/g)].map((m) => m[1]!.toLowerCase());
  const textContent = inner
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'");
  return { textContent, childTags };
}

describe("map-note XSS render contract", () => {
  it("the map popup paragraph keeps the payload as textContent with no img or script element", () => {
    // Same shape as MapView note Popup: <p dir="auto" className="whitespace-pre-wrap">{note.note}</p>
    const markup = renderToStaticMarkup(
      createElement("p", { dir: "auto", className: "whitespace-pre-wrap" }, XSS),
    );
    const { textContent, childTags } = inspectTextNode(markup);
    assert.equal(textContent, XSS);
    assert.equal(childTags.filter((tag) => tag === "img" || tag === "script").length, 0);
    assert.ok(markup.includes("&lt;img"));
    assert.ok(markup.includes("&lt;script"));
    assert.ok(!/<img\b/i.test(markup));
    assert.ok(!/<script\b/i.test(markup));
  });

  it("the Audit note cell keeps the payload as textContent with no img or script element", () => {
    // Same shape as Audit map_note detail: <div dir="auto" className="font-medium text-ink">{event.detail}</div>
    const markup = renderToStaticMarkup(
      createElement("div", { dir: "auto", className: "font-medium text-ink" }, XSS),
    );
    const { textContent, childTags } = inspectTextNode(markup);
    assert.equal(textContent, XSS);
    assert.equal(childTags.filter((tag) => tag === "img" || tag === "script").length, 0);
    assert.ok(!/<img\b/i.test(markup));
    assert.ok(!/<script\b/i.test(markup));
  });
});
