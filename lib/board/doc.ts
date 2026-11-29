"use client";

import type { BoardItem } from "@/lib/store/types";
import { sanitize } from "./richtext";

export type TextItem = Extract<BoardItem, { kind: "text" }>;

export function docOrder(items: BoardItem[]): TextItem[] {
  const t = items.filter((i): i is TextItem => i.kind === "text");
  return t.sort((a, b) => (Math.abs(a.y - b.y) < 60 ? a.x - b.x : a.y - b.y));
}

const htmlOf = (it: TextItem) => sanitize(it.html ?? it.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>"));

const fileName = (title: string, ext: string) => `${title.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim() || "whiteboard"}.${ext}`;

export function printDoc(title: string, items: TextItem[]) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  let faces = "";
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const base = sheet.href ?? location.href;
      for (const r of Array.from(sheet.cssRules)) {
        if (!(r instanceof CSSFontFaceRule)) continue;
        // Resolve font URLs against stylesheet href before embedding in srcdoc.
        faces += r.cssText.replace(/url\(["']?([^"')]+)["']?\)/g, (_, u) => `url("${new URL(u, base).href}")`).replace(/<\/style/gi, "") + "\n";
      }
    } catch {}
  }
  const body = getComputedStyle(document.documentElement).getPropertyValue("--font-body").trim().replace(/<\/style/gi, "");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'"><title>${esc(title)}</title><style>
${faces}
@page { margin: 22mm 20mm; }
html, body { background: #fff; }
body { margin: 0; font-family: ${body || "system-ui"}, Helvetica, Arial, sans-serif; color: #2b2523; font-size: 12pt; line-height: 1.5; }
h1 { font-size: 22pt; line-height: 1.2; margin: 0 0 16pt; font-weight: 800; }
h3 { font-size: 15pt; line-height: 1.25; margin: 12pt 0 4pt; font-weight: 800; }
.block > h3:first-child { margin-top: 0; }
.block { white-space: pre-wrap; break-inside: auto; }
.block + .block { margin-top: 14pt; }
ul, ol { margin: 4pt 0; padding-left: 22pt; white-space: normal; }
li { white-space: pre-wrap; }
b { font-weight: 800; }
sup, sub { font-size: 0.68em; line-height: 0; }
</style></head><body><h1>${esc(title)}</h1>${items.map((it) => `<div class="block">${htmlOf(it)}</div>`).join("")}</body></html>`;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = html;
  document.body.appendChild(frame);
  const prevTitle = document.title;
  const cleanup = () => {
    document.title = prevTitle;
    frame.remove();
  };
  frame.onload = async () => {
    const w = frame.contentWindow;
    if (!w) return cleanup();
    try {
      await w.document.fonts?.ready;
    } catch {}
    document.title = title;
    w.addEventListener("afterprint", () => setTimeout(cleanup, 100));
    w.focus();
    w.print();
    // Safari's print() is non-blocking and may skip afterprint.
    setTimeout(cleanup, 60_000);
  };
}

type Fmt = { b?: boolean; i?: boolean; u?: boolean; sup?: boolean; sub?: boolean };

export async function downloadWord(title: string, items: TextItem[]) {
  const d = await import("docx");
  type Run = InstanceType<typeof d.TextRun>;
  type Para = InstanceType<typeof d.Paragraph>;
  type Opts = { opts: Record<string, unknown>; level: number };

  const out: Para[] = [new d.Paragraph({ text: title, heading: d.HeadingLevel.TITLE })];
  let runs: Run[] = [];
  let instance = 0;
  const flush = (p: Opts, keepEmpty = false) => {
    if (runs.length || keepEmpty) out.push(new d.Paragraph({ children: runs, ...p.opts }));
    runs = [];
  };

  const walk = (n: Node, f: Fmt, p: Opts) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE) {
        const text = (c.textContent ?? "").replace(/​/g, "");
        if (text) runs.push(new d.TextRun({ text, bold: f.b, italics: f.i, underline: f.u ? {} : undefined, superScript: f.sup, subScript: f.sub }));
        continue;
      }
      if (c.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = (c as Element).tagName;
      switch (tag) {
        case "B":
          walk(c, { ...f, b: true }, p);
          break;
        case "I":
          walk(c, { ...f, i: true }, p);
          break;
        case "U":
          walk(c, { ...f, u: true }, p);
          break;
        case "SUP":
          walk(c, { ...f, sup: true }, p);
          break;
        case "SUB":
          walk(c, { ...f, sub: true }, p);
          break;
        case "BR":
          flush(p, !runs.length);
          break;
        case "H3":
          flush(p);
          walk(c, f, p);
          flush({ ...p, opts: { ...p.opts, heading: d.HeadingLevel.HEADING_2 } });
          break;
        case "UL":
        case "OL": {
          flush(p);
          const level = p.level + 1;
          const inst = tag === "OL" ? ++instance : 0;
          for (const li of Array.from(c.childNodes)) {
            const lp: Opts = {
              level,
              opts: tag === "OL" ? { numbering: { reference: "perch-num", level, instance: inst } } : { bullet: { level } },
            };
            if (li.nodeType === Node.ELEMENT_NODE && (li as Element).tagName === "LI") {
              walk(li, f, lp);
              flush(lp);
            }
          }
          break;
        }
        case "DIV":
        case "P":
        case "LI":
          flush(p);
          walk(c, f, p);
          flush(p);
          break;
        default:
          walk(c, f, p);
      }
    }
  };

  const plain: Opts = { opts: {}, level: -1 };
  items.forEach((it, i) => {
    if (i > 0) out.push(new d.Paragraph({}));
    const tpl = document.createElement("template");
    tpl.innerHTML = htmlOf(it);
    walk(tpl.content, {}, plain);
    flush(plain);
  });

  const doc = new d.Document({
    creator: "Perch",
    title,
    numbering: {
      config: [
        {
          reference: "perch-num",
          levels: [0, 1, 2, 3, 4].map((level) => ({
            level,
            format: level % 2 ? d.LevelFormat.LOWER_LETTER : d.LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: d.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: out }],
  });
  const blob = await d.Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(title, "docx");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
