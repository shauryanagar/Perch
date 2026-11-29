// Browser-side .apkg parser supporting legacy (.anki2/.anki21) and zstd (.anki21b) exports.

import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";
import { Decompress as ZstdDecompress } from "fzstd";
import type { Database, SqlJsStatic } from "sql.js";

export type RawCard = {
  q: string;
  a: string;
  f: boolean;
};

export type RawDeck = {
  name: string;
  cards: RawCard[];
  media: Map<string, Uint8Array>;
};

export const MAX_CARDS = 5000;
const MAX_ZIP_BYTES = 260 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 50_000;
const MAX_MEDIA_LIST_BYTES = 16 * 1024 * 1024;
const MAX_MEDIA_ITEM_BYTES = 32 * 1024 * 1024;
const MAX_TMPL_LEN = 20_000;
const STREAM_CHUNK = 64 * 1024;

type Template = { qfmt: string; afmt: string };
type NoteType = { cloze: boolean; fields: string[]; tmpls: Template[] };

const ZSTD = [0x28, 0xb5, 0x2f, 0xfd];
const isZstd = (b: Uint8Array) => b.length > 4 && ZSTD.every((x, i) => b[i] === x);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function safeUnzip(bytes: Uint8Array, maxTotal: number): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  let total = 0;
  let entries = 0;
  let failed: Error | null = null;

  const unzipper = new Unzip((file) => {
    if (failed) return;
    if (file.name.endsWith("/")) return;
    if (++entries > MAX_ZIP_ENTRIES) {
      failed = new Error("too-big");
      return;
    }
    if ((file.originalSize ?? 0) > maxTotal) {
      failed = new Error("too-big");
      return;
    }
    const parts: Uint8Array[] = [];
    let fileBytes = 0;
    file.ondata = (err, data, final) => {
      if (failed) return;
      if (err) {
        failed = err;
        return;
      }
      if (data?.byteLength) {
        fileBytes += data.byteLength;
        total += data.byteLength;
        if (fileBytes > maxTotal || total > maxTotal) {
          failed = new Error("too-big");
          file.terminate();
          return;
        }
        parts.push(data);
      }
      if (final) {
        out[file.name] = concatChunks(parts, fileBytes);
      }
    };
    file.start();
  });
  unzipper.register(UnzipPassThrough);
  unzipper.register(UnzipInflate);

  for (let off = 0; off < bytes.byteLength; off += STREAM_CHUNK) {
    if (failed) break;
    const end = Math.min(off + STREAM_CHUNK, bytes.byteLength);
    unzipper.push(bytes.subarray(off, end), end === bytes.byteLength);
  }
  if (bytes.byteLength === 0) unzipper.push(bytes, true);
  if (failed) throw failed;
  return out;
}

function safeUnzstd(bytes: Uint8Array, maxBytes: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const dec = new ZstdDecompress((chunk) => {
    if (!chunk?.byteLength) return;
    total += chunk.byteLength;
    if (total > maxBytes) throw new Error("too-big");
    parts.push(new Uint8Array(chunk));
  });
  for (let off = 0; off < bytes.byteLength; off += STREAM_CHUNK) {
    const end = Math.min(off + STREAM_CHUNK, bytes.byteLength);
    dec.push(bytes.subarray(off, end), end === bytes.byteLength);
  }
  if (bytes.byteLength === 0) dec.push(bytes, true);
  return concatChunks(parts, total);
}

