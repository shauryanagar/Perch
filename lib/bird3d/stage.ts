import * as THREE from "three";
import { BirdModel, type BirdEvents, type BirdState } from "./model";
import { BOX_BELOW, BOX_H, BOX_W, type BirdParams, type EmoteId, type HatId, type LowerId } from "./params";

/**
 * One WebGL context for every bird on the page.
 *
 * Each bird owns a plain 2D <canvas> in the DOM (so it scrolls, layers and
 * takes pointer events like any element). Every frame the stage renders each
 * visible bird into the corner of a shared offscreen WebGL canvas and copies
 * the pixels across. Browsers cap WebGL contexts at ~16, and a slow
 * Chromebook or iPhone would hate even three, so this matters.
 */

type Entry = {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  model: BirdModel;
  scene: THREE.Scene;
  visible: boolean;
  /** Display size in device px. */
  w: number;
  h: number;
  /** Render size in px (supersampled). */
  rw: number;
  rh: number;
  dirty: boolean;
};

const MAX_RENDER_SCALE_DESKTOP = 3.5;
const MAX_RENDER_SCALE_MOBILE = 2.5;

export type BirdHandle = {
  setState(s: BirdState): void;
  setAccent(hex?: string): void;
  setHat(hat?: HatId): void;
  setLower(lower?: LowerId): void;
  playEmote(emote: EmoteId): void;
  flap(seconds?: number): void;
  land(): void;
  touchdown(): void;
  look(dir: "viewer" | "right" | "left", opts?: { blink?: boolean; roll?: number }): void;
  pat(dx?: number, dy?: number, forceChirp?: boolean): void;
  stroke(dx: number, dy: number): void;
  dispose(): void;
};

function isMobileDevice() {
  if (typeof window === "undefined") return false;
  return (
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    window.matchMedia("(pointer: coarse)").matches
  );
}

function isWeakDevice() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
}

class Stage {
  private renderer: THREE.WebGLRenderer;
  private camera: THREE.OrthographicCamera;
  private entries = new Set<Entry>();
  private io: IntersectionObserver;
  private ro: ResizeObserver;
  private raf = 0;
  private last = 0;
  private accum = 0;
  readonly mobile = isMobileDevice();
  readonly weak = isWeakDevice();
  readonly reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  readonly shells: number;
  private dpr: number;
  private glW = 0;
  private glH = 0;

  constructor() {
    // Mobile GPUs (especially iPhone tile renderers) pay heavily for high shell overdraw + MSAA.
    this.shells = this.mobile ? 7 : this.weak ? 8 : 14;
    this.dpr = window.devicePixelRatio || 1;
    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !this.mobile && !this.weak,
      premultipliedAlpha: true,
      powerPreference: this.mobile ? "default" : "low-power",
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shader colours are already display-space
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.renderer.setScissorTest(true);

    // Slightly above eye level, orthographic so feet line up exactly with the branch.
    this.camera = new THREE.OrthographicCamera(-BOX_W / 2, BOX_W / 2, 1, 0, 0.1, 50);
    const pitch = 0.12;
    const target = new THREE.Vector3(0, 0.6, 0);
    this.camera.position.set(0, 0.6 + Math.sin(pitch) * 10, Math.cos(pitch) * 10);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
    const feet = new THREE.Vector3(0, 0, 0).applyMatrix4(this.camera.matrixWorldInverse);
    this.camera.bottom = feet.y - BOX_BELOW;
    this.camera.top = this.camera.bottom + BOX_H;
    this.camera.updateProjectionMatrix();

    this.io = new IntersectionObserver(
      (items) => {
        let woke = false;
        for (const it of items) {
          for (const e of this.entries) {
            if (e.canvas !== it.target) continue;
            if (!e.visible && it.isIntersecting) {
              woke = true;
              e.dirty = true;
            }
            e.visible = it.isIntersecting;
          }
        }
        if (woke && !this.raf) this.kick();
      },
      { rootMargin: "100px" },
    );
    this.ro = new ResizeObserver((items) => {
      let resized = false;
      for (const it of items) {
        for (const e of this.entries) {
          if (e.canvas !== it.target) continue;
          this.measure(e);
          if (e.dirty) resized = true;
        }
      }
      if (resized && !this.raf) this.kick();
    });

    document.addEventListener("visibilitychange", () => this.kick());
  }

  private measure(e: Entry) {
    // Display at the real device ratio (includes browser zoom), so zooming in stays sharp.
    const cw = e.canvas.clientWidth;
    const ch = e.canvas.clientHeight;
    if (!cw || !ch) return;
    const displayDpr = this.mobile ? Math.min(this.dpr, 2.5) : this.dpr;
    const w = Math.max(1, Math.round(cw * displayDpr));
    const h = Math.max(1, Math.round(ch * displayDpr));
    // Supersample moderately on mobile (1.35x, capped at 2.5x) and skip 4x on tiny mini-birds.
    const superSample = cw <= 90 ? 1.25 : this.mobile ? 1.35 : 1.85;
    const maxScale = cw <= 90 ? 2.2 : this.mobile ? MAX_RENDER_SCALE_MOBILE : MAX_RENDER_SCALE_DESKTOP;
    const scale = Math.min(this.dpr * superSample, maxScale);
    const rw = Math.max(1, Math.round(cw * scale));
    const rh = Math.max(1, Math.round(ch * scale));
    if (w !== e.w || h !== e.h || rw !== e.rw || rh !== e.rh) {
      e.w = w;
      e.h = h;
      e.rw = rw;
      e.rh = rh;
      e.canvas.width = w;
      e.canvas.height = h;
      e.ctx.imageSmoothingEnabled = true;
      e.ctx.imageSmoothingQuality = this.mobile || this.weak ? "medium" : "high";
      e.dirty = true;
    }
    if (rw > this.glW || rh > this.glH) {
      this.glW = Math.max(this.glW, rw);
      this.glH = Math.max(this.glH, rh);
      this.renderer.setSize(this.glW, this.glH, false);
    }
  }

