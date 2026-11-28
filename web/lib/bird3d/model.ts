import * as THREE from "three";
import { rng, type Rng } from "@/lib/random";
import type { BirdParams, EmoteId, HatId, LowerId } from "./params";
import { furMesh, type FurUniforms } from "./fur";

/**
 * A shima enaga (Hokkaido long-tailed tit), built from real proportions:
 *  - body: a slightly bottom-heavy egg, 1 unit wide, ~0.95 tall
 *  - head: its own sphere (r≈0.34) sunk into the top of the body, so it can
 *    turn and tilt while the fluff hides the seam
 *  - eyes: tiny black beads, wide-set, level with the middle of the head
 *  - beak: a stubby slate-grey nub, barely there
 *  - wings: dark, with pinkish-grey shoulders, tucked along the sides
 *  - tail: as long as the body, black with white outer edges
 *  - legs: thin and dark, just peeking out under the belly
 */

export type BirdState = "awake" | "sleeping";

class Spring {
  x: number;
  v = 0;
  target: number;
  constructor(x: number, public k: number, public c: number) {
    this.x = x;
    this.target = x;
  }
  step(dt: number) {
    // Small fixed substeps keep stiff springs stable on janky frames.
    const n = Math.ceil(dt / (1 / 120));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (this.target - this.x) - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const crit = (k: number, ratio = 1) => 2 * Math.sqrt(k) * ratio;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Default length of a flutter, seconds. */
const FLAP_S = 1.15;
/** Wingbeats per second: unhurried while cruising, quicker when braking to land.
 *  (Real tits are faster, but at 30fps on weak devices more just aliases.) */
const CRUISE_HZ = 6.5;
const BRAKE_HZ = 9.5;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const HEAD_R = 0.42;

function markShared<T extends THREE.BufferGeometry>(g: T): T {
  g.userData.shared = true;
  return g;
}

let sharedWingGeo: THREE.BufferGeometry | null = null;
function getWingGeo() {
  if (sharedWingGeo) return sharedWingGeo;
  const g = new THREE.SphereGeometry(1, 20, 14);
  g.scale(0.05, 0.14, 0.36);
  return (sharedWingGeo = markShared(g));
}

let sharedTailGeo: THREE.BufferGeometry | null = null;
function getTailGeo() {
  if (sharedTailGeo) return sharedTailGeo;
  const g = new THREE.SphereGeometry(1, 16, 24);
  g.rotateX(Math.PI / 2);
  const tp = g.getAttribute("position") as THREE.BufferAttribute;
  const tuv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < tp.count; i++) {
    const z = tp.getZ(i);
    const s = Math.sqrt(Math.max(1e-4, 1 - z * z));
    const across = tp.getX(i) / s;
    const up = tp.getY(i) / s;
    const t = (1 - z) / 2;
    const round = Math.pow(s, 0.3);
    tp.setXYZ(i, across * lerp(0.11, 0.07, t) * round, up * 0.03 * round, -t * 1.05);
    tuv.setX(i, across);
  }
  g.computeVertexNormals();
  return (sharedTailGeo = markShared(g));
}

let sharedHeadGeo: THREE.BufferGeometry | null = null;
function getHeadGeo() {
  if (sharedHeadGeo) return sharedHeadGeo;
  const g = new THREE.SphereGeometry(HEAD_R, 36, 26);
  const hn = g.getAttribute("normal") as THREE.BufferAttribute;
  for (let i = 0; i < hn.count; i++) {
    const ny = hn.getY(i);
    if (ny < 0.35) {
      const v = new THREE.Vector3(hn.getX(i), 0.35 + (ny - 0.35) * 0.12, hn.getZ(i)).normalize();
      hn.setXYZ(i, v.x, v.y, v.z);
    }
  }
  return (sharedHeadGeo = markShared(g));
}

let sharedConeU: THREE.BufferGeometry | null = null;
let sharedConeL: THREE.BufferGeometry | null = null;
let sharedBrowGeo: THREE.BufferGeometry | null = null;
let sharedLegGeo: THREE.BufferGeometry | null = null;
let sharedToeGeo: THREE.BufferGeometry | null = null;

const COLORS = {
  white: "#fbf9f5", // a hair warm, like real feathers in daylight
  shoulder: "#b9a29c",
  wing: "#2c2526",
  wingTop: "#9d817a",
  tail: "#1f1a1c",
  leg: "#2a2527",
  eye: "#120f10",
  ring: "#5a4a3a", // barely-there warm rim, not a gold ring
  beak: "#45434a",
};

export type BirdEvents = {
  onChirp?: () => void;
};

export class BirdModel {
  readonly root = new THREE.Group();
  private hop = new THREE.Group();
  private bodyPivot = new THREE.Group();
  private neck = new THREE.Group();
  private head = new THREE.Group();
  private tailPivot = new THREE.Group();
  private legs = new THREE.Group();
  private eyes: THREE.Object3D[] = [];
  private beakLower!: THREE.Object3D;
  private beakUpper!: THREE.Object3D;
  private hatMount = new THREE.Group();
  private lowerMount = new THREE.Group();
  private brows: THREE.Object3D[] = [];
  private currentHat: HatId = "none";
  private currentLower: LowerId = "none";
  private accentHex?: string;

  private bodyU!: FurUniforms;
  private headU!: FurUniforms;
  private wingU: FurUniforms[] = [];
  /** Shoulder joints, so a wing can swing out from where it meets the body. */
  private shoulders: { g: THREE.Group; side: number }[] = [];
  private tailU!: FurUniforms;

  // Motion
  private headYaw: Spring;
  private headPitch = new Spring(0, 260, crit(260, 0.7));
  private headRoll: Spring;
  private squash = new Spring(0, 140, crit(140, 0.28));
  private tail: Spring;
  private sleep: Spring;
  private eyeOpen = new Spring(1, 900, crit(900));
  private beak = new Spring(0, 1600, crit(1600, 0.9));
  private windX = new Spring(0, 60, crit(60, 0.35));
  private windY = new Spring(0, 60, crit(60, 0.35));
  private rustle = 0;
  /** Seconds into a wing flutter, or -1 when the wings are tucked. */
  private flapT = -1;
  private flapDur = FLAP_S;
  /** Wingbeat phase, accumulated so changing speed never makes the wings jump. */
  private flapPhase = 0;
  /** Seconds since landing on the branch, or -1. Drives the little after-landing routine. */
  private landT = -1;
  /** Rocking forward/back on the feet, catching its balance. Underdamped on purpose. */
  private teeter = new Spring(0, 60, crit(60, 0.16));
  /** Feathers puffed up (shake-out after landing). */
  private puff = new Spring(0, 110, crit(110, 0.3));