export async function readApkg(bytes: Uint8Array, loadSql: () => Promise<SqlJsStatic>, fallbackName = "Deck"): Promise<RawDeck> {
  if (bytes.byteLength > MAX_ZIP_BYTES) throw new Error("not-a-deck");
  let zip: Record<string, Uint8Array>;
  try {
    zip = safeUnzip(bytes, MAX_ZIP_BYTES);
  } catch {
    throw new Error("not-a-deck");
  }
  let colBytes = zip["collection.anki21b"] ?? zip["collection.anki21"] ?? zip["collection.anki2"];
  if (!colBytes) throw new Error("not-a-deck");
  if (isZstd(colBytes)) {
    try {
      colBytes = safeUnzstd(colBytes, MAX_ZIP_BYTES);
    } catch {
      throw new Error("not-a-deck");
    }
  }
  if (colBytes.byteLength > MAX_ZIP_BYTES) throw new Error("not-a-deck");

  const SQL = await loadSql();
  const db = new SQL.Database(colBytes);
  try {
    const types = noteTypes(db);
    const deckNames = decks(db);
    const rows = all(db, "SELECT c.ord, c.did, n.mid, n.flds, n.tags FROM cards c JOIN notes n ON n.id = c.nid ORDER BY c.did, c.due, n.id, c.ord");

    const cards: RawCard[] = [];
    const used = new Set<string>();
    const deckCount = new Map<string, number>();
    for (const [ord, did, mid, flds, tags] of rows as [number, number, number, string, string][]) {
      if (cards.length >= MAX_CARDS) break;
      const nt = types.get(String(mid));
      if (!nt) continue;
      const values = String(flds).split("\x1f");
      const fields: Record<string, string> = {};
      nt.fields.forEach((name, i) => (fields[name] = values[i] ?? ""));
      const deck = deckNames.get(String(did)) ?? "";
      deckCount.set(deck, (deckCount.get(deck) ?? 0) + 1);
      const special = {
        Tags: String(tags ?? "").trim(),
        Deck: deck,
        Subdeck: deck.split("::").pop() ?? "",
        Card: "",
        Type: "",
      };
      const tmpl = nt.cloze ? nt.tmpls[0] : nt.tmpls[ord];
      if (!tmpl) continue;
      const ctx = {
        fields: { ...special, ...fields },
        cloze: nt.cloze ? ord + 1 : 0,
      };
      const q = clean(render(tmpl.qfmt, { ...ctx, side: "q", front: "" }));
      if (nt.cloze && !new RegExp(`\\{\\{c${ord + 1}::`).test(Object.values(fields).join(""))) continue;
      if (!stripTags(q).trim() && !/<img/i.test(q)) continue;
      const f = /\{\{\s*FrontSide\s*\}\}/.test(tmpl.afmt);
      const a = clean(render(tmpl.afmt, { ...ctx, side: "a", front: "" })).replace(/^\s*(<br\s*\/?>\s*)*<hr[^>]*>/i, "");
      cards.push({ q, a, f });
      for (const src of imageSrcs(`${q}${a}`)) used.add(src);
    }
    if (!cards.length) throw new Error("empty");

    const top = [...deckCount.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    const name = (top && top !== "Default" ? top.split("::").pop()! : fallbackName).slice(0, 40);
    return { name, cards, media: readMedia(zip, used) };
  } finally {
    db.close();
  }
}

// ───────────── the collection ─────────────

function all(db: Database, sql: string): unknown[][] {
  const r = db.exec(sql);
  return r[0]?.values ?? [];
}

function hasTable(db: Database, name: string) {
  return all(db, `SELECT 1 FROM sqlite_master WHERE type='table' AND name='${name}'`).length > 0;
}

function noteTypes(db: Database): Map<string, NoteType> {
  const out = new Map<string, NoteType>();
  if (hasTable(db, "notetypes")) {
    for (const [id, config] of all(db, "SELECT id, config FROM notetypes") as [number, Uint8Array][]) {
      out.set(String(id), {
        cloze: pbVarint(config, 1) === 1,
        fields: [],
        tmpls: [],
      });
    }
    for (const [ntid, ord, name] of all(db, "SELECT ntid, ord, name FROM fields ORDER BY ntid, ord") as [number, number, string][]) {
      const nt = out.get(String(ntid));
      if (nt) nt.fields[ord] = name;
    }
    for (const [ntid, ord, config] of all(db, "SELECT ntid, ord, config FROM templates ORDER BY ntid, ord") as [number, number, Uint8Array][]) {
      const nt = out.get(String(ntid));
      if (nt)
        nt.tmpls[ord] = {
          qfmt: pbString(config, 1),
          afmt: pbString(config, 2),
        };
    }
    if (out.size) return out;
  }
  const [models] = (all(db, "SELECT models FROM col")[0] ?? []) as [string?];
  if (!models) return out;
  type M = {
    type: number;
    flds: { name: string; ord: number }[];
    tmpls: { ord: number; qfmt: string; afmt: string }[];
  };
  for (const [id, m] of Object.entries(JSON.parse(models) as Record<string, M>)) {
    const fields: string[] = [];
    for (const f of m.flds) fields[f.ord] = f.name;
    const tmpls: Template[] = [];
    for (const t of m.tmpls) tmpls[t.ord] = { qfmt: t.qfmt, afmt: t.afmt };
    out.set(id, { cloze: m.type === 1, fields, tmpls });
  }
  return out;
}

function decks(db: Database): Map<string, string> {
  const out = new Map<string, string>();
  if (hasTable(db, "decks")) {
    for (const [id, name] of all(db, "SELECT id, name FROM decks") as [number, string][]) out.set(String(id), String(name).replace(/\x1f/g, "::"));
    if (out.size) return out;
  }
  const [json] = (all(db, "SELECT decks FROM col")[0] ?? []) as [string?];
  if (json) for (const [id, d] of Object.entries(JSON.parse(json) as Record<string, { name: string }>)) out.set(id, d.name);
  return out;
}

// ───────────── media ─────────────

function readMedia(zip: Record<string, Uint8Array>, used: Set<string>): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const list = zip["media"];
  if (!list || !used.size) return out;
  const names = new Map<string, string>(); // file in the zip → real name
  try {
    for (const [k, v] of Object.entries(JSON.parse(text(list)) as Record<string, string>)) names.set(k, v);
  } catch {
    // 21b: zstd'd protobuf. MediaEntries { repeated MediaEntry entries = 1 }, MediaEntry { name = 1, …, legacy_zip_filename = 255 }
    let raw: Uint8Array;
    try {
      raw = isZstd(list) ? safeUnzstd(list, MAX_MEDIA_LIST_BYTES) : list;
    } catch {
      return out;
    }
    pbEach(raw, (field, val, i) => {
      if (field !== 1 || !(val instanceof Uint8Array)) return;
      const legacy = pbVarint(val, 255);
      names.set(String(legacy ?? i), pbString(val, 1));
    });
  }
  let mediaTotal = 0;
  for (const [file, name] of names) {
    if (!used.has(name) || !zip[file]) continue;
    try {
      const entry = isZstd(zip[file]) ? safeUnzstd(zip[file], MAX_MEDIA_ITEM_BYTES) : zip[file];
      if (entry.byteLength > MAX_MEDIA_ITEM_BYTES || mediaTotal + entry.byteLength > MAX_ZIP_BYTES) continue;
      mediaTotal += entry.byteLength;
      out.set(name, entry);
    } catch {
      /* skip oversized or malformed media entry */
    }
  }
  return out;
}