  /** Browser zoom or moving to another screen changes the ratio. */
  private checkDpr() {
    const d = window.devicePixelRatio || 1;
    if (d === this.dpr) return;
    this.dpr = d;
    for (const e of this.entries) this.measure(e);
  }

  add(canvas: HTMLCanvasElement, params: BirdParams, state: BirdState, events: BirdEvents): BirdHandle {
    const model = new BirdModel(params, this.shells, events);
    model.setState(state);
    const scene = new THREE.Scene();
    scene.add(model.root);
    const e: Entry = { canvas, ctx: canvas.getContext("2d")!, model, scene, visible: true, w: 0, h: 0, rw: 0, rh: 0, dirty: true };
    this.entries.add(e);
    this.measure(e);
    this.io.observe(canvas);
    this.ro.observe(canvas);

    // Settle into the starting pose instantly and pre-compile shaders before any flight starts.
    for (let i = 0; i < 120; i++) model.update(1 / 60);
    this.renderer.compile(scene, this.camera);
    this.renderOne(e);
    this.kick();

    return {
      setState: (s) => {
        model.setState(s);
        this.kick();
      },
      setAccent: (hex) => {
        model.setAccent(hex);
        e.dirty = true;
        this.kick();
      },
      setHat: (hat) => {
        model.setHat(hat);
        e.dirty = true;
        this.kick();
      },
      setLower: (lower) => {
        model.setLower(lower);
        e.dirty = true;
        this.kick();
      },
      playEmote: (emote) => {
        model.playEmote(emote);
        this.kick();
      },
      flap: (seconds) => {
        model.flap(seconds);
        this.kick();
      },
      land: () => {
        model.land();
        this.kick();
      },
      touchdown: () => {
        model.touchdown();
        this.kick();
      },
      look: (dir, opts) => {
        model.look(dir, opts);
        this.kick();
      },
      pat: (dx, dy, forceChirp) => {
        model.pat(dx, dy, forceChirp);
        this.kick();
      },
      stroke: (dx, dy) => {
        model.stroke(dx, dy);
        this.kick();
      },
      dispose: () => {
        this.entries.delete(e);
        this.io.unobserve(canvas);
        this.ro.unobserve(canvas);
        model.dispose();
        if (this.entries.size === 0) {
          cancelAnimationFrame(this.raf);
          this.raf = 0;
        }
      },
    };
  }

  private kick() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (document.hidden || this.entries.size === 0) return;
    if (this.reduce) {
      // Reduced motion: one still frame per change, no idle animation.
      for (const e of this.entries) {
        for (let i = 0; i < 90; i++) e.model.update(1 / 60);
        if (e.visible) this.renderOne(e);
      }
      return;
    }
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (document.hidden || this.entries.size === 0) return;

    let visibleCount = 0;
    let anyBusy = false;
    let anyDirty = false;
    for (const e of this.entries) {
      if (!e.visible) continue;
      visibleCount++;
      if (e.dirty) anyDirty = true;
      if (e.model.isBusy()) anyBusy = true;
    }

    // Don't burn CPU/GPU if every bird is off-screen (e.g. reader or modal covering the page).
    if (visibleCount === 0) return;

    this.raf = requestAnimationFrame(this.tick);

    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.accum += dt;

    // Cap ProMotion 120Hz displays to 60fps during active motion, and pace calm idle breathing
    // on mobile/weak or multi-bird pages to save battery and keep scrolling buttery.
    const activeInterval = 1 / 62;
    const idleInterval = this.mobile || this.weak ? 1 / 24 : visibleCount > 2 ? 1 / 30 : 1 / 62;
    const minInterval = anyBusy || anyDirty ? activeInterval : idleInterval;

    if (!anyDirty && this.accum < minInterval) return;
    const step = this.accum;
    this.accum = 0;

    this.checkDpr();
    for (const e of this.entries) {
      if (!e.visible) continue;
      // If we skipped frames while idle, advance simulation by the elapsed wall time so clocks stay true.
      e.model.update(step);
      this.renderOne(e);
    }
  };

  private renderOne(e: Entry) {
    if (!e.w || !e.h) return;
    const r = this.renderer;
    r.setViewport(0, 0, e.rw, e.rh);
    r.setScissor(0, 0, e.rw, e.rh);
    r.clear();
    r.render(e.scene, this.camera);
    e.ctx.clearRect(0, 0, e.w, e.h);
    // WebGL's origin is bottom-left; the viewport sits at the bottom of the shared canvas.
    // Downscale with smoothing: this is where the supersampling becomes anti-aliasing.
    e.ctx.drawImage(r.domElement, 0, this.glH - e.rh, e.rw, e.rh, 0, 0, e.w, e.h);
    e.dirty = false;
  }
}

let stage: Stage | null = null;
let failed = false;

/** Shared stage, or null if WebGL isn't available. */
export function getStage(): Stage | null {
  if (stage || failed) return stage;
  try {
    stage = new Stage();
  } catch {
    failed = true;
  }
  return stage;
}