  private state: BirdState = "awake";
  private time = 0;
  private r: Rng;
  private nextLook: number;
  private nextBlink: number;
  private nextChirp: number;
  private nextFlick: number;
  private chirpAt = -1;
  private squintUntil = 0;
  private squeeUntil = 0;
  private determinedUntil = 0;
  private tailWagUntil = 0;
  private danceUntil = 0;
  private griddyUntil = 0;
  private sixSevenUntil = 0;
  private sleepyUntil = 0;
  private blinkUntil = 0;
  private lastHeadYaw = 0;
  private lastHeadPitch = 0;

  constructor(
    private p: BirdParams,
    shells: number,
    private events: BirdEvents = {},
  ) {
    this.r = rng(p.phase * 1000);
    this.headYaw = new Spring(this.lookAtViewer(), 280, crit(280, 0.72));
    this.headRoll = new Spring(p.headRoll, 220, crit(220, 0.7));
    this.tail = new Spring(p.tailPitch, 90, crit(90, 0.35));
    this.sleep = new Spring(0, 6, crit(6));

    // Never all at once: everyone's clock starts somewhere different.
    this.nextLook = this.r.range(0.5, 3);
    this.nextBlink = this.r.range(1, 5);
    this.nextChirp = this.r.range(6, 30) / p.chatty;
    this.nextFlick = this.r.range(3, 10);
    this.accentHex = p.accent;

    this.build(shells);
    if (p.hat && p.hat !== "none") this.setHat(p.hat);
    if (p.lower && p.lower !== "none") this.setLower(p.lower);
  }

  private lookAtViewer() {
    return -this.p.yaw * 0.85;
  }

  // ───────────────────────── build ─────────────────────────

  private build(shells: number) {
    const p = this.p;
    this.root.add(this.hop);
    this.hop.add(this.bodyPivot, this.legs);
    this.bodyPivot.position.y = 0.22; // squash pivots from the belly, not the middle

    // Body: egg, a touch wider low down.
    const bodyGeo = new THREE.SphereGeometry(0.5, 40, 28);
    const pos = bodyGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const low = Math.max(0, -y / 0.5);
      // Pear, not ball: widest about two-thirds down, narrowing toward the top.
      const high = Math.max(0, y / 0.5);
      const widen = (1 + 0.1 * low) * (1 - 0.06 * high);
      x *= p.width * widen;
      z *= 0.96 * widen;
      y *= 1.0 * p.height;
      pos.setXYZ(i, x, y, z);
    }
    bodyGeo.computeVertexNormals();
    const body = furMesh(bodyGeo, shells, {
      color: COLORS.white,
      length: 0.045 * p.fluff,
      density: 46,
      order: 1,
      flow: [0, -1, -0.55],
      tint: COLORS.shoulder,
      tintDir: [0, 0.55, -1],
      tintAmt: p.shoulderTint,
    });
    body.position.y = 0.46;
    this.bodyU = body.uniforms;
    this.bodyPivot.add(body);

    // Wings: dark slivers tucked along the sides, pinkish-grey on top.
    const wingGeo = getWingGeo();
    for (const side of [-1, 1]) {
      const wing = furMesh(wingGeo, 1, {
        color: COLORS.wing,
        tint: COLORS.wingTop,
        tintDir: [0, 1, 0.2],
        tintAmt: 0.85,
      });
      wing.rotation.set(-0.7, side * -0.45, side * 0.05); // shoulder high, tip down toward the tail, hugging the back
      // Hinge at the wing's front-top end (the shoulder). At rest the joint is
      // unrotated, so pivot + offset puts the wing exactly where it always sat
      // (centre at side·0.37w, 0.44, −0.22).
      const shoulder = new THREE.Group();
      shoulder.rotation.order = "ZYX"; // spread out sideways first, then beat up and down
      shoulder.position.set(side * 0.25 * p.width, 0.65, 0.04);
      wing.position.set(side * 0.12 * p.width, -0.21, -0.26);
      shoulder.add(wing);
      this.shoulders.push({ g: shoulder, side });
      this.wingU.push(wing.uniforms);
      this.bodyPivot.add(shoulder);
    }

    // Tail: long, thin, tapering. uv.x carries "how far across" for the white edges.
    this.tailPivot.position.set(0, 0.28, -0.4);
    this.tailPivot.rotation.order = "YXZ";
    // Dark tail with the person's identity colour down the middle (as in the mockups).
    const tail = furMesh(getTailGeo(), 1, {
      color: COLORS.tail,
      accent: p.accent,
      accentWidth: 0.38,
    });
    this.tailU = tail.uniforms;
    // Rolled around its length so the face (and the colour) turns toward the viewer.
    tail.rotation.z = 1.15 * Math.sign(p.yaw || 1);
    this.tailPivot.add(tail);
    // Head and tail hang off `hop`, not the squashing body, so squash never shears them.
    this.hop.add(this.tailPivot);

    // Neck pivot → head.
    this.neck.rotation.order = "YXZ";
    this.head.position.set(0, 0.2, 0.03);
    this.neck.add(this.head);
    this.hop.add(this.neck);

    // Real birds have no neck crease: bend the head's underside normals outward
    // so it shades like a continuation of the body instead of a dome on top.
    const head = furMesh(getHeadGeo(), shells, {
      color: COLORS.white,
      length: 0.038 * p.fluff,
      density: 54,
      order: 3,
      flow: [0, -0.35, -1],
    });
    this.headU = head.uniforms;
    this.head.add(head);

    const onHead = (az: number, el: number, out = 0) => {
      const r = HEAD_R + out;
      return new THREE.Vector3(r * Math.sin(az) * Math.cos(el), r * Math.sin(el), r * Math.cos(az) * Math.cos(el));
    };

