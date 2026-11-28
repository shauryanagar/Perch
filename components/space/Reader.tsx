"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { User } from "@/lib/auth/types";
import { tapeImage } from "@/lib/board/actions";
import { MARKERS, drawStroke, widthFactor } from "@/lib/board/ink";
import { getBlob } from "@/lib/store/blobs";
import { PAGE_W, addMark, drawMarks, removeMark, touches, useMarks, type Mark } from "@/lib/store/marks";
import { newId, takeDown, updateBoard } from "@/lib/store/spaces";
import { BOARD_H, BOARD_W, type HungFile } from "@/lib/store/types";
import { Wobble } from "@/components/Wobble";
import { DeckPage } from "./Deck";

/**
 * Reading something that's hung up, without leaving the branch. PDFs render
 * page by page (pdf.js, loaded only when you open one), images as they are,
 * text as text.
 *
 * "Snip to whiteboard": drag a box around a question and it's taped to the
 * board, a little crooked, for everyone. For text files, select some words
 * and put those up instead.
 *
 * "Mark it up": pen and highlighter straight on a PDF's pages, shared with
 * the branch (lib/store/marks.ts). Snips take the marks with them.
 *
 * While you're sitting, the branch (everyone's birds, and Talk) comes along,
 * laid over the bottom edge, so reading together still feels like together.
 *
 * PDFs zoom like Preview's continuous view (pinch, ⌘-scroll, ⌘+/−/0, or the
 * − % + pill), and their links work: a table of contents jumps to the page.
 */

type Rect = { x: number; y: number; w: number; h: number };

/** What a finger or pen does on a PDF page. */
export type MarkTool = { kind: "pen" | "hl" | "erase"; color: string };

const HIGHLIGHTER = "#f4cf3a";
/** In page units (the page is PAGE_W wide). */
const PEN_W = 2.6;
const HL_W = 17;
const ERASE_R = 10;

/** 1 = the page fits the reader's width (up to 820px). */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 4;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

const KIND_LABEL: Record<HungFile["kind"], string> = { pdf: "PDF", image: "Photo", text: "Notes", deck: "Flashcards" };
const KIND_EXT: Record<HungFile["kind"], string> = { pdf: "pdf", image: "png", text: "txt", deck: "json" };

