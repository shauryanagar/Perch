"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import { tapeImage } from "@/lib/board/actions";
import { HOME, baseScale, clampCam, pin, view, zoomAt, type Cam } from "@/lib/board/camera";
import { ERASER_R, MARKERS, MARKER_W, MAX_GHOSTS, drawStroke, eraseAt, widthFactor } from "@/lib/board/ink";
import { docOrder, downloadWord, printDoc } from "@/lib/board/doc";
import { escapeHtml, sanitize, toPlain } from "@/lib/board/richtext";
import { blobUrl } from "@/lib/store/blobs";
import { channelFor, type Channel } from "@/lib/store/live";
import { newId, readBoard, updateBoard, useBoard } from "@/lib/store/spaces";
import { BOARD_H, BOARD_W, WORLD, type Board, type BoardItem, type Stroke } from "@/lib/store/types";
import { useSeed } from "@/lib/seed";
import { rng } from "@/lib/random";
import { Wobble } from "@/components/Wobble";

/**
 * The shared whiteboard. Meant to feel like standing at a real one with friends:
 *  - dry-erase marker ink that swells and thins (lib/board/ink.ts),
 *  - you see their marker moving as they write, with "Maya is writing" next to it,
 *  - "Rub out" wipes where you rub (not whole strokes) and leaves a faint ghost,
 *  - photos and PDF snips go up with a strip of tape, a little crooked,
 *  - text boxes for the things you'd rather type (a speech, a list, a proof),
 *    sitting under the ink so you can still circle, arrow and scribble on them.
 *    Ink drawn over a box or a photo travels with it when you move it.
 *
 * Board coordinates are fixed (lib/store/types.ts): the home view is
 * BOARD_W × BOARD_H, the whole board (WORLD) is twice that each way. Each
 * person has their own camera onto it (lib/board/camera.ts).
 */

type Tool = "pen" | "erase" | "type" | "move";
type Variant = "panel" | "big" | "preview";
type TextItem = Extract<BoardItem, { kind: "text" }>;

type Live = { id: string; color: string; w: number; pts: number[]; at: number; done: boolean; name: string };
type Msg =
  | { t: "pts"; uid: string; name: string; id: string; color: string; w: number; pts: number[] }
  | { t: "end"; uid: string; id: string }
  | { t: "edit"; uid: string; name: string; color: string; id: string | null };

type Undo = { kind: "stroke"; id: string } | { kind: "add"; id: string } | { kind: "remove"; item: BoardItem };
type Drag = { id: string; sx: number; sy: number; dx: number; dy: number; strokes: Set<string>; moved: boolean };

const SAMPLE = 3; // board units between stored points, so rubbing out can split strokes cleanly
const TEXT_SIZE = 30;
const TEXT_W = 520;
const TAP_PX = 5; // a pen-down that moves less than this is a tap, not a stroke
const READABLE_PX = 18; // never make someone type into words smaller than this on screen