/** The file names a card's <img> tags point at, as Anki stores them. */
export function imageSrcs(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    out.push(decodeName((m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, "&")));
  }
  return out;
}

function decodeName(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ───────────── templates ─────────────

type Ctx = {
  fields: Record<string, string>;
  cloze: number;
  side: "q" | "a";
  front: string;
};

function nonEmpty(v: string | undefined) {
  return (
    !!v &&
    stripTags(v)
      .replace(/&nbsp;/g, "")
      .trim().length > 0
  );
}

/** The bit of Anki's template language people actually use. */
export function render(tmpl: string, ctx: Ctx): string {
  let s = tmpl.length > MAX_TMPL_LEN ? tmpl.slice(0, MAX_TMPL_LEN) : tmpl;
  // {{#Field}}…{{/Field}} and {{^Field}}…{{/Field}}, innermost first.
  const section = /\{\{([#^])\s*([^}]+?)\s*\}\}((?:(?!\{\{[#^])[\s\S])*?)\{\{\/\s*\2\s*\}\}/;
  for (let guard = 0; guard < 200 && section.test(s); guard++) {
    s = s.replace(section, (_, kind: string, name: string, body: string) => {
      const field = name.split(":").pop()!.trim();
      const on = /^c\d+$/.test(field) ? ctx.cloze === Number(field.slice(1)) : nonEmpty(Object.hasOwn(ctx.fields, field) ? ctx.fields[field] : undefined);
      return (kind === "#") === on ? body : "";
    });
  }
  return s.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, tag: string) => {
    if (tag === "FrontSide") return ctx.front;
    const parts = tag.split(":");
    const field = parts.pop()!.trim();
    const filters = parts.map((p) => p.trim());
    let v = Object.hasOwn(ctx.fields, field) ? ctx.fields[field] : "";
    if (filters.includes("type") || filters.includes("tts") || filters.includes("image-occlusion")) return "";
    for (const f of filters.reverse()) {
      if (f === "cloze") v = cloze(v, ctx.cloze, ctx.side);
      else if (f === "cloze-only") v = clozeOnly(v, ctx.cloze);
      else if (f === "text") v = stripTags(v);
      else if (f === "furigana") v = v.replace(/ ?([^ >]+?)\[(.+?)\]/g, "<ruby>$1<rt>$2</rt></ruby>");
      else if (f === "kana") v = v.replace(/ ?([^ >]+?)\[(.+?)\]/g, "$2");
      else if (f === "kanji") v = v.replace(/ ?([^ >]+?)\[(.+?)\]/g, "$1");
    }
    return v;
  });
}

const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

function cloze(v: string, n: number, side: "q" | "a") {
  // Nested deletions: resolve inner ones first.
  let out = v;
  for (let guard = 0; guard < 20 && CLOZE.test(out); guard++) {
    CLOZE.lastIndex = 0;
    out = out.replace(CLOZE, (_, num: string, ans: string, hint?: string) => {
      if (Number(num) !== n) return ans;
      return side === "q" ? `<span class="cloze">[${hint || "…"}]</span>` : `<span class="cloze">${ans}</span>`;
    });
    CLOZE.lastIndex = 0;
  }
  return out;
}

function clozeOnly(v: string, n: number) {
  const bits: string[] = [];
  for (const m of v.matchAll(CLOZE)) if (Number(m[1]) === n) bits.push(m[2]);
  return bits.join(", ");
}

// ───────────── HTML ─────────────

export function stripTags(s: string) {
  return s.replace(/<[^>]*>/g, "");
}

/** Sound, scripts and styles out; the rest is cleaned properly when shown (lib/deck/html.ts). */
function clean(s: string) {
  return s
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/\[sound:[^\]]*\]/g, "")
    .replace(/\[anki:tts[\s\S]*?\[\/anki:tts\]/g, "")
    .trim();
}

// ───────────── protobuf, just enough ─────────────

type PbVal = number | Uint8Array;

function pbEach(b: Uint8Array, fn: (field: number, val: PbVal, i: number) => void) {
  let p = 0;
  let i = 0;
  const varint = () => {
    let x = 0;
    let mul = 1;
    for (;;) {
      const c = b[p++];
      x += (c & 0x7f) * mul;
      if (c < 0x80 || p >= b.length) return x;
      mul *= 128;
    }
  };
  while (p < b.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) fn(field, varint(), i);
    else if (wire === 2) {
      const len = varint();
      if (!Number.isFinite(len) || len < 0 || p + len > b.length) return;
      fn(field, b.subarray(p, p + len), i);
      p += len;
    } else if (wire === 1) p += 8;
    else if (wire === 5) p += 4;
    else return;
    if (field === 1) i++;
  }
}

function pbVarint(b: Uint8Array, want: number): number | undefined {
  let out: number | undefined;
  pbEach(b, (f, v) => {
    if (f === want && typeof v === "number") out = v;
  });
  return out;
}

function pbString(b: Uint8Array, want: number): string {
  let out = "";
  pbEach(b, (f, v) => {
    if (f === want && v instanceof Uint8Array) out = text(v);
  });
  return out;
}