export function Reader({
  spaceId,
  file,
  me,
  people,
  onClose,
  dock,
  isFinished = false,
}: {
  spaceId: string;
  file: HungFile;
  me: string;
  people: Record<string, User>;
  onClose: () => void;
  /** The branch and Talk, docked along the bottom (while sitting). */
  dock?: React.ReactNode;
  isFinished?: boolean;
}) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [missing, setMissing] = useState(false);
  const [snipping, setSnipping] = useState(false);
  const [tool, setTool] = useState<MarkTool | null>(null);
  const [penColor, setPenColor] = useState<string>(MARKERS[1].hex);
  const marks = useMarks(spaceId, file.id);
  const marksRef = useRef(marks);
  marksRef.current = marks;
  /** My own marks, newest last, for undo. */
  const mine = useRef<string[]>([]);
  const [aside, setAside] = useState<string | null>(null);
  const [deckMode, setDeckMode] = useState<"cram" | "list">("cram");
  const [big, setBig] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const prevBig = useRef(big);
  const [zoom, setZoom] = useState(1);
  const body = useRef<HTMLDivElement>(null);
  /** Where a zoom should stay put: a point in the reader body, and the zoom it started from. */
  const anchor = useRef<{ x: number; y: number; from: number } | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const isPdf = file.kind === "pdf";

  const zoomTo = useCallback((z: number, at?: { x: number; y: number }) => {
    const el = body.current;
    const from = zoomRef.current;
    const to = clampZoom(z);
    if (!el || Math.abs(to - from) < 0.001) return;
    anchor.current = { ...(at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 }), from: anchor.current?.from ?? from };
    zoomRef.current = to;
    setZoom(to);
  }, []);

  // Keep the spot you zoomed on under your fingers (pages and gaps don't all scale, so it's close, not exact).
  useLayoutEffect(() => {
    const el = body.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    const k = zoom / a.from;
    el.scrollLeft = (el.scrollLeft + a.x) * k - a.x;
    el.scrollTop = (el.scrollTop + a.y) * k - a.y;
  }, [zoom]);

  // Pinch on a trackpad (arrives as ctrl+wheel), ⌘/ctrl-scroll, and two fingers on a touch screen.
  useEffect(() => {
    const el = body.current;
    if (!el || !isPdf) return;
    const local = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      // A trackpad pinch sends small steps; a mouse wheel sends ~100 a notch, which shouldn't triple the size.
      const step = Math.max(-40, Math.min(40, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      zoomTo(zoomRef.current * Math.exp(-step * 0.008), local(e.clientX, e.clientY));
    };
    let pinch: { d: number; z: number } | null = null;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch = { d: spread(e.touches), z: zoomRef.current };
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const mid = local((e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
      zoomTo(pinch.z * (spread(e.touches) / pinch.d), mid);
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [isPdf, zoomTo, blob]);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    getBlob(spaceId, file.blob).then((b) => (b ? setBlob(b) : setMissing(true)));
  }, [file.blob]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (snipping) setSnipping(false);
        else if (tool) setTool(null);
        else onClose();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey && tool) {
        e.preventDefault();
        undo();
      } else if (isPdf && (e.metaKey || e.ctrlKey) && ["=", "+", "-", "0"].includes(e.key)) {
        // The page's zoom, not the browser's.
        e.preventDefault();
        zoomTo(e.key === "0" ? 1 : zoomRef.current * (e.key === "-" ? 1 / 1.25 : 1.25));
      }
    };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
    };
  }, [onClose, snipping, tool, isPdf, zoomTo]);

  // Rigid, taut spring pulse when expanding or collapsing the reader window.
  useEffect(() => {
    if (prevBig.current === big) return;
    prevBig.current = big;
    const el = modalRef.current;
    if (!el || dock || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const frames = big
      ? [
          { transform: "scale(0.984, 0.99)" },
          { transform: "scale(1.012, 1.006)", offset: 0.45 },
          { transform: "scale(0.997, 0.999)", offset: 0.78 },
          { transform: "scale(1, 1)" },
        ]
      : [
          { transform: "scale(1.008, 1.004)" },
          { transform: "scale(0.988, 0.992)", offset: 0.45 },
          { transform: "scale(1.003, 1.001)", offset: 0.78 },
          { transform: "scale(1, 1)" },
        ];
    const anim = el.animate(frames, { duration: 310, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    return () => anim.cancel();
  }, [big, dock]);

  const say = (t: string) => {
    setAside(t);
    setTimeout(() => setAside(null), 2000);
  };

  const onSnip = async (cut: Blob) => {
    setSnipping(false);
    try {
      await tapeImage(spaceId, cut, me, { maxW: 760 });
      say("taped to the whiteboard");
    } catch {
      say("that didn't take. try again?");
    }
  };

  const undo = () => {
    const live = new Set(marksRef.current.map((m) => m.id));
    while (mine.current.length) {
      const id = mine.current.pop()!;
      if (live.has(id)) return removeMark(spaceId, file.id, id);
    }
    say("nothing of yours to undo");
  };
  const onMark = (m: Omit<Mark, "id" | "by">) => mine.current.push(addMark(spaceId, file.id, { ...m, by: me }));
  const onErase = (id: string) => removeMark(spaceId, file.id, id);
  const pick = (t: MarkTool) => {
    setSnipping(false);
    setTool(t);
  };

  const putSelection = () => {
    const text = window.getSelection()?.toString().trim();
    if (!text) return say("select some words first");
    updateBoard(spaceId, (b) => ({
      ...b,
      items: [
        ...b.items,
        {
          id: newId("txt"),
          by: me,
          kind: "text",
          text: text.slice(0, 400),
          w: 760,
          color: "#2b2523",
          x: Math.round(BOARD_W * 0.18),
          y: Math.round(BOARD_H * 0.4),
          size: 30,
        },
      ],
    }));
    say("it's on the whiteboard");
  };

  const who = file.by === me ? "you" : (people[file.by]?.name ?? "someone");
  const download = () => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const ext = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : KIND_EXT[file.kind];
    a.download = `${file.name}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className={`reader-scrim ${dock ? "is-docked" : ""}`} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={modalRef}
        className={`reader ${dock ? "is-docked" : big ? "is-big" : ""}`}
        style={!dock && big ? { width: "min(1760px, 100%)", height: "100%" } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={file.name}
      >
        <header className="reader-head">
          <div className="reader-name">
            <h2>{file.name}</h2>
            <span className="hand">
              {KIND_LABEL[file.kind]}, from {who}
            </span>
          </div>
          <div className="reader-actions">
            {isPdf && (
              <div className="wb-zoom reader-zoom">
                <Wobble seedKey="rd:zoom" fill="#fff" stroke="var(--ink)" strokeWidth={1.8} estWidth={170} />
                <button type="button" onClick={() => zoomTo(zoom / 1.25)} aria-label="Zoom out" disabled={zoom <= ZOOM_MIN}>
                  −
                </button>
                <span className="wb-zoom-n" aria-live="polite">
                  {Math.round(zoom * 100)}%
                </span>
                <button type="button" onClick={() => zoomTo(zoom * 1.25)} aria-label="Zoom in" disabled={zoom >= ZOOM_MAX}>
                  +
                </button>
                {Math.abs(zoom - 1) > 0.01 && (
                  <button type="button" className="wb-zoom-home" onClick={() => zoomTo(1)}>
                    fit
                  </button>
                )}
              </div>
            )}
            {blob && file.kind !== "deck" && (
              <Chip seedKey="rd:dl" on={false} onClick={download}>
                Download
              </Chip>
            )}
            {!isFinished && file.kind === "pdf" && (
              <Chip seedKey="rd:mark" on={!!tool} onClick={() => (tool ? setTool(null) : pick({ kind: "pen", color: penColor }))}>
                {tool ? "Done marking" : "Mark it up"}
              </Chip>
            )}
            {file.kind === "deck" ? (
              <Chip seedKey="rd:deck" on={false} onClick={() => setDeckMode((m) => (m === "cram" ? "list" : "cram"))}>
                {deckMode === "cram" ? "See all cards" : "Back to cramming"}
              </Chip>
            ) : !isFinished && file.kind === "text" ? (
              <Chip seedKey="rd:sel" on={false} onClick={putSelection}>
                Put selection on the board
              </Chip>
            ) : !isFinished ? (
              <Chip
                seedKey="rd:snip"
                on={snipping}
                onClick={() => {
                  setTool(null);
                  setSnipping((v) => !v);
                }}
              >
                {snipping ? "Stop snipping" : "Snip to whiteboard"}
              </Chip>
            ) : null}
            {!isFinished && file.by === me && (
              <button
                type="button"
                className="onb-link reader-down"
                onClick={() => {
                  takeDown(spaceId, file.id);
                  onClose();
                }}
              >
                Take it down
              </button>
            )}
            {!dock && (
              <Chip seedKey="rd:big" on={big} className="reader-big-toggle" onClick={() => setBig((v) => !v)}>
                {big ? "Smaller" : "Open big"}
              </Chip>
            )}
            <Chip seedKey="rd:close" on onClick={onClose} refEl={closeRef}>
              Close
            </Chip>
          </div>
        </header>

        {snipping && <p className="hand reader-tip">drag a box around the bit you want on the board</p>}
        {tool && (
          <div className="reader-marktools" role="toolbar" aria-label="Marking tools">
            <div className="reader-pens" role="radiogroup" aria-label="Pen colour">
              {MARKERS.map((m) => (
                <button
                  key={m.hex}
                  type="button"
                  role="radio"
                  aria-checked={tool.kind === "pen" && tool.color === m.hex}
                  aria-label={`${m.name} pen`}
                  className={`wb-swatch ${tool.kind === "pen" && tool.color === m.hex ? "is-on" : ""}`}
                  onClick={() => {
                    setPenColor(m.hex);
                    pick({ kind: "pen", color: m.hex });
                  }}
                >
                  <Wobble seedKey={`rd:pen:${m.name}`} fill={m.hex} estWidth={30} />
                </button>
              ))}
            </div>
            <Chip seedKey="rd:hl" on={tool.kind === "hl"} onClick={() => pick({ kind: "hl", color: HIGHLIGHTER })}>
              <span className="reader-hl-word">Highlighter</span>
            </Chip>
            <Chip seedKey="rd:rub" on={tool.kind === "erase"} onClick={() => pick({ kind: "erase", color: "" })}>
              Rub out
            </Chip>
            <button type="button" className="onb-link reader-undo" onClick={undo}>
              Undo
            </button>
          </div>
        )}

        <div ref={body} className={`reader-body ${snipping ? "is-snipping" : ""} ${tool ? "is-marking" : ""} ${isPdf ? "is-pdf" : ""}`}>
          {missing && <p className="reader-missing">This one only lives in the browser it was hung up from. (Test mode.)</p>}
          {blob && file.kind === "pdf" && (
            <PdfPages blob={blob} zoom={zoom} pageMax={big ? 1160 : 820} snipping={snipping} onSnip={onSnip} marks={marks} tool={tool} onMark={onMark} onErase={onErase} />
          )}
          {blob && file.kind === "image" && <ImagePage blob={blob} snipping={snipping} onSnip={onSnip} />}
          {blob && file.kind === "text" && <TextPage blob={blob} />}
          {blob && file.kind === "deck" && <DeckPage spaceId={spaceId} fileId={file.id} blob={blob} mode={deckMode} />}
          {!blob && !missing && <p className="hand reader-loading">unfolding it…</p>}
        </div>

        {aside && (
          <span className="hand reader-aside" aria-live="polite">
            {aside}
          </span>
        )}
        {dock && <div className="reader-dock">{dock}</div>}
      </div>
    </div>
  );
}

// ───────────── PDF ─────────────

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;

type InkProps = {
  marks: Mark[];
  tool: MarkTool | null;
  onMark: (m: Omit<Mark, "id" | "by">) => void;
  onErase: (id: string) => void;
};

type PageProps = { zoom: number; pageMax: number; snipping: boolean; onSnip: (b: Blob) => void } & InkProps;

/** A link on a page, in fractions of the page, so it's in the right place at any zoom. */
type PageLink = { x: number; y: number; w: number; h: number; dest?: unknown; url?: string };

function PdfPages({ blob, zoom, pageMax, snipping, onSnip, ...ink }: { blob: Blob } & PageProps) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [err, setErr] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  /** Where you were before following a link, to get back to. */
  const [back, setBack] = useState<{ left: number; top: number; zoom: number; page: number } | null>(null);
  // Pages are redrawn sharp once the zoom stops moving; mid-pinch the old drawing just stretches.
  const [sharp, setSharp] = useState(`${zoom}:${pageMax}`);
  useEffect(() => {
    const t = setTimeout(() => setSharp(`${zoom}:${pageMax}`), 160);
    return () => clearTimeout(t);
  }, [zoom, pageMax]);

  useEffect(() => {
    let alive = true;
    let loaded: PdfDoc | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const d = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        loaded = d;
        if (alive) setDoc(d);
      } catch {
        if (alive) setErr(true);
      }
    })();
    return () => {
      alive = false;
      loaded?.destroy();
    };
  }, [blob]);

  const scroller = () => top.current?.closest<HTMLElement>(".reader-body") ?? null;

  /** Which page is at the top of the reader right now. */
  const pageNow = (sc: HTMLElement) => {
    const y = sc.getBoundingClientRect().top + 40;
    for (const el of sc.querySelectorAll<HTMLElement>("[data-page]")) if (el.getBoundingClientRect().bottom > y) return Number(el.dataset.page);
    return 1;
  };

  const jump = useCallback(
    async (dest: unknown) => {
      const sc = scroller();
      if (!doc || !sc) return;
      try {
        const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
        if (!Array.isArray(d)) return;
        const ref = d[0];
        const index = typeof ref === "number" ? ref : await doc.getPageIndex(ref);
        const kind = (d[1] as { name?: string } | undefined)?.name;
        const at = kind === "XYZ" ? d[3] : kind === "FitH" || kind === "FitBH" ? d[2] : kind === "FitR" ? d[5] : null;
        const page = await doc.getPage(index + 1);
        const vp = page.getViewport({ scale: 1 });
        const frac = typeof at === "number" ? Math.min(1, Math.max(0, vp.convertToViewportPoint(0, at)[1] / vp.height)) : 0;
        const el = sc.querySelector<HTMLElement>(`[data-page="${index + 1}"]`);
        if (!el) return;
        setBack({ left: sc.scrollLeft, top: sc.scrollTop, zoom, page: pageNow(sc) });
        const r = el.getBoundingClientRect();
        sc.scrollTop += r.top - sc.getBoundingClientRect().top + frac * r.height - 24;
      } catch {
        /* a broken link in the PDF: nothing happens, same as Preview */
      }
    },
    [doc, zoom],
  );

  if (err) return <p className="reader-missing">Couldn&apos;t open this PDF. It might be locked.</p>;
  if (!doc) return <p className="hand reader-loading">unfolding it…</p>;
  return (
    <>
      <div ref={top} className="reader-back-slot">
        {back && (
          <button
            type="button"
            className="hand reader-back"
            onClick={() => {
              const sc = scroller();
              if (sc && back.zoom === zoom) {
                sc.scrollTop = back.top;
                sc.scrollLeft = back.left;
              } else if (sc) sc.querySelector(`[data-page="${back.page}"]`)?.scrollIntoView();
              setBack(null);
            }}
          >
            back to page {back.page}
          </button>
        )}
      </div>
      {Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage
          key={i}
          doc={doc}
          n={i + 1}
          zoom={zoom}
          pageMax={pageMax}
          sharp={sharp}
          snipping={snipping}
          onSnip={onSnip}
          onJump={jump}
          {...ink}
          marks={ink.marks.filter((m) => m.p === i + 1)}
        />
      ))}
    </>
  );
}

/** Most pixels one page's canvas gets. Past this a zoomed page is a little soft, not a crashed tab. */
const MAX_PAGE_PX = 12_000_000;

function PdfPage({
  doc,
  n,
  zoom,
  pageMax,
  sharp,
  snipping,
  onSnip,
  onJump,
  marks,
  tool,
  onMark,
  onErase,
}: { doc: PdfDoc; n: number; sharp: string; onJump: (dest: unknown) => void } & PageProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [aspect, setAspect] = useState(1.294); // US letter until we know
  const drawn = useRef(0);
  const [links, setLinks] = useState<PageLink[] | null>(null);
  /** Near enough the screen to be worth any pixels (the ink layer goes by this too). */
  const [near, setNear] = useState(false);

  // Only pages near the screen are drawn, and pages far away let go of theirs:
  // a 260-page PDF zoomed in would otherwise hold gigabytes of canvas.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let cancelled = false;
    let timer = 0;
    let task: { cancel: () => void } | null = null;
    const render = async () => {
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      if (cancelled) return;
      setAspect(vp1.height / vp1.width);
      if (!links) loadLinks(page, vp1).then((l) => !cancelled && setLinks(l));
      const cssW = el.clientWidth;
      if (!cssW || cssW === drawn.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let scale = (cssW * dpr) / vp1.width;
      const px = vp1.width * vp1.height * scale * scale;
      if (px > MAX_PAGE_PX) scale *= Math.sqrt(MAX_PAGE_PX / px);
      const vp = page.getViewport({ scale });
      // Drawn off to the side, then swapped in, so a page never goes blank while it sharpens.
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      task?.cancel();
      const t = page.render({ canvasContext: off.getContext("2d")!, viewport: vp });
      task = t;
      await t.promise;
      if (cancelled) return;
      const c = canvas.current!;
      c.width = off.width;
      c.height = off.height;
      c.getContext("2d")!.drawImage(off, 0, 0);
      off.width = 0;
      drawn.current = cssW;
    };
    const io = new IntersectionObserver(
      (items) => {
        const on = items.some((i) => i.isIntersecting);
        setNear(on);
        if (on) {
          clearTimeout(timer);
          // A beat's wait, so flinging past a page doesn't draw it.
          timer = window.setTimeout(() => render().catch(() => {}), 60);
        } else if (drawn.current) {
          clearTimeout(timer);
          task?.cancel();
          const c = canvas.current;
          if (c) c.width = c.height = 0;
          drawn.current = 0;
        }
      },
      { rootMargin: "1200px" },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
      io.disconnect();
    };
    // `links` is read once to skip refetching; it shouldn't restart drawing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, n, sharp]);

  const cut = useCallback(
    async (r: Rect) => {
      // Re-render this page sharp (3× the box) and cut the snip out of that.
      const page = await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      const el = wrap.current!;
      const scale = Math.min(3 * el.clientWidth, 3200) / vp1.width;
      const vp = page.getViewport({ scale });
      const big = document.createElement("canvas");
      big.width = Math.floor(vp.width);
      big.height = Math.floor(vp.height);
      await page.render({ canvasContext: big.getContext("2d")!, viewport: vp }).promise;
      // The snip takes what's been drawn on the page with it.
      drawMarks(big.getContext("2d")!, marks, big.width / PAGE_W, penStroke);
      const k = big.width / el.clientWidth;
      onSnip(await crop(big, { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }));
    },
    [doc, n, onSnip, marks],
  );

  return (
    <div ref={wrap} data-page={n} className="reader-page" style={{ aspectRatio: `1 / ${aspect}`, width: `calc(min(${pageMax}px, 100%) * ${zoom})` }}>
      <canvas ref={canvas} aria-label={`Page ${n}`} />
      <InkLayer n={n} near={near} marks={marks} tool={snipping ? null : tool} onMark={onMark} onErase={onErase} />
      {/* Links sit on top unless you're drawing or snipping. */}
      {!snipping && !tool && !!links?.length && (
        <div className="reader-links">
          {links.map((l, i) => {
            const style = { left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` };
            return l.url ? (
              <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" style={style} aria-label={l.url} />
            ) : (
              <button key={i} type="button" style={style} aria-label="Go to that part" onClick={() => onJump(l.dest)} />
            );
          })}
        </div>
      )}
      {snipping && <SnipLayer onCut={cut} />}
    </div>
  );
}

function safeExternalUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

async function loadLinks(page: import("pdfjs-dist").PDFPageProxy, vp: import("pdfjs-dist").PageViewport): Promise<PageLink[]> {
  try {
    const out: PageLink[] = [];
    for (const a of await page.getAnnotations({ intent: "display" })) {
      if (a.subtype !== "Link") continue;
      const url = safeExternalUrl(a.url);
      if (!url && !a.dest) continue;
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
      const x = Math.min(x1, x2) / vp.width;
      const y = Math.min(y1, y2) / vp.height;
      out.push({ x, y, w: Math.abs(x2 - x1) / vp.width, h: Math.abs(y2 - y1) / vp.height, url, dest: url ? undefined : a.dest });
    }
    return out;
  } catch {
    return [];
  }
}

const penStroke = (ctx: CanvasRenderingContext2D, m: Mark, s: number) => drawStroke(ctx, { color: m.c, w: m.w, pts: m.pts }, s, 0.95);

/**
 * The marks on one page, and drawing new ones. Coordinates are page units, so
 * it's the same mark at any size. Ink you're drawing shows straight away;
 * everyone else's arrives as it's saved.
 */
function InkLayer({ n, near, marks, tool, onMark, onErase }: { n: number; near: boolean } & InkProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ pts: number[]; last: { x: number; y: number; t: number }; wf: number; id: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = cv.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const paint = useCallback(() => {
    const c = cv.current;
    if (!c || !size.w) return;
    // Nothing to show and nothing being drawn: hold no pixels at all (a long PDF has hundreds of these).
    if ((!marks.length && !tool) || !near) {
      if (c.width) c.width = c.height = 0;
      return;
    }
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = size.w * size.h * dpr * dpr;
    if (px > MAX_PAGE_PX) dpr *= Math.sqrt(MAX_PAGE_PX / px);
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, W, H);
    const s = W / PAGE_W;
    const l = live.current;
    const drawing: Mark[] =
      l && tool && tool.kind !== "erase"
        ? [{ id: "live", by: "", p: n, c: tool.color, w: tool.kind === "hl" ? HL_W : PEN_W, hl: tool.kind === "hl", pts: l.pts }]
        : [];
    drawMarks(ctx, [...marks, ...drawing], s, penStroke);
  }, [marks, size, tool, n, near]);

  useEffect(paint, [paint]);

  const at = (e: React.PointerEvent | PointerEvent) => {
    const r = cv.current!.getBoundingClientRect();
    const k = PAGE_W / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  };

  const rub = (x: number, y: number) => {
    for (const m of marks) if (touches(m, x, y, ERASE_R)) onErase(m.id);
  };

  const add = (e: PointerEvent) => {
    const l = live.current!;
    const p = at(e);
    const t = performance.now();
    const dist = Math.hypot(p.x - l.last.x, p.y - l.last.y);
    if (dist < 0.8) return;
    const speed = dist / Math.max(1, t - l.last.t);
    l.wf = tool?.kind === "hl" ? 100 : widthFactor(e.pointerType, e.pressure, speed * 2.5, l.wf);
    l.pts.push(p.x, p.y, l.wf);
    l.last = { ...p, t };
  };

  return (
    <canvas
      ref={cv}
      className={`reader-ink ${tool ? `is-${tool.kind}` : ""}`}
      aria-hidden
      onPointerDown={(e) => {
        if (!tool || (e.pointerType === "mouse" && e.button !== 0)) return;
        // One finger draws; a second one (a pinch, a scroll) isn't ink.
        if (live.current) {
          live.current = null;
          paint();
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        if (tool.kind === "erase") {
          live.current = { pts: [], last: { ...p, t: 0 }, wf: 100, id: e.pointerId };
          return rub(p.x, p.y);
        }
        live.current = { pts: [p.x, p.y, 100], last: { ...p, t: performance.now() }, wf: 100, id: e.pointerId };
        paint();
      }}
      onPointerMove={(e) => {
        const l = live.current;
        if (!l || l.id !== e.pointerId || !tool) return;
        const got = e.nativeEvent.getCoalescedEvents?.();
        const evs = got?.length ? got : [e.nativeEvent];
        if (tool.kind === "erase") {
          for (const ev of evs) {
            const p = at(ev);
            rub(p.x, p.y);
          }
          return;
        }
        for (const ev of evs) add(ev);
        paint();
      }}
      onPointerUp={(e) => {
        const l = live.current;
        if (!l || l.id !== e.pointerId) return;
        live.current = null;
        if (tool && tool.kind !== "erase" && l.pts.length >= 3) {
          onMark({ p: n, c: tool.color, w: tool.kind === "hl" ? HL_W : PEN_W, hl: tool.kind === "hl" || undefined, pts: l.pts });
        }
        paint();
      }}
      onPointerCancel={() => {
        live.current = null;
        paint();
      }}
    />
  );
}