    // Eyes: wide-set black beads with a thin warm ring.
    const eyeR = 0.037 * p.eyeSize;
    const eyeGeo = new THREE.SphereGeometry(eyeR, 16, 12);
    const ringGeo = new THREE.TorusGeometry(eyeR * 1.04, eyeR * 0.07, 6, 20);
    const holes = this.headU.uHoles.value as THREE.Vector4[];
    [-1, 1].forEach((side, i) => {
      const at = onHead(side * 0.39, 0.15, 0.006); // ~31% down the bird, ~29% of its width apart
      const eye = new THREE.Group();
      eye.position.copy(at);
      eye.lookAt(at.clone().multiplyScalar(2));
      eye.add(furMesh(eyeGeo, 1, { color: COLORS.eye, spec: 1.2 }));
      const ring = furMesh(ringGeo, 1, { color: COLORS.ring });
      eye.add(ring);
      this.eyes.push(eye);
      this.head.add(eye);
      holes[i].set(at.x, at.y, at.z, eyeR * 1.3);
    });

    // Beak: two stubby cones so it can open for a chirp.
    const beakAt = onHead(0, 0.06, -0.01); // just under the eye line
    holes[2].set(beakAt.x, beakAt.y, beakAt.z, 0.04);
    const upper = new THREE.Group();
    const lower = new THREE.Group();
    upper.position.copy(beakAt);
    lower.position.copy(beakAt).add(new THREE.Vector3(0, -0.012, -0.005));
    sharedConeU ??= markShared(new THREE.ConeGeometry(0.044, 0.085, 10));
    sharedConeL ??= markShared(new THREE.ConeGeometry(0.03, 0.055, 10));
    const coneU = furMesh(sharedConeU, 1, { color: COLORS.beak, spec: 0.25 });
    const coneL = furMesh(sharedConeL, 1, { color: COLORS.beak });
    coneU.rotation.x = Math.PI / 2;
    coneU.position.z = 0.03;
    coneL.rotation.x = Math.PI / 2;
    coneL.position.z = 0.02;
    upper.add(coneU);
    lower.add(coneL);
    this.head.add(upper, lower);
    this.beakUpper = upper;
    this.beakLower = lower;

    // Subtle brow tufts shown only during the "determined" emote.
    sharedBrowGeo ??= markShared(new THREE.BoxGeometry(0.085, 0.018, 0.02));
    [-1, 1].forEach((side) => {
      const at = onHead(side * 0.39, 0.25, 0.025);
      const brow = furMesh(sharedBrowGeo!, 1, { color: "#3b2f2c" });
      brow.position.copy(at);
      brow.lookAt(at.clone().multiplyScalar(2));
      brow.rotateZ(side * 0.26);
      brow.visible = false;
      this.brows.push(brow);
      this.head.add(brow);
    });

    // Accessory mounts: hat rides on the head crown; lower rides on the neck/upper chest.
    this.hatMount.position.set(0, HEAD_R - 0.01, 0.01);
    this.head.add(this.hatMount);
    this.lowerMount.position.set(0, 0.65, 0.02);
    this.bodyPivot.add(this.lowerMount);

