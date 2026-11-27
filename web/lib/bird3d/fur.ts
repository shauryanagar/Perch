import * as THREE from "three";

/**
 * Soft fluff, not hair.
 *
 * Each furry part is two draws:
 *  1. a smooth, opaque base surface (clean shading, no noise), and
 *  2. a stack of see-through shells pushed out along the normal, filled with
 *     soft cloudy noise and blended (never cut out pixel-by-pixel, which is
 *     what made the first version look jagged).
 *
 * Shells mostly show where the surface turns away from you, so the middle
 * of the bird reads clean and the silhouette goes fuzzy — the way a shima
 * enaga actually looks in photos.
 *
 * Colours are display-space sRGB and the renderer does no conversion, which
 * keeps the bird matching the CSS palette around it.
 */

const vertex = /* glsl */ `
  attribute float aShell;
  uniform float uLen;
  uniform vec3 uFlow;
  uniform vec3 uWind;
  uniform float uRustle;
  uniform float uTime;
  uniform vec4 uHoles[3];

  varying vec3 vRoot;
  varying vec3 vN;
  varying float vH;
  varying float vEdge;
  varying float vMask;

  void main() {
    float h = aShell;
    vec3 n = normalize(normal);

    // Less fluff around the eyes and beak so the face stays crisp.
    float k = 1.0;
    for (int i = 0; i < 3; i++) {
      float d = distance(position, uHoles[i].xyz);
      k *= smoothstep(uHoles[i].w * 0.8, uHoles[i].w * 2.6, d);
    }
    float len = uLen * k;

    vec3 flow = uFlow - n * dot(uFlow, n);
    vec3 wind = uWind - n * dot(uWind, n) * 0.6;
    float wave = sin(dot(position, vec3(9.0, 13.0, 7.0)) + uTime * 14.0);
    vec3 side = normalize(cross(n, vec3(0.31, 1.0, 0.17)) + 1e-4);
    vec3 p = position + n * len * h + (flow * len * 0.9 + wind * len * 4.0 + side * wave * uRustle * len) * h * h;

    vRoot = position;
    vN = normalize(normalMatrix * n);
    vH = h;
    vEdge = uv.x;
    vMask = k;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const fragment = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uTint;
  uniform vec3 uTintDir;
  uniform float uTintAmt;
  uniform float uDensity;
  uniform float uSpec;
  uniform float uStripe;
  uniform vec3 uStripeColor;
  uniform vec3 uAccent;
  uniform float uAccentW;
  uniform vec3 uLight;
  uniform vec3 uSky;
  uniform vec3 uGround;
  uniform float uIsShell;

  varying vec3 vRoot;
  varying vec3 vN;
  varying float vH;
  varying float vEdge;
  varying float vMask;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  // Smooth value noise: soft clumps instead of hard-edged strands.
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }

  void main() {
    vec3 N = normalize(vN);
    float h = vH;

    vec3 base = uColor;
    if (uTintAmt > 0.0) {
      float t = smoothstep(0.05, 0.75, dot(normalize(vRoot), uTintDir));
      base = mix(base, uTint, t * uTintAmt);
    }
    if (uStripe > 0.0) {
      base = mix(base, uStripeColor, smoothstep(uStripe, uStripe + 0.15, abs(vEdge)));
    }
    if (uAccentW > 0.0) {
      base = mix(base, uAccent, 1.0 - smoothstep(uAccentW, uAccentW + 0.15, abs(vEdge)));
    }

    // Soft, bright, low-contrast light: a white bird on an overcast winter day.
    float diff = dot(N, uLight) * 0.5 + 0.5;
    diff *= diff;
    vec3 ambient = mix(uGround, uSky, N.y * 0.5 + 0.5);
    // Mostly ambient: an overcast day, so the bird stays bright white with only a hint of form.
    vec3 lit = ambient * 0.86 + vec3(1.0, 0.99, 0.975) * diff * 0.2;
    vec3 col = base * lit;

    float facing = max(N.z, 0.0);
    col += pow(1.0 - facing, 3.0) * 0.05;

    if (uSpec > 0.0) {
      vec3 R = reflect(-uLight, N);
      col += pow(max(R.z, 0.0), 40.0) * uSpec;
    }

    float alpha = 1.0;
    if (uIsShell > 0.5) {
      vec3 q = vRoot * uDensity;
      float n = vnoise(q) * 0.62 + vnoise(q * 2.3 + 3.7) * 0.38;
      float thresh = mix(0.3, 0.72, h);
      alpha = smoothstep(thresh - 0.14, thresh + 0.14, n);
      alpha *= 1.0 - h * h * 0.5;
      // Fluff shows at the silhouette; face-on it stays faint, so the body reads clean.
      alpha *= mix(0.1, 1.0, smoothstep(0.2, 0.9, 1.0 - facing));
      alpha *= vMask;
      if (alpha < 0.01) discard;
    }
    gl_FragColor = vec4(col, alpha);
  }
`;