// ───────────── image + text ─────────────

function ImagePage({ blob, snipping, onSnip }: { blob: Blob; snipping: boolean; onSnip: (b: Blob) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  const cut = async (r: Rect) => {
    const el = img.current!;
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    const k = bmp.width / el.clientWidth;
    onSnip(await crop(c, { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }));
  };
  return (
    <div className="reader-page reader-image">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img ref={img} src={url} alt="" draggable={false} />}
      {snipping && <SnipLayer onCut={cut} />}
    </div>
  );
}

function TextPage({ blob }: { blob: Blob }) {
  const [text, setText] = useState("");
  useEffect(() => {
    blob.text().then(setText);
  }, [blob]);
  return <pre className="reader-page reader-text">{text}</pre>;
}

// ───────────── snipping ─────────────

/** Drag a box. The box is the thing; the label and handles are straight and exact. */
function SnipLayer({ onCut }: { onCut: (r: Rect) => void }) {
  const [box, setBox] = useState<Rect | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const at = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
  };
  return (
    <div
      className="snip-layer"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = at(e);
        setBox({ ...start.current, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const p = at(e);
        const s = start.current;
        setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
      }}
      onPointerUp={() => {
        const b = box;
        start.current = null;
        setBox(null);
        if (b && b.w > 14 && b.h > 10) onCut(b);
      }}
    >
      {box && <span className="snip-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    </div>
  );
}

function crop(src: HTMLCanvasElement, r: Rect): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(r.w));
  c.height = Math.max(1, Math.round(r.h));
  const ctx = c.getContext("2d")!;
  // White behind it: PDFs are transparent, and on the board it should read as paper.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b!), "image/png"));
}

function Chip({
  seedKey,
  on,
  onClick,
  refEl,
  className = "",
  children,
}: {
  seedKey: string;
  on: boolean;
  onClick: () => void;
  refEl?: React.Ref<HTMLButtonElement>;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button ref={refEl} type="button" className={`chip ${on ? "is-on" : ""} ${className}`} onClick={onClick} aria-pressed={on}>
      <Wobble seedKey={seedKey} fill={on ? "var(--ink)" : "#fff"} stroke="var(--ink)" strokeWidth={1.8} estWidth={110} />
      <span className="chip-label">{children}</span>
    </button>
  );
}
