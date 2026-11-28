/**
 * Text boxes on the board hold a small, safe subset of HTML: headings, bold,
 * italic, underline, super/subscript and lists. Anything else (pasted Google
 * Docs spans, fonts, colours, scripts) is stripped or turned into one of those.
 */

const KEEP: Record<string, string> = {
  B: "b",
  STRONG: "b",
  I: "i",
  EM: "i",
  U: "u",
  SUP: "sup",
  SUB: "sub",
  UL: "ul",
  OL: "ol",
  LI: "li",
  H1: "h3",
  H2: "h3",
  H3: "h3",
  H4: "h3",
  P: "div",
  DIV: "div",
  BR: "br",
};
const DROP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT", "EMBED", "META", "LINK", "TITLE", "HEAD"]);
const MAX_HTML_LEN = 200_000;
const MAX_DEPTH = 32;
const MAX_NODES = 2000;

const cache = new Map<string, string>();

export function sanitize(html: string): string {
  if (typeof html !== "string") return "";
  const capped = html.length > MAX_HTML_LEN ? html.slice(0, MAX_HTML_LEN) : html;
  if (typeof document === "undefined") return escapeHtml(capped);
  const hit = cache.get(capped);
  if (hit !== undefined) return hit;
  const tpl = document.createElement("template");
  tpl.innerHTML = capped;
  const out = document.createElement("div");
  copy(tpl.content, out, 0, { count: 0 });
  const clean = out.innerHTML;
  if (cache.size > 400) cache.clear();
  cache.set(capped, clean);
  return clean;
}

function copy(from: Node, to: Node, depth: number, budget: { count: number }) {
  if (depth > MAX_DEPTH || budget.count >= MAX_NODES) return;
  for (const n of Array.from(from.childNodes)) {
    if (budget.count >= MAX_NODES) return;
    if (n.nodeType === Node.TEXT_NODE) {
      budget.count++;
      // (Zero-width spaces are where the caret stepped out of a superscript; they've done their job.)
      to.appendChild(document.createTextNode((n.textContent ?? "").replace(/\u200B/g, "")));
      continue;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const el = n as HTMLElement;
    if (DROP.has(el.tagName)) continue;
    budget.count++;
    const tag = KEEP[el.tagName];
    let target: Node = to;
    if (tag) {
      const made = document.createElement(tag);
      to.appendChild(made);
      target = made;
    }
    // Pasted text often says "bold" in a style attribute rather than a tag.
    const st = el.style;
    if (st) {
      const wraps: string[] = [];
      if (/^(bold|[6-9]00)$/.test(st.fontWeight) && tag !== "b") wraps.push("b");
      if (st.fontStyle === "italic" && tag !== "i") wraps.push("i");
      if (st.textDecorationLine?.includes("underline") || st.textDecoration?.includes("underline")) wraps.push("u");
      if (st.verticalAlign === "super") wraps.push("sup");
      if (st.verticalAlign === "sub") wraps.push("sub");
      for (const w of wraps) {
        const made = document.createElement(w);
        target.appendChild(made);
        target = made;
      }
    }
    if (tag === "br") continue;
    copy(el, target, depth + 1, budget);
  }
}

export function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
}

/** The words alone, one line per block, for previews and "is it empty?". */
export function toPlain(html: string): string {
  if (typeof html !== "string") return "";
  if (typeof document === "undefined") return html.replace(/<[^>]+>/g, " ");
  // <template> parses in an inert document so inline event handlers never execute.
  const tpl = document.createElement("template");
  tpl.innerHTML = html.slice(0, MAX_HTML_LEN).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(div|p|li|h\d)>/gi, "\n</$1>");
  return (tpl.content.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}
