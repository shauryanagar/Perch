"use client";

/**
 * Card HTML comes from whoever made the deck, so it's rebuilt from a short
 * list of tags before it's shown: formatting, lists, tables, pictures. No
 * styles, links, scripts or anything that can reach the network.
 */

const KEEP = new Set(
  "b strong i em u s sub sup br hr p div span ul ol li img table thead tbody tfoot tr td th ruby rt rp code pre h1 h2 h3 h4 h5 h6 blockquote font small big mark center".split(
    " ",
  ),
);
/** Dropped with everything inside them. */
const DROP = new Set(
  "script style iframe object embed audio video svg math head title template noscript link meta form input button select textarea".split(" "),
);
const ATTRS: Record<string, string[]> = {
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
  ol: ["start"],
};

/**
 * `media` swaps <img src="name.png"> for the packed picture; without it, the
 * file name is kept (for packing later). Pictures that aren't there are dropped.
 */
export function cleanHtml(html: string, media?: Record<string, string>): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const out = document.createElement("div");
  copy(doc.body, out, media);
  return out.innerHTML;
}

function copy(from: Node, to: HTMLElement, media?: Record<string, string>) {
  for (const n of Array.from(from.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      to.appendChild(document.createTextNode(n.textContent ?? ""));
      continue;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const el = n as Element;
    const tag = el.tagName.toLowerCase();
    if (DROP.has(tag)) continue;
    if (!KEEP.has(tag)) {
      // Unknown wrapper (a link, a custom tag): keep what's inside.
      copy(el, to, media);
      continue;
    }
    if (tag === "img") {
      const src = el.getAttribute("src") ?? "";
      const img = document.createElement("img");
      if (media) {
        const url = media[src];
        if (!url || !url.startsWith("data:image/")) continue;
        img.src = url;
      } else {
        if (/^[a-z]+:/i.test(src)) continue; // only files from the deck itself
        img.setAttribute("src", src);
      }
      img.alt = "";
      to.appendChild(img);
      continue;
    }
    const keep = document.createElement(tag === "font" || tag === "center" || tag === "big" || tag === "small" ? "span" : tag);
    for (const a of ATTRS[tag] ?? []) {
      const v = el.getAttribute(a);
      if (v && /^\d{1,3}$/.test(v)) keep.setAttribute(a, v);
    }
    if (tag === "span" && el.classList.contains("cloze")) keep.className = "cloze";
    copy(el, keep, media);
    to.appendChild(keep);
  }
}