    // Legs + feet gripping the branch (feet at y = 0).
    sharedLegGeo ??= markShared(new THREE.CylinderGeometry(0.022, 0.017, 0.26, 6));
    sharedToeGeo ??= markShared(new THREE.CylinderGeometry(0.01, 0.006, 0.11, 5));
    const legGeo = sharedLegGeo;
    const toeGeo = sharedToeGeo;
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.25, 0, 0.04); // feet about half a body apart
      const shin = furMesh(legGeo, 1, { color: COLORS.leg });
      // Legs come out of the belly closer together and splay out to the feet.
      shin.position.set(-side * 0.045, 0.12, 0);
      shin.rotation.z = -side * 0.36;
      leg.add(shin);
      for (const [yaw, len] of [
        [-0.35, 1],
        [0, 1.1],
        [0.35, 1],
        [Math.PI, 0.8],
      ] as const) {
        const toe = furMesh(toeGeo, 1, { color: COLORS.leg });
        const g = new THREE.Group();
        g.rotation.y = yaw;
        toe.scale.y = len;
        toe.position.set(0, -0.01, 0.05 * len);
        toe.rotation.x = Math.PI / 2 + 0.55; // curl down over the front of the branch
        g.add(toe);
        leg.add(g);
      }
      this.legs.add(leg);
    }

    this.root.rotation.y = p.yaw;
  }

  // ───────────────────────── control ─────────────────────────

  setState(s: BirdState) {
    this.state = s;
    this.sleep.target = s === "sleeping" || this.time < this.sleepyUntil ? 1 : 0;
  }

  /** Repaint the identity stripe in place (picking a tail colour shouldn't rebuild the bird). */
  setAccent(hex?: string) {
    this.accentHex = hex;
    const u = this.tailU;
    if (!hex) {
      u.uAccentW.value = 0;
    } else {
      const c = new THREE.Color();
      c.setStyle(hex, THREE.LinearSRGBColorSpace); // same as fur.ts: keep sRGB numbers as-is
      (u.uAccent.value as THREE.Vector3).set(c.r, c.g, c.b);
      u.uAccentW.value = 0.38;
    }
    if (this.currentLower === "scarf") {
      const prev = this.currentLower;
      this.currentLower = "none";
      this.setLower(prev);
    }
  }

  private clearGroup(g: THREE.Group) {
    for (const child of [...g.children]) {
      child.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
      g.remove(child);
    }
  }

  setHat(hat: HatId = "none") {
    if (hat === this.currentHat) return;
    this.currentHat = hat;
    this.clearGroup(this.hatMount);
    const m = this.hatMount;
    if (hat === "none") return;

    if (hat === "nerd glasses") {
      // Bold, chunky horn-rimmed trapezoid glasses (like the classic nerd emoji) right over the eyes.
      const fy = -0.335;
      const fz = 0.43;
      const frameCol = "#231d1b";
      // Thick continuous top brow bar spanning across both eyes
      const browBar = furMesh(new THREE.BoxGeometry(0.56, 0.045, 0.032), 1, { color: frameCol });
      browBar.position.set(0, fy + 0.072, fz + 0.012);
      m.add(browBar);

      for (const side of [-1, 1]) {
        const g = new THREE.Group();
        g.position.set(side * 0.165, fy, fz);
        g.rotation.y = side * 0.24;
        // Bottom + outer + inner chunky frame bars forming a bold slightly-tapered frame
        const bot = furMesh(new THREE.BoxGeometry(0.185, 0.032, 0.028), 1, { color: frameCol });
        bot.position.set(0, -0.068, 0);
        const outer = furMesh(new THREE.BoxGeometry(0.032, 0.15, 0.028), 1, { color: frameCol });
        outer.position.set(side * 0.088, 0.002, 0);
        outer.rotation.z = side * 0.09;
        const inner = furMesh(new THREE.BoxGeometry(0.03, 0.145, 0.028), 1, { color: frameCol });
        inner.position.set(-side * 0.084, 0, 0);
        inner.rotation.z = -side * 0.07;
        // Transparent glass lens so the bird's bead eyes show clearly behind the frames
        const lens = new THREE.Mesh(
          new THREE.PlaneGeometry(0.15, 0.125),
          new THREE.MeshBasicMaterial({ color: 0xeef4fc, transparent: true, opacity: 0.16, depthWrite: false }),
        );
        lens.position.set(0, 0, -0.008);
        g.add(bot, outer, inner, lens);
        // Temple arm wrapping back along the head
        const arm = furMesh(new THREE.BoxGeometry(0.02, 0.026, 0.24), 1, { color: frameCol });
        arm.position.set(side * 0.265, fy + 0.055, fz - 0.11);
        arm.rotation.y = side * -0.18;
        m.add(g, arm);
      }
      // Chunky nose bridge
      const bridge = furMesh(new THREE.BoxGeometry(0.09, 0.032, 0.028), 1, { color: frameCol });
      bridge.position.set(0, fy + 0.035, fz + 0.022);
      m.add(bridge);
    } else if (hat === "beanie") {
      const dome = furMesh(new THREE.SphereGeometry(0.24, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), 1, { color: "#8c584c" });
      dome.position.set(0, -0.02, 0);
      const cuff = furMesh(new THREE.TorusGeometry(0.23, 0.045, 10, 22), 1, { color: "#a86d5e" });
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, -0.01, 0);
      const pom = furMesh(new THREE.SphereGeometry(0.06, 12, 10), 1, { color: "#fbf9f5" });
      pom.position.set(0, 0.23, 0);
      m.add(dome, cuff, pom);
    } else if (hat === "beret") {
      const cap = furMesh(new THREE.SphereGeometry(0.25, 18, 12), 1, { color: "#6d5545" });
      cap.scale.set(1.12, 0.34, 1.08);
      cap.position.set(-0.03, 0.04, 0);
      cap.rotation.z = 0.16;
      const stem = furMesh(new THREE.CylinderGeometry(0.012, 0.014, 0.06, 6), 1, { color: "#3b2f2c" });
      stem.position.set(-0.04, 0.13, 0);
      stem.rotation.z = 0.2;
      m.add(cap, stem);
    } else if (hat === "snow cap") {
      // Oversized slouchy slate-blue winter cap pulled down low right above the eyes.
      const dome = furMesh(new THREE.SphereGeometry(0.39, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), 1, { color: "#5e789c" });
      dome.scale.set(1.04, 0.92, 1.08);
      dome.position.set(0, -0.17, -0.02);
      dome.rotation.x = -0.14;
      const cuff = furMesh(new THREE.TorusGeometry(0.385, 0.065, 12, 28), 1, { color: "#fbf9f5" });
      cuff.rotation.x = Math.PI / 2 - 0.14;
      cuff.position.set(0, -0.17, 0.01);
      const pom = furMesh(new THREE.SphereGeometry(0.085, 12, 10), 1, { color: "#fbf9f5" });
      pom.position.set(0, 0.18, -0.08);
      m.add(dome, cuff, pom);
    } else if (hat === "twig crown") {
      const ring = furMesh(new THREE.TorusGeometry(0.2, 0.022, 8, 20), 1, { color: "#6d5545" });
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.01, 0);
      m.add(ring);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const spike = furMesh(new THREE.ConeGeometry(0.028, 0.12, 6), 1, { color: "#7c5d48" });
        spike.position.set(Math.cos(a) * 0.18, 0.07, Math.sin(a) * 0.18);
        spike.rotation.z = -Math.cos(a) * 0.18;
        spike.rotation.x = Math.sin(a) * 0.18;
        m.add(spike);
      }
    } else if (hat === "paper boat") {
      const hull = furMesh(new THREE.CylinderGeometry(0.28, 0.18, 0.075, 4), 1, { color: "#ffffff" });
      hull.rotation.y = Math.PI / 4;
      hull.scale.set(1.25, 1, 0.62);
      hull.position.set(0, 0.025, 0);
      const sail = furMesh(new THREE.ConeGeometry(0.13, 0.19, 4), 1, { color: "#f3eee6" });
      sail.rotation.y = Math.PI / 4;
      sail.scale.set(1.1, 1, 0.55);
      sail.position.set(0, 0.13, 0);
      m.add(hull, sail);
    }
  }

  setLower(lower: LowerId = "none") {
    if (lower === this.currentLower) return;
    this.currentLower = lower;
    this.clearGroup(this.lowerMount);
    const m = this.lowerMount;
    if (lower === "none") return;

    const sx = this.p.width;
    if (lower === "scarf") {
      const col = this.accentHex || "#6d5545";
      const wrap = furMesh(new THREE.TorusGeometry(0.46, 0.065, 12, 28), 1, { color: col });
      wrap.rotation.x = Math.PI / 2 + 0.08;
      wrap.scale.set(sx * 1.02, 0.98, 1);
      const tail = furMesh(new THREE.BoxGeometry(0.11, 0.24, 0.045), 1, { color: col });
      tail.position.set(0.16 * sx, -0.15, 0.46);
      tail.rotation.set(-0.22, 0.22, 0.16);
      m.add(wrap, tail);
    } else if (lower === "bow tie") {
      const knot = furMesh(new THREE.SphereGeometry(0.038, 10, 8), 1, { color: "#6d5545" });
      knot.position.set(0, -0.02, 0.48);
      for (const side of [-1, 1]) {
        const wing = furMesh(new THREE.ConeGeometry(0.07, 0.125, 6), 1, { color: "#4b403c" });
        wing.position.set(side * 0.072, -0.02, 0.47);
        wing.rotation.z = side * (Math.PI / 2);
        wing.scale.set(1, 1, 0.45);
        m.add(wing);
      }
      m.add(knot);
    } else if (lower === "little bell") {
      const cord = furMesh(new THREE.TorusGeometry(0.495, 0.022, 8, 28), 1, { color: "#6d5545" });
      cord.rotation.x = Math.PI / 2 + 0.08;
      cord.position.y = -0.03;
      cord.scale.set(sx * 1.02, 0.98, 1);
      const bell = furMesh(new THREE.SphereGeometry(0.068, 12, 10), 1, { color: "#d9b76a", spec: 0.6 });
      bell.position.set(0, -0.09, 0.52);
      m.add(cord, bell);
    } else if (lower === "wool collar") {
      const base = furMesh(new THREE.TorusGeometry(0.45, 0.062, 10, 28), 1, { color: "#efe8dc" });
      base.rotation.x = Math.PI / 2 + 0.08;
      base.scale.set(sx * 1.02, 0.98, 1);
      m.add(base);
      // Dense overlapping scallops so it reads as one continuous fluffy fleece collar.
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        const puff = furMesh(new THREE.SphereGeometry(0.066, 10, 8), 1, { color: "#f3eee6" });
        puff.scale.set(1.05, 0.85, 1.05);
        puff.position.set(Math.sin(a) * 0.46 * sx, -0.015, Math.cos(a) * 0.45);
        m.add(puff);
      }
    } else if (lower === "tiny satchel") {
      // Center the crossbody strap on the body sphere (0, 0.46, 0 in bodyPivot) so it wraps outside the fluff.
      const strapPivot = new THREE.Group();
      strapPivot.position.set(0, -0.19, -0.02);
      strapPivot.scale.set(sx * 1.02, 1, 1.02);
      strapPivot.rotation.z = -0.35;
      const strap = furMesh(new THREE.TorusGeometry(0.545, 0.018, 8, 36), 1, { color: "#6d5545" });
      strap.rotation.x = Math.PI / 2;
      strapPivot.add(strap);

      const bagGroup = new THREE.Group();
      bagGroup.position.set(0.41 * sx, -0.37, 0.34);
      bagGroup.rotation.set(0.14, 0.85, 0, "YXZ");
      const bag = furMesh(new THREE.BoxGeometry(0.19, 0.15, 0.085), 1, { color: "#8b664f" });
      const flap = furMesh(new THREE.BoxGeometry(0.198, 0.065, 0.095), 1, { color: "#6d5545" });
      flap.position.set(0, 0.048, 0.004);
      const clasp = furMesh(new THREE.BoxGeometry(0.032, 0.032, 0.018), 1, { color: "#d9b76a", spec: 0.6 });
      clasp.position.set(0, 0.02, 0.05);
      bagGroup.add(bag, flap, clasp);
      m.add(strapPivot, bagGroup);
    } else if (lower === "tech bro lanyard") {
      const strap = furMesh(new THREE.TorusGeometry(0.475, 0.024, 8, 28), 1, { color: "#2d4c7c" });
      strap.rotation.x = Math.PI / 2 + 0.12;
      strap.position.y = -0.02;
      strap.scale.set(sx * 1.02, 0.98, 1);
      const clip = furMesh(new THREE.BoxGeometry(0.035, 0.04, 0.025), 1, { color: "#8b95a5" });
      clip.position.set(0, -0.09, 0.51);
      const badge = furMesh(new THREE.BoxGeometry(0.14, 0.18, 0.02), 1, { color: "#ffffff" });
      badge.position.set(0, -0.19, 0.52);
      badge.rotation.x = -0.14;
      const stripe = furMesh(new THREE.BoxGeometry(0.142, 0.035, 0.024), 1, { color: "#2d4c7c" });
      stripe.position.set(0, -0.13, 0.525);
      stripe.rotation.x = -0.14;
      m.add(strap, clip, badge, stripe);
    }
  }

  playEmote(emote: EmoteId) {
    if (emote === "sleepy") {
      this.sleepyUntil = this.time + 2.4;
      this.sleep.target = 1;
      return;
    }
    this.sleepyUntil = 0;
    this.sleep.target = this.state === "sleeping" ? 1 : 0;
    if (this.state === "sleeping") this.setState("awake");
    if (emote === "chirp") {
      this.chirpAt = this.time + 1e-4;
      this.squash.v += 5.2;
      this.squintUntil = Math.max(this.squintUntil, this.time + 0.4);
      this.rustle = Math.min(1.4, this.rustle + 0.65);
    } else if (emote === "squee") {
      this.squeeUntil = this.time + 1.45;
      this.squintUntil = this.time + 1.6;
      this.tailWagUntil = this.time + 1.35;
      this.squash.v += 13.0;
      this.puff.v += 4.4;
      this.rustle = Math.min(1.4, this.rustle + 1.25);
      this.teeter.v += 2.6;
      this.headPitch.v -= 4.5;
      this.headYaw.target = this.lookAtViewer();
      this.headRoll.target = (this.p.headRoll >= 0 ? 1 : -1) * 0.36;
      this.tail.v += 7.5;
      this.flap(0.95);
      this.nextLook = this.time + 1.6;
    } else if (emote === "flutter") {
      this.flap(1.45);
      this.tailWagUntil = this.time + 1.5;
      this.teeter.v += 3.2;
      this.squash.v += 4.2;
      this.headYaw.target = this.lookAtViewer();
    } else if (emote === "dance") {
      this.danceUntil = this.time + 2.0;
      this.headYaw.target = this.lookAtViewer();
      this.squash.v += 4.0;
      this.nextLook = this.time + 2.1;
    } else if (emote === "griddy") {
      this.griddyUntil = this.time + 2.1;
      this.headYaw.target = this.lookAtViewer();
      this.headPitch.target = 0.18;
      this.squash.v += 5.0;
      this.nextLook = this.time + 2.2;
    } else if (emote === "six seven") {
      this.sixSevenUntil = this.time + 1.9;
      this.headYaw.target = this.lookAtViewer();
      this.squash.v += 3.2;
      this.nextLook = this.time + 2.0;
    } else if (emote === "determined") {
      this.determinedUntil = this.time + 1.5;
      this.headYaw.target = this.lookAtViewer();
      this.headPitch.target = 0.12;
      this.headRoll.target = 0;
      this.squash.v += 2.6;
      this.nextLook = this.time + 1.6;
    } else if (emote === "tilt") {
      this.headYaw.target = this.lookAtViewer();
      this.headPitch.target = -0.06;
      this.headRoll.target = (this.p.headRoll >= 0 ? -1 : 1) * 0.48;
      this.nextLook = this.time + 1.6;
    }
  }

  /**
   * Wings out and beating for `seconds`, without a single pause: slow, deep
   * strokes to begin with, easing into a quick flutter (braking) for the
   * last stretch, then folding back over the final half second.
   */
  flap(seconds = FLAP_S) {
    if (this.state === "sleeping") return;
    if (seconds <= 0) {
      // Fold the wings now (ends a hover).
      if (this.flapT >= 0) this.flapDur = this.flapT + 0.5;
      return;
    }
    if (this.flapT < 0) this.flapPhase = 0;
    this.flapT = 0;
    this.flapDur = seconds;
  }

  /**
   * Touchdown, then a tiny routine (all within ~2.5s):
   *   0s    squish, rocks forward and catches itself, glances down at its feet
   *   0.8s  fluffs up and shakes out its feathers (head stays still, like real birds)
   *   1.5s  looks at you, head tilted, happy squint, chirp
   */
  land() {
    if (this.state === "sleeping") return;
    this.landT = 0;
    this.squash.v += 5;
    this.teeter.v += 2.6;
    this.tail.v -= 5; // tail swings up to counterbalance the lean
    this.rustle = Math.min(1.4, this.rustle + 0.8);
    this.headYaw.target = this.lookAtViewer() * 0.4;
    this.headPitch.target = 0.32; // "oh, a branch"
    this.headRoll.target = 0;
    this.nextLook = this.time + 10; // the routine owns the head until it's done
  }

  /** Spring squash on landing, holding briefly before a directed look. */
  touchdown() {
    if (this.state === "sleeping") return;
    this.squash.v += 6.2;
    this.teeter.v += 2.2;
    this.tail.v -= 4.5;
    this.rustle = Math.min(1.4, this.rustle + 0.7);
    this.headYaw.target = this.lookAtViewer() * 0.25;
    this.headPitch.target = 0.22;
    this.headRoll.target = 0;
    this.nextLook = this.time + 2.5;
  }

  /** Snap the bird's head toward the viewer or sideways along the branch, optionally blinking. */
  look(dir: "viewer" | "right" | "left", opts?: { blink?: boolean; roll?: number }) {
    if (this.state === "sleeping") return;
    if (dir === "viewer") {
      this.headYaw.target = this.lookAtViewer();
      this.headPitch.target = -0.02;
      this.headRoll.target = opts?.roll ?? this.p.headRoll;
    } else {
      const worldYaw = dir === "right" ? 0.78 : -0.78;
      this.headYaw.target = Math.max(-1.2, Math.min(1.2, worldYaw - this.p.yaw));
      this.headPitch.target = -0.04;
      this.headRoll.target = opts?.roll ?? (dir === "right" ? -0.14 : 0.14);
    }
    if (opts?.blink) this.blinkUntil = this.time + 0.11;
    this.nextLook = this.time + 3.2;
  }

  /** A pat. dx/dy is the pointer's travel (screen px), for which way the fur gets pushed. */
  pat(dx = 0, dy = 0, forceChirp = false) {
    const asleep = this.state === "sleeping";
    this.squash.v += asleep ? 2.6 : 6.5;
    this.rustle = Math.min(1.4, this.rustle + 1);
    const len = Math.hypot(dx, dy) || 1;
    this.windX.v += (dx / len) * 1.2 - Math.sin(this.p.yaw) * 0.3;
    this.windY.v += (dy / len) * -1.2 - 0.9;
    if (asleep) return;
    this.squintUntil = this.time + 0.35; // squee
    this.headPitch.v += 3;
    this.tail.v += 4;
    if (forceChirp || this.r.next() < 0.3) this.chirpAt = this.time + (forceChirp ? 0.35 : 0.55);
  }

  /** Stroking without pressing hard: just the fur. */
  stroke(dx: number, dy: number) {
    this.windX.v += dx * 0.02;
    this.windY.v -= dy * 0.02;
    this.rustle = Math.min(1, this.rustle + 0.08);
  }

  // ───────────────────────── tick ─────────────────────────

  update(dt: number) {
    this.time += dt;
    const t = this.time;
    const p = this.p;
    const awake = this.state === "awake" && t >= this.sleepyUntil;
    this.sleep.target = awake ? 0 : 1;

    if (awake) this.idle(t);

    // After-landing routine (see land()).
    let shake = 0;
    if (this.landT >= 0) {
      const prev = this.landT;
      this.landT += dt;
      const L = this.landT;
      const at = (x: number) => prev < x && L >= x;
      if (at(0.8)) {
        this.puff.v += 4.5;
        this.rustle = 1.4;
        this.headPitch.target = 0;
      }
      // A fast side-to-side wiggle of the body and tail, in a bell envelope.
      if (L > 0.8 && L < 1.3) {
        const k = (L - 0.8) / 0.5;
        shake = Math.sin(k * Math.PI * 2 * 4) * Math.sin(k * Math.PI) * 0.22;
      }
      if (at(1.5)) {
        this.headYaw.target = this.lookAtViewer();
        this.headPitch.target = -0.06;
        this.headRoll.target = (p.headRoll >= 0 ? 1 : -1) * 0.42;
        this.squintUntil = t + 0.8;
        this.chirpAt = t + 0.25;
        this.nextLook = t + 1.4; // hold the tilt a moment, then back to normal idling
      }
      if (L > 3) this.landT = -1;
    }

    // Chirp chirp: two quick beak flicks, each with a little bounce, a fluff and a tail flick.
    // The whole body sings, the way real tits do; a beak alone reads as a twitch.
    let beakOpen = 0;
    if (this.chirpAt >= 0) {
      const c = t - this.chirpAt;
      const cPrev = c - dt;
      if (c >= 0 && c < 0.5) {
        beakOpen = (c < 0.09 || (c > 0.2 && c < 0.29) ? 1 : 0) as number;
        if (cPrev < 0) {
          this.headPitch.v -= 2.5;
          this.events.onChirp?.();
        }
        // Each "chirp": squash down then spring up off the feet (the squash spring overshoots into a hop).
        if ((cPrev < 0 && c >= 0) || (cPrev < 0.2 && c >= 0.2)) {
          this.squash.v += 4.2;
          this.puff.v += 2.0;
          this.tail.v += 3.5;
          this.rustle = Math.min(1.4, this.rustle + 0.45);
        }
      } else if (c >= 0.5) {
        this.chirpAt = -1;
      }
    }
    this.beak.target = beakOpen;

    const sl = this.sleep.step(dt);
    const sq = this.squash.step(dt);
    const tt = Math.max(-0.3, Math.min(0.3, this.teeter.step(dt)));
    const pf = this.puff.step(dt);
    this.headYaw.step(dt);
    this.headPitch.step(dt);
    this.headRoll.step(dt);
    this.tail.step(dt);
    this.beak.step(dt);
    const determined = awake && t < this.determinedUntil;
    const squeeing = awake && t < this.squeeUntil;
    this.eyeOpen.target = !awake ? 0.12 : t < this.blinkUntil ? 0.05 : squeeing ? 0.09 : t < this.squintUntil ? 0.14 : determined ? 0.65 : 1;
    this.eyeOpen.step(dt);
    for (const br of this.brows) br.visible = determined;

    const dancing = awake && t < this.danceUntil;
    const griddying = awake && t < this.griddyUntil;
    const sixSevening = awake && t < this.sixSevenUntil;
    const wagging = awake && t < this.tailWagUntil;
    if (dancing) {
      this.bodyPivot.rotation.z = Math.sin(t * 14) * 0.16;
      this.hop.position.y += Math.abs(Math.sin(t * 14)) * 0.13;
      this.headRoll.target = Math.sin(t * 7) * 0.34;
      this.headPitch.target = Math.sin(t * 14) * 0.1;
    } else if (griddying) {
      // Alternating heel-stomp hop + forward lean + pumped wings
      const step = Math.sin(t * 16);
      this.bodyPivot.rotation.z = step * 0.22;
      this.hop.position.y += Math.abs(step) * 0.18;
      this.hop.position.x = step * 0.12;
      this.headPitch.target = 0.22 + Math.abs(step) * 0.12;
      this.headRoll.target = -step * 0.2;
    } else if (sixSevening) {
      // See-saw alternating left/right weigh-in ("6 ... 7")
      const sway = Math.sin(t * 10);
      this.bodyPivot.rotation.z = sway * 0.2;
      this.headRoll.target = sway * 0.25;
      this.hop.position.y += Math.abs(sway) * 0.08;
      this.hop.position.x = 0;
    } else if (squeeing) {
      const env = Math.min(1, (this.squeeUntil - t) / 0.55);
      this.bodyPivot.rotation.z = Math.sin(t * 24) * 0.08 * env;
      this.hop.position.x = 0;
    } else {
      this.bodyPivot.rotation.z = 0;
      this.hop.position.x = 0;
    }

    // ── pose ──
    const breathHz = lerp(0.38, 0.2, sl);
    const breath = Math.sin((t + p.phase) * Math.PI * 2 * breathHz) * lerp(0.012, 0.022, sl);

    // Squash: compress on a pat, overshoot into a stretch that lifts the feet (the hop).
    const s = Math.max(-0.48, Math.min(0.62, sq));
    const sy = (1 - 0.5 * s) * (1 + breath) * lerp(1, 0.66, sl);
    const sxz = (1 + 0.28 * s) * (1 + breath * 0.4);
    const bx = sxz * lerp(1, 1.06, sl);
    const bz = sxz * lerp(1, 1.5, sl);
    this.bodyPivot.scale.set(bx * (1 + 0.1 * pf), sy * (1 + 0.06 * pf), bz * (1 + 0.1 * pf));
    this.bodyPivot.rotation.y = shake;
    this.hop.position.y = Math.max(0, -s) * 0.3 * (1 - sl);
    // Rocks around the feet (hop's origin), so the feet stay planted on the branch.
    this.hop.rotation.x = tt * (1 - sl);

    // Wing flutter. Fast (≈10 beats/s, like a real tit), small, and it fades
    // out rather than stopping dead, so the wings settle back into place.
    let spread = 0;
    let lift = 0;
    if (this.flapT >= 0) {
      this.flapT += dt;
      const f = this.flapT;
      const D = this.flapDur;
      if (f > D) {
        this.flapT = -1;
      } else {
        // D = Infinity: hovering in place (the friend's-link page), flapping until told otherwise.
        const hover = !Number.isFinite(D);
        const env = smooth(0, 0.12, f) * (hover ? 1 : 1 - smooth(Math.max(0.1, D - 0.5), D, f));
        // 0 = cruising, 1 = braking. Long flights cruise first; short flutters are all braking.
        const brake = hover ? 0.35 : D > FLAP_S * 1.2 ? smooth(D * 0.4, D * 0.7, f) : 1;
        this.flapPhase += dt * Math.PI * 2 * lerp(CRUISE_HZ, BRAKE_HZ, brake);
        const beat = Math.sin(this.flapPhase);
        spread = env * 1.15;
        lift = env * (lerp(0.65, 0.8, brake) + lerp(0.6, 0.45, brake) * beat);
        // Each downstroke bobs the body a hair and ruffles the fluff.
        this.hop.position.y += env * 0.025 * Math.max(0, -beat);
        this.rustle = Math.max(this.rustle, env * 0.6);
      }
    }
    for (const { g, side } of this.shoulders) {
      if (griddying) {
        const pump = Math.sin(t * 16 + (side > 0 ? 0 : Math.PI));
        g.rotation.y = -side * (0.45 + Math.max(0, pump) * 0.55);
        g.rotation.z = side * (0.35 + pump * 0.35);
      } else if (sixSevening) {
        const alt = Math.sin(t * 10) * side;
        g.rotation.y = -side * (0.55 + Math.max(0, alt) * 0.4);
        g.rotation.z = side * (0.45 + alt * 0.45);
      } else {
        g.rotation.y = -side * spread;
        g.rotation.z = side * lift;
      }
    }
    // Asleep it sinks onto the branch and its belly fluff drapes over the front.
    const by = lerp(0.22, -0.15, sl);
    this.bodyPivot.position.y = by;
    // Attach points ride on the squashed body's surface.
    const attach = (o: THREE.Object3D, y: number, z: number) => o.position.set(0, by + y * sy, z * bz);

    this.root.rotation.y = lerp(p.yaw, p.sleepDir * 1.25, sl);

    // Head: sinks into the body when squashed; forward and down onto the branch when asleep.
    attach(this.neck, lerp(0.49 * p.height, 0.34, sl), lerp(0.04, 0.24, sl));
    this.neck.rotation.y = this.headYaw.x * (1 - sl);
    this.neck.rotation.x = this.headPitch.x * (1 - sl) + sl * 0.55; // chin down on the branch
    this.neck.rotation.z = this.headRoll.x * (1 - sl) + sl * 0.08 * p.sleepDir;

    this.tailPivot.rotation.x = lerp(this.tail.x + (wagging ? Math.cos(t * 22) * 0.22 : 0), -0.05, sl);
    this.tailPivot.rotation.y = p.tailYaw + shake * 1.6 + (wagging ? Math.sin(t * 28) * 0.38 : 0) + (dancing ? Math.sin(t * 14) * 0.28 : 0);
    attach(this.tailPivot, 0.28, -0.4);
    // Lying down it stretches long; tuck the tail in a bit so it stays inside the frame.
    this.tailPivot.scale.set(1, 1, lerp(1, 0.62, sl));

    this.legs.scale.y = lerp(1, 0.35, sl) * (1 + Math.max(0, -s) * 0.4);
    this.legs.visible = sl < 0.95;

    const open = this.eyeOpen.x;
    for (const e of this.eyes) e.scale.set(1, Math.max(0.08, open), 1);

    const b = this.beak.x;
    this.beakUpper.rotation.x = -b * 0.25;
    this.beakLower.rotation.x = b * 0.55;

    // ── fur ──
    this.rustle *= Math.exp(-dt * 2.2);
    this.windX.step(dt);
    this.windY.step(dt);
    // Head fur lags behind head turns.
    const hv = (this.headYaw.x - this.lastHeadYaw) / Math.max(dt, 1e-3);
    const pv = (this.headPitch.x - this.lastHeadPitch) / Math.max(dt, 1e-3);
    this.lastHeadYaw = this.headYaw.x;
    this.lastHeadPitch = this.headPitch.x;
    const breeze = Math.sin(t * 0.7 + p.phase) * 0.04 + Math.sin(t * 1.9 + p.phase * 2) * 0.02;
    const hop = this.squash.v * 0.02;

    this.setFur(this.bodyU, this.windX.x + breeze, this.windY.x + hop, this.rustle);
    this.setFur(this.headU, this.windX.x * 0.7 - hv * 0.06 + breeze, this.windY.x * 0.7 + pv * 0.05 + hop, this.rustle * 0.8);
    for (const u of this.wingU) this.setFur(u, this.windX.x * 0.5, this.windY.x * 0.5, this.rustle * 0.5);
  }

  private setFur(u: FurUniforms, wx: number, wy: number, rustle: number) {
    (u.uWind.value as THREE.Vector3).set(wx, wy, 0);
    u.uRustle.value = rustle * 0.5;
    u.uTime.value = this.time;
  }

  private idle(t: number) {
    const p = this.p;

    // Bird head movement is saccadic: snap to a new direction, hold, snap again.
    if (t > this.nextLook) {
      const roll = this.r.next();
      const viewer = this.lookAtViewer();
      if (roll < 0.5) {
        this.headYaw.target = viewer + this.r.signed() * 0.15;
        this.headPitch.target = this.r.signed() * 0.08;
        this.headRoll.target = p.headRoll;
      } else if (roll < 0.82) {
        // glance aside
        this.headYaw.target = this.r.signed() * this.r.range(0.5, 1.15);
        this.headPitch.target = this.r.range(-0.2, 0.12);
        this.headRoll.target = p.headRoll + this.r.signed() * 0.1;
      } else {
        // the curious twist
        this.headYaw.target = viewer + this.r.signed() * 0.25;
        this.headPitch.target = this.r.range(-0.1, 0.05);
        this.headRoll.target = this.r.signed() * this.r.range(0.3, 0.5);
      }
      this.nextLook = t + this.r.range(0.9, 4.2) / p.restless;
    }

    if (t > this.nextBlink) {
      this.blinkUntil = t + 0.09;
      this.nextBlink = t + this.r.range(2.5, 7);
    }

    if (t > this.nextFlick) {
      this.tail.v += this.r.range(3, 6);
      this.nextFlick = t + this.r.range(4, 12) / p.restless;
    }

    if (t > this.nextChirp && this.chirpAt < 0) {
      this.chirpAt = t;
      this.nextChirp = t + this.r.range(16, 45) / p.chatty;
    }
  }

  /** True while actively flapping, emoting, chirping, blinking, or settling springs (needs 60fps). */
  isBusy(): boolean {
    const t = this.time;
    if (
      this.flapT >= 0 ||
      this.landT >= 0 ||
      this.chirpAt >= 0 ||
      t < this.squintUntil ||
      t < this.squeeUntil ||
      t < this.determinedUntil ||
      t < this.tailWagUntil ||
      t < this.danceUntil ||
      t < this.griddyUntil ||
      t < this.sixSevenUntil ||
      t < this.sleepyUntil ||
      t < this.blinkUntil ||
      this.rustle > 0.025
    ) {
      return true;
    }
    return (
      Math.abs(this.squash.v) > 0.06 ||
      Math.abs(this.teeter.v) > 0.03 ||
      Math.abs(this.puff.v) > 0.06 ||
      Math.abs(this.headYaw.v) > 0.05 ||
      Math.abs(this.headPitch.v) > 0.05 ||
      Math.abs(this.headRoll.v) > 0.05 ||
      Math.abs(this.tail.v) > 0.05 ||
      Math.abs(this.windX.v) > 0.04 ||
      Math.abs(this.windY.v) > 0.04 ||
      Math.abs(this.sleep.target - this.sleep.x) > 0.015 ||
      Math.abs(this.eyeOpen.target - this.eyeOpen.x) > 0.02 ||
      Math.abs(this.beak.target - this.beak.x) > 0.02
    );
  }

  dispose() {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        if (!m.geometry.userData?.shared) m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
  }
}