export type FurOptions = {
  color: string;
  length?: number;
  density?: number;
  flow?: [number, number, number];
  tint?: string;
  tintDir?: [number, number, number];
  tintAmt?: number;
  spec?: number;
  stripe?: number;
  stripeColor?: string;
  /** Identity colour down the middle (tail). */
  accent?: string;
  accentWidth?: number;
  /** Draw order for the fluff shells; parts in front should be higher. */
  order?: number;
};

const LIGHT = new THREE.Vector3(-0.45, 0.75, 0.55).normalize();

function rgb(hex: string) {
  const c = new THREE.Color();
  c.setStyle(hex, THREE.LinearSRGBColorSpace); // keep sRGB numbers as-is
  return new THREE.Vector3(c.r, c.g, c.b);
}

function makeUniforms(o: FurOptions) {
  return {
    uLen: { value: o.length ?? 0 },
    uFlow: { value: new THREE.Vector3(...(o.flow ?? [0, -1, -0.5])).normalize() },
    uWind: { value: new THREE.Vector3() },
    uRustle: { value: 0 },
    uTime: { value: 0 },
    uHoles: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] },
    uColor: { value: rgb(o.color) },
    uTint: { value: rgb(o.tint ?? o.color) },
    uTintDir: { value: new THREE.Vector3(...(o.tintDir ?? [0, 1, 0])).normalize() },
    uTintAmt: { value: o.tintAmt ?? 0 },
    uDensity: { value: o.density ?? 16 },
    uSpec: { value: o.spec ?? 0 },
    uStripe: { value: o.stripe ?? 0 },
    uStripeColor: { value: rgb(o.stripeColor ?? "#ffffff") },
    uAccent: { value: rgb(o.accent ?? o.color) },
    uAccentW: { value: o.accent ? (o.accentWidth ?? 0.4) : 0 },
    uLight: { value: LIGHT },
    uSky: { value: rgb("#fbfbfc") },
    uGround: { value: rgb("#dcdfe7") },
    uIsShell: { value: 0 },
  };
}

export type FurUniforms = ReturnType<typeof makeUniforms>;

/** Wraps a geometry so it draws as stacked shells (h from 1/n to 1) in one call. */
function shellGeometry(base: THREE.BufferGeometry, shells: number) {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("normal", base.getAttribute("normal"));
  g.setAttribute("uv", base.getAttribute("uv"));
  const h = new Float32Array(shells);
  for (let i = 0; i < shells; i++) h[i] = (i + 1) / shells; // inner → outer, so blending stacks correctly
  g.setAttribute("aShell", new THREE.InstancedBufferAttribute(h, 1));
  g.instanceCount = shells;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
  return g;
}

function baseGeometry(base: THREE.BufferGeometry) {
  base.setAttribute("aShell", new THREE.BufferAttribute(new Float32Array(base.getAttribute("position").count), 1));
  return base;
}

/** A part of the bird: smooth base, plus soft fluff shells when `length` is set. */
export class FurPart extends THREE.Group {
  readonly uniforms: FurUniforms;

  constructor(geo: THREE.BufferGeometry, shells: number, o: FurOptions) {
    super();
    this.uniforms = makeUniforms(o);

    const baseMat = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: this.uniforms });
    const baseMesh = new THREE.Mesh(baseGeometry(geo), baseMat);
    this.add(baseMesh);

    if (o.length && shells > 0) {
      // Same uniform values, but this material flags itself as the shell pass.
      const shellUniforms = { ...this.uniforms, uIsShell: { value: 1 } };
      const shellMat = new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        uniforms: shellUniforms,
        transparent: true,
        depthWrite: false,
      });
      const shellMesh = new THREE.Mesh(shellGeometry(geo, shells), shellMat);
      shellMesh.frustumCulled = false;
      shellMesh.renderOrder = o.order ?? 1;
      this.add(shellMesh);
    }
  }
}

export function furMesh(geo: THREE.BufferGeometry, shells: number, o: FurOptions) {
  return new FurPart(geo, shells, o);
}