export function Whiteboard({
  spaceId,
  me,
  people,
  variant,
  onOpenBig,
  onClose,
  title = "whiteboard",
  docTitle = "Whiteboard",
  startInDoc = false,
  isFinished = false,
}: {
  spaceId: string;
  me: string;
  people: Record<string, User>;
  variant: Variant;
  /** Gets whether you were looking at it as a doc, so full screen opens the same way. */
  onOpenBig?: (doc: boolean) => void;
  onClose?: () => void;
  title?: string;
  /** Heading (and file name) when the board's words are read or saved as a doc. */
  docTitle?: string;
  startInDoc?: boolean;
  isFinished?: boolean;
}) {
  const board = useBoard(spaceId);
  const isPreview = variant === "preview";
  const readOnly = isPreview || isFinished;
  const canNav = !isPreview;
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<string>(MARKERS[0].hex);
  const [palette, setPalette] = useState(false);
  // Doc view: just the typed words, top to bottom, as a page you can edit and save.
  const [doc, setDoc] = useState(startInDoc && !isPreview);
  const docRef = useRef(doc);
  docRef.current = doc;
  const myName = people[me]?.name ?? "Someone";
  const myColor = people[me]?.color ?? "#4b403c";

  // ── sizing + camera ──
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCamRaw] = useState<Cam>(HOME);
  useLayoutEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setSize((p) => (p.w === w && p.h === h ? p : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const camRef = useRef(cam);
  camRef.current = cam;
  const setCam = useCallback((next: Cam | ((c: Cam) => Cam)) => {
    setCamRaw((c) => {
      const n = typeof next === "function" ? next(c) : next;
      return clampCam(n, sizeRef.current.w, sizeRef.current.h);
    });
  }, []);
  useEffect(() => setCam((c) => c), [size, setCam]);

  // The little preview shows everything that's on the board, however far out it was drawn.
  const previewCam = useMemo(() => (isPreview && size.w ? fitAll(board, size.w, size.h) : null), [isPreview, board, size]);
  const c = previewCam ?? cam;
  const { k, ox, oy } = size.w ? view(c, size.w, size.h) : { k: 0, ox: 0, oy: 0 };
  const vRef = useRef({ k, ox, oy });
  vRef.current = { k, ox, oy };

  // ── what to draw: the board, plus my in-progress edits ──
  const [drag, setDrag] = useState<Drag | null>(null);
  const [erasePreview, setErasePreview] = useState<Board | null>(null);
  const shown = useMemo(() => {
    const all = erasePreview ?? board;
    // Words taken off the board still live in the doc; the board just doesn't show them.
    const b = all.items.some((it) => it.kind === "text" && it.offBoard) ? { ...all, items: all.items.filter((it) => !(it.kind === "text" && it.offBoard)) } : all;
    if (!drag || !drag.moved) return b;
    // Moving a box carries the ink that was written on it.
    return {
      ...b,
      items: b.items.map((it) => (it.id === drag.id ? { ...it, x: it.x + drag.dx, y: it.y + drag.dy } : it)),
      strokes: b.strokes.map((st) => (drag.strokes.has(st.id) ? shift(st, drag.dx, drag.dy) : st)),
    };
  }, [erasePreview, board, drag]);

  // ── canvases ──
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);

  useEffect(() => {
    for (const cv of [inkRef.current, liveRef.current]) {
      if (!cv || !size.w) continue;
      cv.width = Math.round(size.w * dpr);
      cv.height = Math.round(size.h * dpr);
    }
  }, [size, dpr]);

  useEffect(() => {
    const cv = inkRef.current;
    if (!cv || !size.w) return;
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
    // Only what's in view: a big board panned around on a Chromebook stays smooth.
    const x0 = -ox / k - 40;
    const y0 = -oy / k - 40;
    const x1 = x0 + size.w / k + 80;
    const y1 = y0 + size.h / k + 80;
    const inView = (st: Stroke) => {
      const b = bbox(st);
      return b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1;
    };
    for (const g of shown.ghosts) if (inView(g)) drawStroke(ctx, g, 1, 0.06);
    for (const st of shown.strokes) if (inView(st)) drawStroke(ctx, st, 1);
    ctx.globalAlpha = 1;
  }, [shown, size, k, ox, oy, dpr]);

  // ── live: my stroke, everyone else's, the eraser ──
  const mine = useRef<{ id: string; color: string; w: number; pts: number[]; lastX: number; lastY: number; lastT: number; wf: number; sx: number; sy: number; far: boolean } | null>(null);
  const others = useRef(new Map<string, Live>());
  const eraser = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const outbox = useRef<number[]>([]);
  const lastSent = useRef(0);
  // Created and closed inside one effect (below), so React's dev double-mount can't leave us holding a closed channel.
  const chanRef = useRef<Channel | null>(null);
  const handFont = useRef("cursive");
  useEffect(() => {
    handFont.current = getComputedStyle(document.documentElement).getPropertyValue("--font-hand").trim() || "cursive";
  }, []);

  const drawLive = useCallback(() => {
    raf.current = 0;
    const cv = liveRef.current;
    const { w, h } = sizeRef.current;
    if (!cv || !w) return;
    const { k, ox, oy } = vRef.current;
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
    const now = performance.now();
    let busy = false;

    if (mine.current) {
      drawStroke(ctx, mine.current, 1);
      busy = true;
    }
    for (const [uid, l] of others.current) {
      // Gone once it's on the board for real, or if they vanished mid-stroke.
      if (now - l.at > (l.done ? 1500 : 8000)) {
        others.current.delete(uid);
        continue;
      }
      drawStroke(ctx, l, 1);
      // "Maya is writing", in her marker's colour, trailing her pen. Stays readable at any zoom.
      const n = l.pts.length;
      if (n >= 3) {
        const fade = l.done ? Math.max(0, 1 - (now - l.at) / 1500) : 1;
        const px = 1 / k;
        ctx.globalAlpha = 0.9 * fade;
        ctx.fillStyle = l.color;
        ctx.font = `${Math.max(15 * px, 24)}px ${handFont.current}`;
        ctx.fillText(`${l.name} is writing`, l.pts[n - 3] + 14 * Math.max(px, 1), l.pts[n - 2] + 30 * Math.max(px, 1));
        ctx.globalAlpha = 0.5 * fade;
        ctx.beginPath();
        ctx.arc(l.pts[n - 3], l.pts[n - 2], 5, 0, Math.PI * 2);
        ctx.fill();
      }
      busy = true;
    }
    if (eraser.current && toolRef.current === "erase") {
      // A felt eraser block, roughly where your hand is.
      const { x, y } = eraser.current;
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = "#4b403c";
      ctx.lineWidth = 1.5 / k;
      ctx.setLineDash([4 / k, 4 / k]);
      ctx.beginPath();
      ctx.roundRect(x - ERASER_R * 1.4, y - ERASER_R, ERASER_R * 2.8, ERASER_R * 2, 6);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;

    const chan = chanRef.current;
    if (outbox.current.length && mine.current && chan) {
      chan.postMessage({ t: "pts", uid: me, name: myName, id: mine.current.id, color: mine.current.color, w: mine.current.w, pts: outbox.current } satisfies Msg);
      outbox.current = [];
    }
    if (busy) raf.current = requestAnimationFrame(drawLive);
  }, [dpr, me, myName]);

  const toolRef = useRef(tool);
  toolRef.current = tool;

  const kick = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(drawLive);
  }, [drawLive]);
  // The camera moved: live ink and the eraser have to follow.
  useEffect(() => kick(), [k, ox, oy, size, kick]);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      // Reset too, or a remount (React dev mounts twice) thinks a frame is still coming and never draws again.
      raf.current = 0;
    },
    [],
  );

  const kickRef = useRef(kick);
  kickRef.current = kick;

  // Who's typing in which box (from other tabs). Their box is theirs until they're done.
  const [editors, setEditors] = useState<Record<string, { id: string; name: string; color: string; at: number }>>({});

  // Other tabs' live strokes and typing.
  useEffect(() => {
    const chan = channelFor(`board:${spaceId}`);
    chanRef.current = chan;
    if (!chan) return;
    chan.onmessage = (e: { data: Msg }) => {
      const m = e.data;
      if (m.uid === me) return;
      const now = performance.now();
      if (m.t === "edit") {
        setEditors((all) => {
          const { [m.uid]: _, ...rest } = all;
          return m.id ? { ...rest, [m.uid]: { id: m.id, name: m.name, color: m.color, at: Date.now() } } : rest;
        });
        return;
      }
      if (m.t === "pts") {
        const l = others.current.get(m.uid);
        if (l && l.id === m.id) {
          l.pts.push(...m.pts);
          l.at = now;
        } else {
          others.current.set(m.uid, { id: m.id, color: m.color, w: m.w, pts: [...m.pts], at: now, done: false, name: m.name });
        }
      } else {
        const l = others.current.get(m.uid);
        if (l) {
          l.done = true;
          l.at = now;
        }
      }
      kickRef.current();
    };
    return () => {
      chanRef.current = null;
      chan.close();
    };
  }, [spaceId, me]);

  // Someone who closed their tab mid-sentence shouldn't hold a box forever.
  useEffect(() => {
    const t = setInterval(() => {
      setEditors((all) => {
        const now = Date.now();
        const keep = Object.fromEntries(Object.entries(all).filter(([, v]) => now - v.at < 7000));
        return Object.keys(keep).length === Object.keys(all).length ? all : keep;
      });
    }, 2000);
    return () => clearInterval(t);
  }, []);
  const lockedBy = useMemo(() => {
    const m = new Map<string, { name: string; color: string }>();
    for (const v of Object.values(editors)) m.set(v.id, v);
    return m;
  }, [editors]);

  // Once a stroke is on the board, stop drawing its live copy.
  useEffect(() => {
    const ids = new Set(board.strokes.map((x) => x.id));
    for (const [uid, l] of others.current) if (ids.has(l.id)) others.current.delete(uid);
    kick();
  }, [board, kick]);

  // ── coordinates + hit testing ──
  const local = (e: { clientX: number; clientY: number }) => {
    const r = surfaceRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toBoard = (e: { clientX: number; clientY: number }) => {
    const p = local(e);
    const { k, ox, oy } = vRef.current;
    return { x: (p.x - ox) / k, y: (p.y - oy) / k };
  };
  const itemEls = useRef(new Map<string, HTMLElement>());
  /** An item's box in board units (text boxes are measured: they grow with their words). */
  const rectOf = (it: BoardItem) => {
    if (it.kind === "image") return { x: it.x, y: it.y, w: it.w, h: it.h };
    const el = itemEls.current.get(it.id);
    return { x: it.x, y: it.y, w: el?.offsetWidth ?? it.w ?? 200, h: el?.offsetHeight ?? it.size * 1.3 };
  };
  const textAt = (x: number, y: number): TextItem | null => {
    for (let i = board.items.length - 1; i >= 0; i--) {
      const it = board.items[i];
      if (it.kind !== "text" || it.offBoard) continue;
      const r = rectOf(it);
      if (x >= r.x - 6 && x <= r.x + r.w + 6 && y >= r.y - 6 && y <= r.y + r.h + 6) return it;
    }
    return null;
  };

  // ── undo (only ever your own things) ──
  const undos = useRef<Undo[]>([]);
  const undo = useCallback(() => {
    const u = undos.current.pop();
    if (!u) return;
    updateBoard(spaceId, (b) => {
      if (u.kind === "stroke") return { ...b, strokes: b.strokes.filter((x) => x.id !== u.id) };
      if (u.kind === "add") return { ...b, items: b.items.filter((x) => x.id !== u.id) };
      // Words that were only taken off the board come back onto it.
      if (b.items.some((x) => x.id === u.item.id))
        return { ...b, items: b.items.map((x) => (x.id === u.item.id && x.kind === "text" ? { ...x, offBoard: undefined } : x)) };
      return { ...b, items: [...b.items, u.item] };
    });
  }, [spaceId]);

  // ── rubbing out ──
  const erasing = useRef<{ circles: [number, number][]; lastCommit: number } | null>(null);
  const commitErase = useCallback(() => {
    const e = erasing.current;
    if (!e || !e.circles.length) return;
    const circles = e.circles;
    e.circles = [];
    e.lastCommit = performance.now();
    updateBoard(spaceId, (b) => {
      let strokes = b.strokes;
      const ghosts = [...b.ghosts];
      for (const [x, y] of circles) {
        const r = eraseAt(strokes, x, y, ERASER_R);
        strokes = r.strokes;
        ghosts.push(...r.wiped);
      }
      // Typed boxes and photos stay put: a stray rub shouldn't take out someone's whole speech.
      return { ...b, strokes, ghosts: ghosts.slice(-MAX_GHOSTS) };
    });
  }, [spaceId]);

  // ── text boxes ──
  const [editing, setEditingState] = useState<string | null>(null);
  // Mirrored in a ref: blur handlers fire a tick late, after you may already be in the next box.
  const editingRef = useRef<string | null>(null);
  const setEditing = useCallback((id: string | null) => {
    editingRef.current = id;
    setEditingState(id);
  }, []);
  /** Where you tapped (as a character offset into the box), so the caret lands there and not at the end. */
  const caretAt = useRef<number | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pendingHtml = useRef<{ id: string; html: string } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const createdNow = useRef(new Set<string>());

  const flushText = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const p = pendingHtml.current;
    pendingHtml.current = null;
    if (!p) return;
    const html = sanitize(p.html);
    const text = toPlain(html);
    updateBoard(spaceId, (b) => ({ ...b, items: b.items.map((it) => (it.id === p.id && it.kind === "text" ? { ...it, html, text } : it)) }));
  }, [spaceId]);

  const onTextInput = useCallback(
    (id: string, html: string) => {
      pendingHtml.current = { id, html };
      // Friends see the words appear as you type, a few times a second.
      if (!saveTimer.current) saveTimer.current = setTimeout(flushText, 250);
    },
    [flushText],
  );

  /** Bring a box close enough to read before typing into it (phones, or zoomed way out). */
  const ensureReadable = useCallback(
    (it: TextItem) => {
      const { w, h } = sizeRef.current;
      if (!w) return;
      const k0 = baseScale(w, h);
      const cur = camRef.current;
      if (it.size * k0 * cur.z >= READABLE_PX) return;
      const z = READABLE_PX / (it.size * k0);
      // Just under the floating tools (full screen), so the keyboard doesn't cover it.
      const surf = surfaceRef.current?.getBoundingClientRect();
      const head = surfaceRef.current?.closest(".wb")?.querySelector(".wb-head")?.getBoundingClientRect();
      const top = variant === "big" && head && surf ? head.bottom - surf.top + 60 : 44;
      setCam(pin(it.x, it.y, 28, Math.min(top, h * 0.4), z, w, h));
    },
    [setCam, variant],
  );

  const stopEditing = useCallback(
    (which?: string) => {
      const id = editingRef.current;
      if (!id || (which && which !== id)) return;
    if (editorRef.current) onTextInput(id, editorRef.current.innerHTML);
    flushText();
    setEditing(null);
    const wasNew = createdNow.current.has(id);
    createdNow.current.delete(id);
    // An empty box is just a misclick: take it away again.
    const el = editorRef.current;
    const empty = el ? !toPlain(el.innerHTML) : false;
    if (empty) {
      updateBoard(spaceId, (b) => ({ ...b, items: b.items.filter((x) => x.id !== id) }));
    } else if (wasNew) {
      undos.current.push({ kind: "add", id });
    }
    },
    [flushText, onTextInput, spaceId, setEditing],
  );

  const startEditing = useCallback(
    (it: TextItem) => {
      // Straight from one box into another: finish the first one properly.
      if (editingRef.current && editingRef.current !== it.id) stopEditing(editingRef.current);
      setTool((t) => (t === "erase" || t === "move" ? "pen" : t));
      setEditing(it.id);
      if (!docRef.current) ensureReadable(it);
    },
    [ensureReadable, stopEditing, setEditing],
  );

  const newBox = useCallback(
    (x: number, y: number, html = "") => {
      const id = newId("txt");
      const item: TextItem = {
        id,
        by: me,
        kind: "text",
        text: toPlain(html),
        html,
        w: TEXT_W,
        color,
        x: Math.round(x),
        y: Math.round(y - TEXT_SIZE * 0.6),
        size: TEXT_SIZE,
      };
      createdNow.current.add(id);
      updateBoard(spaceId, (b) => ({ ...b, items: [...b.items, item] }));
      startEditing(item);
    },
    [me, color, spaceId, startEditing],
  );

  // Tell the others which box is mine right now (and keep saying so while I type).
  useEffect(() => {
    const chan = chanRef.current;
    if (readOnly || !chan) return;
    const send = (id: string | null) => chan.postMessage({ t: "edit", uid: me, name: myName, color: myColor, id } satisfies Msg);
    send(editing);
    if (!editing) return;
    const t = setInterval(() => send(editing), 2500);
    return () => {
      clearInterval(t);
      send(null);
    };
  }, [editing, readOnly, me, myName, myColor]);

  // Someone else deleted the box I was in? Let go of it.
  useEffect(() => {
    if (editing && !board.items.some((x) => x.id === editing && (doc || !(x.kind === "text" && x.offBoard)))) {
      createdNow.current.delete(editing);
      setEditing(null);
    }
  }, [board, editing, setEditing, doc]);

  const removeItem = useCallback(
    (id: string) => {
      const it = board.items.find((x) => x.id === id);
      if (!it) return;
      if (editing === id) {
        pendingHtml.current = null;
        createdNow.current.delete(id);
        setEditing(null);
      }
      if (it.by === me && !(it.kind === "text" && !it.text)) undos.current.push({ kind: "remove", item: it });
      // Typed words are also the doc. Taking them off the board leaves the doc alone.
      if (it.kind === "text" && it.text.trim()) {
        updateBoard(spaceId, (b) => ({ ...b, items: b.items.map((x) => (x.id === id && x.kind === "text" ? { ...x, offBoard: true } : x)) }));
        say("off the board. still in the doc");
        return;
      }
      updateBoard(spaceId, (b) => ({ ...b, items: b.items.filter((x) => x.id !== id) }));
    },
    [board, editing, me, spaceId],
  );

  // ── moving things (with the ink that's on them) ──
  const beginDrag = (it: BoardItem, p: { x: number; y: number }) => {
    const r = rectOf(it);
    const on = new Set<string>();
    for (const st of board.strokes) if (mostlyInside(st, r)) on.add(st.id);
    dragRef.current = { id: it.id, sx: p.x, sy: p.y, dx: 0, dy: 0, strokes: on, moved: false };
    setDrag(dragRef.current);
  };
  const dragRef = useRef<Drag | null>(null);
  const moveDrag = (p: { x: number; y: number }) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = Math.round(p.x - d.sx);
    const dy = Math.round(p.y - d.sy);
    const moved = d.moved || Math.hypot(dx, dy) * vRef.current.k > TAP_PX;
    dragRef.current = { ...d, dx, dy, moved };
    setDrag(dragRef.current);
  };
  /** Returns true if it actually moved (false = it was a tap). */
  const endDrag = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d || !d.moved) return false;
    updateBoard(spaceId, (b) => ({
      ...b,
      items: b.items.map((it) => (it.id === d.id ? { ...it, x: it.x + d.dx, y: it.y + d.dy } : it)),
      strokes: b.strokes.map((st) => (d.strokes.has(st.id) ? shift(st, d.dx, d.dy) : st)),
    }));
    return true;
  };
  const gripHandlers = (it: BoardItem) =>
    readOnly
      ? {}
      : {
          onPointerDown: (e: React.PointerEvent) => {
            if (e.button > 0) return;
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            beginDrag(it, toBoard(e));
          },
          onPointerMove: (e: React.PointerEvent) => moveDrag(toBoard(e)),
          onPointerUp: () => endDrag(),
          onPointerCancel: () => endDrag(),
        };

  // Widening or narrowing a text box from its right edge.
  const resizing = useRef<{ id: string; x0: number; w0: number } | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const resizeHandlers = (it: TextItem) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      resizing.current = { id: it.id, x0: toBoard(e).x, w0: rectOf(it).w };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const r = resizing.current;
      if (!r) return;
      const w = Math.round(Math.max(140, Math.min(1500, r.w0 + toBoard(e).x - r.x0)));
      setWidths((m) => ({ ...m, [r.id]: w }));
    },
    onPointerUp: () => {
      const r = resizing.current;
      resizing.current = null;
      if (!r) return;
      const w = widths[r.id];
      if (w) updateBoard(spaceId, (b) => ({ ...b, items: b.items.map((x) => (x.id === r.id ? { ...x, w } : x)) }));
      setWidths((m) => {
        const { [r.id]: _, ...rest } = m;
        return rest;
      });
      editorRef.current?.focus();
    },
  });

  // ── pointer input: one finger/mouse/pen draws; two fingers (or Move, or space, or the middle button) move around ──
  const pointers = useRef(new Map<number, { x: number; y: number; type: string }>());
  const gesture = useRef<
    | { kind: "pinch"; d0: number; bx: number; by: number; z0: number }
    | { kind: "pan"; x0: number; y0: number; cam0: Cam; id: number }
    | { kind: "item"; id: number; textId?: string }
    | { kind: "done" }
    | null
  >(null);
  const penSeen = useRef(false);
  const spaceHeld = useRef(false);
  const [panning, setPanning] = useState(false);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number; stroke: string | null } | null>(null);

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const { k, ox, oy } = vRef.current;
    gesture.current = { kind: "pinch", d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), bx: (mx - ox) / k, by: (my - oy) / k, z0: camRef.current.z };
  };

  const cancelInk = () => {
    // A second finger landed: whatever the first one started was the start of a pinch, not a stroke.
    if (mine.current) {
      chanRef.current?.postMessage({ t: "end", uid: me, id: mine.current.id } satisfies Msg);
      mine.current = null;
      outbox.current = [];
    }
    if (erasing.current) {
      commitErase();
      erasing.current = null;
      setErasePreview(null);
    }
    kick();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canNav || !size.w) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-board-ui]")) return;
    const sp = local(e);
    pointers.current.set(e.pointerId, { x: sp.x, y: sp.y, type: e.pointerType });
    surfaceRef.current!.setPointerCapture(e.pointerId);
    setPalette(false);
    if (e.pointerType === "pen") penSeen.current = true;

    if (pointers.current.size === 2) {
      cancelInk();
      if (dragRef.current) endDrag();
      startPinch();
      return;
    }
    if (pointers.current.size > 2) return;

    if (readOnly) {
      if (e.button > 1) return;
      gesture.current = { kind: "pan", x0: sp.x, y0: sp.y, cam0: camRef.current, id: e.pointerId };
      setPanning(true);
      return;
    }

    // Tapping off the box you're typing in just finishes it.
    if (editing) {
      stopEditing();
      gesture.current = { kind: "done" };
      return;
    }

    const p = toBoard(e);
    // Fingers move the board once you've picked up a stylus (so your palm doesn't draw).
    const pan = tool === "move" || spaceHeld.current || e.button === 1 || (e.pointerType === "touch" && penSeen.current);
    if (pan) {
      gesture.current = { kind: "pan", x0: sp.x, y0: sp.y, cam0: camRef.current, id: e.pointerId };
      setPanning(true);
      return;
    }
    if (e.button > 0) return;

    if (tool === "type") {
      e.preventDefault();
      const hit = textAt(p.x, p.y);
      if (hit) {
        if (lockedBy.has(hit.id)) {
          say(`${lockedBy.get(hit.id)!.name}'s typing in that one`);
          gesture.current = { kind: "done" };
          return;
        }
        beginDrag(hit, p);
        gesture.current = { kind: "item", id: e.pointerId, textId: hit.id };
        return;
      }
      newBox(p.x, p.y);
      gesture.current = { kind: "done" };
      return;
    }

    if (tool === "erase") {
      erasing.current = { circles: [[p.x, p.y]], lastCommit: performance.now() };
      eraser.current = p;
      setErasePreview(applyErase(board, p.x, p.y));
      gesture.current = null;
      kick();
      return;
    }

    const wf = widthFactor(e.pointerType, e.pressure, 0, 100);
    mine.current = { id: newId("st"), color, w: MARKER_W, pts: [Math.round(p.x), Math.round(p.y), wf], lastX: p.x, lastY: p.y, lastT: e.timeStamp, wf, sx: sp.x, sy: sp.y, far: false };
    outbox.current.push(Math.round(p.x), Math.round(p.y), wf);
    gesture.current = null;
    kick();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!canNav) return;
    const sp = local(e);
    const p = toBoard(e);
    hover.current = p;
    const ptr = pointers.current.get(e.pointerId);
    if (ptr) {
      ptr.x = sp.x;
      ptr.y = sp.y;
    }
    const g = gesture.current;
    if (g?.kind === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setCam(pin(g.bx, g.by, (a.x + b.x) / 2, (a.y + b.y) / 2, (g.z0 * d) / g.d0, size.w, size.h));
      return;
    }
    if (g?.kind === "pan") {
      if (e.pointerId !== g.id) return;
      const { k } = vRef.current;
      setCam({ ...g.cam0, cx: g.cam0.cx - (sp.x - g.x0) / k, cy: g.cam0.cy - (sp.y - g.y0) / k });
      return;
    }
    if (readOnly) return;
    if (g?.kind === "item") {
      moveDrag(p);
      return;
    }
    if (g?.kind === "done") return;

    if (tool === "erase") {
      eraser.current = p;
      if (erasing.current) {
        erasing.current.circles.push([p.x, p.y]);
        setErasePreview((prev) => applyErase(prev ?? board, p.x, p.y));
        // Others see it go as you rub, a few times a second.
        if (performance.now() - erasing.current.lastCommit > 280) commitErase();
      }
      kick();
      return;
    }
    const m = mine.current;
    if (!m) return;
    if (!m.far && Math.hypot(sp.x - m.sx, sp.y - m.sy) > TAP_PX) m.far = true;
    // Some browsers (and synthetic events) hand back an empty list; fall back to the event itself.
    const coalesced = e.nativeEvent.getCoalescedEvents?.();
    const events = coalesced && coalesced.length ? coalesced : [e.nativeEvent];
    for (const ev of events) {
      const q = toBoard(ev);
      const dx = q.x - m.lastX;
      const dy = q.y - m.lastY;
      const dist = Math.hypot(dx, dy);
      if (dist < 1.2) continue;
      const dt = Math.max(1, ev.timeStamp - m.lastT);
      m.wf = widthFactor(ev.pointerType, ev.pressure, (dist * vRef.current.k) / dt, m.wf);
      // Fill gaps so the stroke is evenly sampled.
      const steps = Math.max(1, Math.floor(dist / SAMPLE));
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(m.lastX + (dx * i) / steps);
        const y = Math.round(m.lastY + (dy * i) / steps);
        m.pts.push(x, y, m.wf);
        outbox.current.push(x, y, m.wf);
      }
      m.lastX = q.x;
      m.lastY = q.y;
      m.lastT = ev.timeStamp;
    }
    // Send points straight from input (not only from the draw loop, which pauses in background tabs).
    const chan = chanRef.current;
    if (chan && outbox.current.length && e.timeStamp - lastSent.current > 30) {
      chan.postMessage({ t: "pts", uid: me, name: myName, id: m.id, color: m.color, w: m.w, pts: outbox.current } satisfies Msg);
      outbox.current = [];
      lastSent.current = e.timeStamp;
    }
    kick();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!canNav) return;
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === "pinch") {
      // Lifting one finger of a pinch shouldn't start drawing with the other.
      if (pointers.current.size === 0) gesture.current = null;
      else gesture.current = { kind: "done" };
      return;
    }
    if (g) {
      if (pointers.current.size === 0) gesture.current = null;
      if (g.kind === "pan") setPanning(spaceHeld.current);
      if (!readOnly && g.kind === "item") {
        const moved = endDrag();
        if (!moved && g.textId) {
          const it = board.items.find((x) => x.id === g.textId);
          if (it?.kind === "text") {
            caretAt.current = textOffsetAt(itemEls.current.get(it.id), e.clientX, e.clientY);
            startEditing(it);
          }
        }
      }
      return;
    }
    if (readOnly) return;

    if (tool === "erase") {
      if (erasing.current) {
        commitErase();
        erasing.current = null;
        setErasePreview(null);
      }
      return;
    }
    const m = mine.current;
    if (!m) return;
    mine.current = null;
    const chan = chanRef.current;
    const tap = !m.far;
    const p = { x: m.pts[0], y: m.pts[1] };

    // A tap on a text box opens it. (Drawing across one still draws.)
    const onText = tap ? textAt(p.x, p.y) : null;
    // Two quick taps on empty board: a text box, no stray dots left behind.
    const now = performance.now();
    const lt = lastTap.current;
    const dbl = tap && !onText && lt && now - lt.t < 380 && Math.hypot(p.x - lt.x, p.y - lt.y) * vRef.current.k < 14;

    if (onText || dbl) {
      outbox.current = [];
      chan?.postMessage({ t: "end", uid: me, id: m.id } satisfies Msg);
      lastTap.current = null;
      kick();
      if (onText) {
        if (lockedBy.has(onText.id)) say(`${lockedBy.get(onText.id)!.name}'s typing in that one`);
        else {
          caretAt.current = textOffsetAt(itemEls.current.get(onText.id), e.clientX, e.clientY);
          startEditing(onText);
        }
        return;
      }
      if (lt?.stroke) {
        const sid = lt.stroke;
        undos.current = undos.current.filter((u) => !(u.kind === "stroke" && u.id === sid));
        updateBoard(spaceId, (b) => ({ ...b, strokes: b.strokes.filter((x) => x.id !== sid) }));
      }
      newBox(p.x, p.y);
      return;
    }

    if (outbox.current.length && chan) {
      chan.postMessage({ t: "pts", uid: me, name: myName, id: m.id, color: m.color, w: m.w, pts: outbox.current } satisfies Msg);
      outbox.current = [];
    }
    chan?.postMessage({ t: "end", uid: me, id: m.id } satisfies Msg);
    const stroke: Stroke = { id: m.id, by: me, color: m.color, w: m.w, pts: m.pts };
    undos.current.push({ kind: "stroke", id: m.id });
    lastTap.current = tap ? { t: now, x: p.x, y: p.y, stroke: m.id } : null;
    updateBoard(spaceId, (b) => ({ ...b, strokes: [...b.strokes, stroke] }));
    kick();
  };

  const onPointerLeave = () => {
    eraser.current = null;
    hover.current = null;
    kick();
  };

  // Trackpad / wheel: pinch (or ctrl + wheel) zooms; full screen, plain scrolling moves around.
  // In the panel, plain scrolling still scrolls the page, so the board can't trap you.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el || !canNav) return;
    const onWheel = (e: WheelEvent) => {
      const { w, h } = sizeRef.current;
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? h : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const c = camRef.current;
        setCam(zoomAt(c, c.z * Math.exp(-e.deltaY * unit * 0.01), e.clientX - r.left, e.clientY - r.top, w, h));
      } else if (variant === "big") {
        e.preventDefault();
        const { k } = vRef.current;
        setCam((c) => ({ ...c, cx: c.cx + (e.deltaX * unit) / k, cy: c.cy + (e.deltaY * unit) / k }));
      }
    };
    // Safari's trackpad pinch.
    let g0 = 1;
    const onGStart = (e: Event) => {
      e.preventDefault();
      g0 = camRef.current.z;
    };
    const onGChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale: number; clientX: number; clientY: number };
      const { w, h } = sizeRef.current;
      const r = el.getBoundingClientRect();
      setCam(zoomAt(camRef.current, g0 * ge.scale, ge.clientX - r.left, ge.clientY - r.top, w, h));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGStart);
    el.addEventListener("gesturechange", onGChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGStart);
      el.removeEventListener("gesturechange", onGChange);
    };
  }, [canNav, variant, setCam]);

  const zoomBy = (f: number) => {
    const { w, h } = sizeRef.current;
    setCam((c) => zoomAt(c, c.z * f, w / 2, h / 2, w, h));
  };

  // Keys: ⌘Z undo, space-drag to move, ⌘+/⌘− zoom (full screen), and just start typing to write.
  useEffect(() => {
    if (!canNav) return;
    const inField = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable='true']");
    const onKey = (e: KeyboardEvent) => {
      if (inField(e.target)) return;
      // The panel stays mounted under the full-screen board; only the one on top listens.
      if (variant !== "big" && document.querySelector(".wb-big")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!readOnly && mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (docRef.current) return;
      if (variant === "big" && mod && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")) {
        e.preventDefault();
        if (e.key === "0") setCam(HOME);
        else zoomBy(e.key === "-" ? 1 / 1.25 : 1.25);
        return;
      }
      if (!readOnly && e.key === " " && (hover.current || variant === "big")) {
        e.preventDefault();
        if (!spaceHeld.current) {
          spaceHeld.current = true;
          setPanning(true);
        }
        return;
      }
      // Typing with the pointer over the board starts a text box right there. No tool switching.
      if (!readOnly && !mod && !e.altKey && e.key.length === 1 && !editing && (hover.current || variant === "big")) {
        e.preventDefault();
        const { w, h } = sizeRef.current;
        const { k, ox, oy } = vRef.current;
        const at = hover.current ?? { x: (w * 0.2 - ox) / k, y: (h * 0.3 - oy) / k };
        newBox(at.x, at.y, escapeHtml(e.key));
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === " " && spaceHeld.current) {
        spaceHeld.current = false;
        if (gesture.current?.kind !== "pan") setPanning(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canNav, readOnly, variant, undo, editing, newBox, setCam]);

  // ── photos ──
  const { requireVerifiedForUpload } = useAuth();
  const photoRef = useRef<HTMLInputElement>(null);
  const [aside, setAside] = useState<string | null>(null);
  const addPhoto = async (f: File | undefined) => {
    if (!f) return;
    if (!requireVerifiedForUpload()) return;
    try {
      const id = await tapeImage(spaceId, f, me);
      undos.current.push({ kind: "add", id });
      say("taped it up");
    } catch {
      say("couldn't read that one");
    }
  };
  const asideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = (t: string) => {
    setAside(t);
    if (asideTimer.current) clearTimeout(asideTimer.current);
    asideTimer.current = setTimeout(() => setAside(null), 1900);
  };

  // A couple of old smudges that never quite came off (seeded, so they stay put).
  const smudges = useBoardSmudges(spaceId);

  const tools = readOnly ? (
    canNav && (
      <div className="wb-tools" data-board-ui>
        <ToolChip on={false} onClick={() => toggleDoc(true)} seedKey="wb:doc">
          Doc
        </ToolChip>
      </div>
    )
  ) : (
    <div className="wb-tools" data-board-ui>
      <div className="wb-color-wrap">
        <button
          type="button"
          className="wb-color"
          onClick={() => {
            setTool("pen");
            setPalette((p) => !p);
          }}
          aria-label={`Marker colour: ${MARKERS.find((m) => m.hex === color)?.name}. Change`}
          aria-expanded={palette}
        >
          <span className="wb-color-ring">
            <Wobble seedKey="wb:color-ring" fill="#fff" stroke="var(--ink)" strokeWidth={tool === "pen" ? 2.5 : 1.2} estWidth={44} />
          </span>
          <Wobble seedKey="wb:color" fill={color} estWidth={34} />
        </button>
        {palette && (
          <div className="wb-palette" role="radiogroup" aria-label="Marker colour">
            {MARKERS.map((m) => (
              <button
                key={m.hex}
                type="button"
                role="radio"
                aria-checked={color === m.hex}
                aria-label={m.name}
                className={`wb-swatch ${color === m.hex ? "is-on" : ""}`}
                onClick={() => {
                  setColor(m.hex);
                  setTool("pen");
                  setPalette(false);
                }}
              >
                <Wobble seedKey={`wb:marker:${m.name}`} fill={m.hex} estWidth={30} />
              </button>
            ))}
          </div>
        )}
      </div>
      <ToolChip on={tool === "erase"} onClick={() => setTool((t) => (t === "erase" ? "pen" : "erase"))} seedKey="wb:rub">
        Rub out
      </ToolChip>
      <ToolChip on={tool === "type"} onClick={() => setTool((t) => (t === "type" ? "pen" : "type"))} seedKey="wb:type">
        Type
      </ToolChip>
      <ToolChip on={tool === "move"} onClick={() => setTool((t) => (t === "move" ? "pen" : "move"))} seedKey="wb:move">
        Move
      </ToolChip>
      <ToolChip
        on={false}
        onClick={() => {
          if (!requireVerifiedForUpload()) return;
          photoRef.current?.click();
        }}
        seedKey="wb:photo"
      >
        Add a photo
      </ToolChip>
      <input
        ref={photoRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          addPhoto(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <ToolChip on={false} onClick={() => toggleDoc(true)} seedKey="wb:doc">
        Doc
      </ToolChip>
    </div>
  );
  const docTools = canNav && (
    <div className="wb-tools" data-board-ui>
      <ToolChip on={false} onClick={() => exportPdf()} seedKey="wb:pdf">
        Save as PDF
      </ToolChip>
      <ToolChip on={false} onClick={() => exportWord()} seedKey="wb:word">
        Save as Word
      </ToolChip>
      <ToolChip on onClick={() => toggleDoc(false)} seedKey="wb:doc-on">
        Doc
      </ToolChip>
    </div>
  );
  // Separate from the tools so phones can put it up by the title (mockup 6, phone).
  const sizeToggle = onOpenBig ? (
    <ToolChip
      on
      onClick={() => {
        stopEditing();
        onOpenBig(doc);
      }}
      seedKey="wb:big"
      className="wb-size"
    >
      Open big
    </ToolChip>
  ) : onClose ? (
    <ToolChip
      on
      onClick={() => {
        stopEditing();
        onClose();
      }}
      seedKey="wb:close"
      className="wb-size"
    >
      Put it back
    </ToolChip>
  ) : null;

  // ── the doc view ──
  const docItems = useMemo(() => docOrder(board.items), [board.items]);
  const toggleDoc = (on: boolean) => {
    stopEditing();
    setPalette(false);
    setDoc(on);
  };
  /** A new piece of writing goes on the board under everything that's typed there already. */
  const addDocBlock = () => {
    const texts = board.items.filter((i): i is TextItem => i.kind === "text");
    if (!texts.length) return newBox(120, 140);
    const bottom = Math.max(...texts.map((t) => t.y + estHeight(t)));
    newBox(Math.min(...texts.map((t) => t.x)), bottom + 60);
  };
  const exportPdf = () => {
    stopEditing();
    const items = docOrder(readBoard(spaceId).items);
    if (!items.length) return say("nothing typed to save yet");
    printDoc(docTitle, items);
  };
  const exportWord = async () => {
    stopEditing();
    const items = docOrder(readBoard(spaceId).items);
    if (!items.length) return say("nothing typed to save yet");
    try {
      await downloadWord(docTitle, items);
      say("saved it");
    } catch {
      say("couldn't make the Word file");
    }
  };
  const docView = doc && (
    <div className="wb-doc-wrap">
      <div className="wb-doc">
        <article
          className="wb-doc-page"
          // Clicking the page past the last paragraph keeps writing, like any doc.
          onMouseDown={(e) => {
            if (!readOnly && !(e.target as HTMLElement).closest(".wb-doc-block") && editingRef.current) e.preventDefault();
          }}
          onClick={(e) => {
            if (readOnly) return;
            if ((e.target as HTMLElement).closest(".wb-doc-block")) return;
            const last = docItems[docItems.length - 1];
            if (last && editingRef.current === last.id) {
              const el = editorRef.current;
              if (!el) return;
              el.focus();
              const r = document.createRange();
              r.selectNodeContents(el);
              r.collapse(false);
              window.getSelection()?.removeAllRanges();
              window.getSelection()?.addRange(r);
              return;
            }
            if (last && !lockedBy.has(last.id)) startEditing(last);
            else addDocBlock();
          }}
        >
          <h1 className="wb-doc-title">{docTitle}</h1>
          {docItems.map((it) => (
            <DocBlock
              key={it.id}
              item={it}
              editing={!readOnly && editing === it.id}
              lockedBy={lockedBy.get(it.id)}
              editorRef={editorRef}
              caretAt={caretAt}
              onInput={(html) => onTextInput(it.id, html)}
              onDone={() => stopEditing(it.id)}
              onOpen={(e) => {
                if (readOnly) return;
                const who = lockedBy.get(it.id);
                if (who) return say(`${who.name}'s typing in that one`);
                caretAt.current = textOffsetAt(e.currentTarget as HTMLElement, e.clientX, e.clientY);
                startEditing(it);
              }}
            />
          ))}
          {!docItems.length && (
            <p className="hand wb-doc-empty">
              {readOnly ? "Nothing was typed on the board." : "Nothing's typed on the board yet. Click here and start writing."}
            </p>
          )}
        </article>
      </div>
      {aside && (
        <span className="hand wb-aside" aria-live="polite">
          {aside}
        </span>
      )}
    </div>
  );

  const empty = !shown.strokes.length && !shown.items.length;
  const pct = Math.round(cam.z * 100);

  return (
    <div className={`wb wb-${variant} tool-${readOnly ? "move" : tool} ${editing ? "is-editing" : ""} ${panning ? "is-panning" : ""} ${isFinished ? "is-finished" : ""}`}>
      {variant !== "preview" && (
        <div className="wb-head">
          <h2 className="hand wb-title">{title}</h2>
          {editing ? <FormatBar editorRef={editorRef} onDone={() => stopEditing()} /> : doc ? docTools : tools}
          {sizeToggle}
        </div>
      )}
      {docView}
      <div className="wb-fit" hidden={doc}>
        <div
          ref={surfaceRef}
          className={`wb-surface ${isPreview && onOpenBig ? "is-clickable" : ""}`}
          onClick={() => isPreview && onOpenBig?.(false)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={onPointerLeave}
          onContextMenu={(e) => !readOnly && e.preventDefault()}
          role={isPreview ? (onOpenBig ? "button" : "img") : undefined}
          tabIndex={isPreview && onOpenBig ? 0 : undefined}
          onKeyDown={(e) => {
            if (isPreview && onOpenBig && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onOpenBig(false);
            }
          }}
          aria-label={
            isPreview
              ? onOpenBig
                ? "Inspect the whiteboard"
                : "The whiteboard"
              : readOnly
                ? "Whiteboard, read only. Drag to move around, pinch or scroll to zoom."
                : "Whiteboard. Draw with a mouse, finger or pen. Double-click, or just start typing, to write."
          }
        >
          {/* The board itself, in board units, moved by your camera. Taped photos and typed words sit under the ink. */}
          {size.w > 0 && !doc && (
            <div className="wb-world" style={{ transform: `translate(${ox}px, ${oy}px) scale(${k})`, ["--k" as string]: k }}>
              <div
                className="wb-sheet"
                style={{ left: WORLD.x0, top: WORLD.y0, width: WORLD.x1 - WORLD.x0, height: WORLD.y1 - WORLD.y0, backgroundImage: smudges }}
              />
              {/* Typed words always sit above taped paper, or a new snip would hide them. */}
              {[...shown.items]
                .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "image" ? -1 : 1))
                .map((it) =>
                  it.kind === "image" ? (
                    <div key={it.id} className="wb-photo" style={{ left: it.x, top: it.y, width: it.w, height: it.h, transform: `rotate(${it.rot}deg)` }}>
                      <BoardPhoto spaceId={spaceId} blob={it.blob} />
                      <span className="wb-tape" data-board-ui={readOnly ? undefined : true} title={readOnly ? undefined : "Drag to move"} aria-hidden {...gripHandlers(it)} />
                      {!readOnly && (
                        <button type="button" className="wb-peel" data-board-ui onClick={() => removeItem(it.id)} aria-label="Take it off the board">
                          ×
                        </button>
                      )}
                    </div>
                  ) : (
                    <TextBox
                      key={it.id}
                      item={it}
                      width={widths[it.id] ?? it.w}
                      editing={editing === it.id}
                      lockedBy={lockedBy.get(it.id)}
                      readOnly={readOnly}
                      register={(el) => (el ? itemEls.current.set(it.id, el) : itemEls.current.delete(it.id))}
                      editorRef={editorRef}
                      onInput={(html) => onTextInput(it.id, html)}
                      onDone={() => stopEditing(it.id)}
                      caretAt={caretAt}
                      grip={gripHandlers(it)}
                      resize={resizeHandlers(it)}
                      onRemove={() => removeItem(it.id)}
                    />
                  ),
                )}
            </div>
          )}
          <canvas ref={inkRef} className="wb-ink" aria-hidden />
          <canvas ref={liveRef} className="wb-live" aria-hidden />
          {canNav && (
            <div className="wb-zoom" data-board-ui>
              <button type="button" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">
                −
              </button>
              <span className="wb-zoom-n" aria-live="polite">
                {pct}%
              </span>
              <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
                +
              </button>
              {(pct !== 100 || Math.abs(cam.cx - HOME.cx) > 4 || Math.abs(cam.cy - HOME.cy) > 4) && (
                <button type="button" className="wb-zoom-home" onClick={() => setCam(HOME)}>
                  middle
                </button>
              )}
            </div>
          )}
          {!readOnly && empty && !editing && (
            <p className="hand wb-hint" aria-hidden>
              <span className="wb-hint-fine">Draw anywhere. Double-click, or just start typing, for a text box. Pinch or ⌘-scroll to zoom.</span>
              <span className="wb-hint-coarse">Draw with a finger. Double-tap for a text box. Two fingers to move around.</span>
            </p>
          )}
          {aside && (
            <span className="hand wb-aside" aria-live="polite">
              {aside}
            </span>
          )}
          {readOnly && empty && <span className="hand wb-empty">{isFinished ? "Clean board. Nobody wrote on it." : "Clean board. Nobody's written on it yet."}</span>}
        </div>
      </div>
    </div>
  );
}

// ───────────── text boxes ─────────────

function TextBox({
  item,
  width,
  editing,
  lockedBy,
  readOnly,
  register,
  editorRef,
  onInput,
  onDone,
  grip,
  resize,
  onRemove,
  caretAt,
}: {
  item: TextItem;
  caretAt: React.MutableRefObject<number | null>;
  width?: number;
  editing: boolean;
  lockedBy?: { name: string; color: string };
  readOnly: boolean;
  register: (el: HTMLElement | null) => void;
  editorRef: React.MutableRefObject<HTMLDivElement | null>;
  onInput: (html: string) => void;
  onDone: () => void;
  grip: Record<string, unknown>;
  resize: Record<string, unknown>;
  onRemove: () => void;
}) {
  const html = useMemo(() => sanitize(item.html ?? escapeHtml(item.text)), [item.html, item.text]);
  const style: React.CSSProperties = { left: item.x, top: item.y, fontSize: item.size, color: item.color, width: width ?? undefined };
  return (
    <div
      ref={register}
      className={`wb-text hand ${width ? "is-wrapped" : ""} ${editing ? "is-editing" : ""} ${lockedBy ? "is-locked" : ""}`}
      style={{ ...style, ["--who" as string]: lockedBy?.color }}
    >
      {editing ? (
        <Editor html={html} editorRef={editorRef} onInput={onInput} onDone={onDone} at={caretAt} />
      ) : (
        <div className="wb-text-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}
      {lockedBy && <span className="wb-text-who">{lockedBy.name} is typing</span>}
      {!readOnly && !lockedBy && (
        <>
          <span className="wb-tape wb-text-grip" data-board-ui title="Drag to move" aria-hidden {...grip} />
          <button type="button" className="wb-peel" data-board-ui onPointerDown={(e) => e.preventDefault()} onClick={onRemove} aria-label="Delete this text box">
            ×
          </button>
          {editing && <span className="wb-text-resize" data-board-ui title="Drag to make it wider or narrower" aria-hidden {...resize} />}
        </>
      )}
    </div>
  );
}

/** One text box from the board, as a stretch of the doc. Its marker colour shows down the margin. */
function DocBlock({
  item,
  editing,
  lockedBy,
  editorRef,
  caretAt,
  onInput,
  onDone,
  onOpen,
}: {
  item: TextItem;
  editing: boolean;
  lockedBy?: { name: string; color: string };
  editorRef: React.MutableRefObject<HTMLDivElement | null>;
  caretAt: React.MutableRefObject<number | null>;
  onInput: (html: string) => void;
  onDone: () => void;
  onOpen: (e: React.MouseEvent) => void;
}) {
  const html = useMemo(() => sanitize(item.html ?? escapeHtml(item.text)), [item.html, item.text]);
  return (
    <section
      className={`wb-doc-block ${editing ? "is-editing" : ""} ${lockedBy ? "is-locked" : ""}`}
      style={{ ["--mark" as string]: item.color, ["--who" as string]: lockedBy?.color }}
      onClick={editing ? undefined : onOpen}
    >
      {lockedBy && <span className="wb-doc-who">{lockedBy.name} is typing</span>}
      {editing ? (
        <Editor html={html} editorRef={editorRef} onInput={onInput} onDone={onDone} at={caretAt} />
      ) : (
        <div className="wb-text-body" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </section>
  );
}

/** Roughly how tall a box is on the board, without measuring it (the board isn't on screen in the doc view). */
function estHeight(t: TextItem) {
  const plain = t.text || " ";
  const perLine = Math.max(8, Math.floor((t.w ?? 900) / (t.size * 0.45)));
  const lines = plain.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
  return lines * t.size * 1.25;
}

/**
 * The box you're typing in. Uncontrolled: React sets its words once, then
 * stays out of the way, or every keystroke would throw the caret around.
 */
function Editor({
  html,
  editorRef,
  onInput,
  onDone,
  at,
}: {
  html: string;
  editorRef: React.MutableRefObject<HTMLDivElement | null>;
  onInput: (html: string) => void;
  onDone: () => void;
  /** Character offset to put the caret at (where you tapped). Used once. */
  at?: React.MutableRefObject<number | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Read once at first render: React's dev mode runs the effect below twice.
  const [startAt] = useState(() => at?.current ?? null);
  useLayoutEffect(() => {
    const el = ref.current!;
    editorRef.current = el;
    el.innerHTML = html;
    try {
      document.execCommand("styleWithCSS", false, "false");
      document.execCommand("defaultParagraphSeparator", false, "div");
    } catch {}
    el.focus({ preventScroll: true });
    if (at) at.current = null;
    let r = startAt != null ? rangeAtOffset(el, startAt) : null;
    if (!r) {
      r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
    }
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    return () => {
      if (editorRef.current === el) editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") {
      e.preventDefault();
      onDone();
      return;
    }
    // Google Docs' shortcuts for superscript and subscript.
    if (mod && (e.key === "." || e.key === ",")) {
      e.preventDefault();
      format(e.key === "." ? "superscript" : "subscript");
      onInput(ref.current!.innerHTML);
      return;
    }
    if (mod && e.shiftKey && (e.key === "7" || e.key === "8")) {
      e.preventDefault();
      document.execCommand(e.key === "7" ? "insertOrderedList" : "insertUnorderedList");
      onInput(ref.current!.innerHTML);
      return;
    }
    // Typing "- ", "1. " or "# " at the start of a line does what you'd expect.
    if (e.key === " ") {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      if (!sel || !node || node.nodeType !== Node.TEXT_NODE || !sel.isCollapsed) return;
      const before = (node.textContent ?? "").slice(0, sel.anchorOffset);
      const atStart = !node.previousSibling;
      const inList = !!(node.parentElement?.closest("li"));
      const cmd =
        before === "-" || before === "*" || before === "•"
          ? "insertUnorderedList"
          : /^1[.)]$/.test(before)
            ? "insertOrderedList"
            : before === "#"
              ? "heading"
              : null;
      if (!cmd || !atStart || (inList && cmd !== "heading")) return;
      e.preventDefault();
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, sel.anchorOffset);
      sel.removeAllRanges();
      sel.addRange(r);
      document.execCommand("delete");
      if (cmd === "heading") document.execCommand("formatBlock", false, "h3");
      else document.execCommand(cmd);
      onInput(ref.current!.innerHTML);
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const h = e.clipboardData.getData("text/html");
    const t = e.clipboardData.getData("text/plain");
    if (!h && !t) return;
    e.preventDefault();
    document.execCommand("insertHTML", false, h ? sanitize(h) : escapeHtml(t));
    onInput(ref.current!.innerHTML);
  };

  return (
    <div
      ref={ref}
      className="wb-text-body wb-editor"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label="Text box"
      data-board-ui
      spellCheck
      onInput={() => onInput(ref.current!.innerHTML)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onBlur={() => {
        // Clicking a format button keeps focus here; anywhere else outside the board means you're done.
        setTimeout(() => {
          const a = document.activeElement as HTMLElement | null;
          if (ref.current && a !== ref.current && !a?.closest("[data-format]")) onDone();
        }, 0);
      }}
    />
  );
}

/**
 * Run one formatting command in the box you're typing in. Chrome won't turn
 * super/subscript *off* at a bare caret, so we step the caret out of it.
 */
function format(cmd: string) {
  if (cmd === "heading") {
    const isH = /h3/i.test(document.queryCommandValue("formatBlock"));
    document.execCommand("formatBlock", false, isH ? "div" : "h3");
    return;
  }
  if (cmd === "superscript" || cmd === "subscript") {
    const sel = window.getSelection();
    const tag = cmd === "superscript" ? "SUP" : "SUB";
    const inside = sel?.anchorNode && (sel.anchorNode.nodeType === Node.ELEMENT_NODE ? (sel.anchorNode as Element) : sel.anchorNode.parentElement)?.closest(tag);
    if (sel && sel.isCollapsed && inside) {
      const after = document.createTextNode("\u200B");
      inside.after(after);
      const r = document.createRange();
      r.setStart(after, 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
  }
  document.execCommand(cmd);
}

const FORMATS = [
  { cmd: "heading", label: "Heading", aria: "Heading", cls: "f-h" },
  { cmd: "bold", label: "B", aria: "Bold", cls: "f-b" },
  { cmd: "italic", label: "I", aria: "Italic", cls: "f-i" },
  { cmd: "underline", label: "U", aria: "Underline", cls: "f-u" },
  { cmd: "superscript", label: "x²", aria: "Superscript", cls: "f-sup" },
  { cmd: "subscript", label: "x₂", aria: "Subscript", cls: "f-sub" },
  { cmd: "insertUnorderedList", label: "• list", aria: "Bulleted list", cls: "f-ul" },
  { cmd: "insertOrderedList", label: "1. list", aria: "Numbered list", cls: "f-ol" },
] as const;

/** Takes the tools' place while you type: what you'd find at the top of a doc. */
function FormatBar({ editorRef, onDone }: { editorRef: React.MutableRefObject<HTMLDivElement | null>; onDone: () => void }) {
  const [on, setOn] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const read = () => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel?.anchorNode || !el.contains(sel.anchorNode)) return;
      const next: Record<string, boolean> = {};
      for (const f of FORMATS) {
        try {
          next[f.cmd] = f.cmd === "heading" ? /h3/i.test(document.queryCommandValue("formatBlock")) : document.queryCommandState(f.cmd);
        } catch {
          next[f.cmd] = false;
        }
      }
      setOn((p) => (FORMATS.every((f) => p[f.cmd] === next[f.cmd]) ? p : next));
    };
    document.addEventListener("selectionchange", read);
    document.addEventListener("keyup", read);
    read();
    return () => {
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("keyup", read);
    };
  }, [editorRef]);

  const run = (cmd: string) => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    format(cmd);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("selectionchange"));
  };

  return (
    <div className="wb-tools wb-format" data-board-ui data-format role="toolbar" aria-label="Text formatting">
      {FORMATS.map((f) => (
        <button
          key={f.cmd}
          type="button"
          className={`${f.cls} ${on[f.cmd] ? "is-on" : ""}`}
          aria-label={f.aria}
          aria-pressed={!!on[f.cmd]}
          // Keep the caret (and the selection) in the box.
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => run(f.cmd)}
        >
          {f.label}
        </button>
      ))}
      <button type="button" className="wb-format-done" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => onDone()}>
        Done
      </button>
    </div>
  );
}

// ───────────── helpers ─────────────

/** How many characters into `root` the point (x, y) is, or null if it isn't on its words. */
function textOffsetAt(root: HTMLElement | undefined, x: number, y: number): number | null {
  if (!root) return null;
  const r = caretFromPoint(x, y);
  if (!r || !root.contains(r.startContainer)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}

/** The reverse: a collapsed range `off` characters into `root`. */
function rangeAtOffset(root: HTMLElement, off: number): Range | null {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = off;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (left <= len) {
      const r = document.createRange();
      r.setStart(n, left);
      r.collapse(true);
      return r;
    }
    left -= len;
  }
  return null;
}

function caretFromPoint(x: number, y: number): Range | null {
  const d = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (d.caretRangeFromPoint) return d.caretRangeFromPoint(x, y);
  const pos = d.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const r = document.createRange();
  r.setStart(pos.offsetNode, pos.offset);
  r.collapse(true);
  return r;
}

function applyErase(b: Board, x: number, y: number): Board {
  const r = eraseAt(b.strokes, x, y, ERASER_R);
  if (!r.changed) return b;
  return { ...b, strokes: r.strokes, ghosts: [...b.ghosts, ...r.wiped].slice(-MAX_GHOSTS) };
}

const boxes = new WeakMap<Stroke, [number, number, number, number]>();
function bbox(st: Stroke) {
  let b = boxes.get(st);
  if (b) return b;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < st.pts.length; i += 3) {
    const x = st.pts[i];
    const y = st.pts[i + 1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  b = [x0, y0, x1, y1];
  boxes.set(st, b);
  return b;
}

function shift(st: Stroke, dx: number, dy: number): Stroke {
  const pts = st.pts.slice();
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] += dx;
    pts[i + 1] += dy;
  }
  return { ...st, pts };
}

/** Ink "belongs" to a box if most of it was written inside (a little margin for circles and underlines). */
function mostlyInside(st: Stroke, r: { x: number; y: number; w: number; h: number }) {
  const m = 24;
  const b = bbox(st);
  if (b[2] < r.x - m || b[0] > r.x + r.w + m || b[3] < r.y - m || b[1] > r.y + r.h + m) return false;
  let inside = 0;
  const n = st.pts.length / 3;
  for (let i = 0; i < st.pts.length; i += 3) {
    const x = st.pts[i];
    const y = st.pts[i + 1];
    if (x >= r.x - m && x <= r.x + r.w + m && y >= r.y - m && y <= r.y + r.h + m) inside++;
  }
  return inside / n >= 0.75;
}

/** A camera that shows everything on the board (at least the middle), for the little preview. */
function fitAll(b: Board, w: number, h: number): Cam {
  let x0 = 0,
    y0 = 0,
    x1 = BOARD_W,
    y1 = BOARD_H;
  for (const st of b.strokes) {
    const r = bbox(st);
    x0 = Math.min(x0, r[0]);
    y0 = Math.min(y0, r[1]);
    x1 = Math.max(x1, r[2]);
    y1 = Math.max(y1, r[3]);
  }
  for (const it of b.items) {
    if (it.kind === "text" && it.offBoard) continue;
    const iw = it.kind === "image" ? it.w : (it.w ?? it.text.length * it.size * 0.45);
    const ih = it.kind === "image" ? it.h : it.size * 1.4 * Math.max(1, it.text.split("\n").length);
    x0 = Math.min(x0, it.x);
    y0 = Math.min(y0, it.y);
    x1 = Math.max(x1, it.x + iw);
    y1 = Math.max(y1, it.y + ih);
  }
  const k0 = baseScale(w, h);
  const z = Math.min(1, Math.min(w / (x1 - x0 + 40), h / (y1 - y0 + 40)) / k0);
  return clampCam({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, z }, w, h);
}

function BoardPhoto({ spaceId, blob }: { spaceId: string; blob: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    blobUrl(spaceId, blob).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [spaceId, blob]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" draggable={false} /> : <span className="wb-photo-wait" />;
}

function ToolChip({ on, onClick, seedKey, className = "", children }: { on: boolean; onClick: () => void; seedKey: string; className?: string; children: React.ReactNode }) {
  return (
    <button type="button" className={`chip ${on ? "is-on" : ""} ${className}`} onClick={onClick} aria-pressed={on}>
      <Wobble seedKey={seedKey} fill={on ? "var(--ink)" : "#fff"} stroke="var(--ink)" strokeWidth={1.8} estWidth={100} />
      <span className="chip-label">{children}</span>
    </button>
  );
}

function useBoardSmudges(spaceId: string) {
  const seed = useSeed(`board:${spaceId}`);
  return useMemo(() => {
    const r = rng(`${seed}:smudge`);
    const blobs = Array.from({ length: 6 }, () => {
      const x = r.range(8, 92).toFixed(1);
      const y = r.range(10, 90).toFixed(1);
      const w = r.range(8, 16).toFixed(1);
      const h = r.range(3, 7).toFixed(1);
      return `radial-gradient(${w}% ${h}% at ${x}% ${y}%, rgba(90,100,130,0.026), rgba(90,100,130,0) 70%)`;
    });
    return blobs.join(",");
  }, [seed]);
}
