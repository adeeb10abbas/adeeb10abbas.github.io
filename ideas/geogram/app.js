// World GeoHistoGram 3D
// Regions run west to east, time runs from the deep past (far) to the present (near),
// and height is the metric you pick.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { REGIONS, POLITIES, YEAR_MIN, YEAR_MAX } from './data.js';

// ───────────────────────── helpers ─────────────────────────
const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const isCoarse = matchMedia('(pointer: coarse)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Monotone cubic interpolation (Fritsch–Carlson): smooth, never overshoots.
function monotone(xs, ys) {
  const n = xs.length;
  if (n === 1) return () => ys[0];
  const d = new Array(n - 1), m = new Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] > x) hi = mid; else lo = mid; }
    const h = xs[hi] - xs[lo], t = (x - xs[lo]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h * m[lo] + (-2 * t3 + 3 * t2) * ys[hi] + (t3 - t2) * h * m[hi];
  };
}

function cleanKeys(keys) {
  const out = [];
  for (const k of [...keys].sort((a, b) => a[0] - b[0])) {
    if (out.length && Math.abs(out[out.length - 1][0] - k[0]) < 1e-6) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}

function fmtYear(y) {
  y = Math.round(y);
  if (y < 0) return `${-y} BCE`;
  if (y === 0) return '1 CE';
  return y < 1000 ? `${y} CE` : `${y}`;
}
function fmtSpan(a, b) {
  if (a < 0 && b < 0) return `${-a}–${-b} BCE`;
  if (a < 0) return `${-a} BCE – ${b} CE`;
  return `${a}–${b >= YEAR_MAX ? 'today' : b}`;
}
function fmtVal(m, v) {
  if (v == null) return '—';
  if (m === 'area') return v >= 1 ? `${v.toFixed(1)}M km²` : `${Math.round(v * 1000)}k km²`;
  return v >= 10 ? `${v.toFixed(0)}%` : v >= 1 ? `${v.toFixed(1)}%` : `${v.toFixed(2)}%`;
}

// ───────────────────────── world layout ─────────────────────────
const COL = 12;                 // world units per region column
const NCOL = REGIONS.length;
const WORLD_W = COL * NCOL;
const MAX_H = 26;
const MIN_H = 0.32;
const METRICS = ['gdp', 'pop', 'area', 'flat'];
const MINFO = {
  gdp:  { label: 'GDP share', short: 'GDP', blurb: 'Height is each polity’s share of the world economy.', rank: 'share of world GDP' },
  pop:  { label: 'Population share', short: 'People', blurb: 'Height is each polity’s share of everyone alive at the time.', rank: 'share of world population' },
  area: { label: 'Territory', short: 'Land', blurb: 'Height is the land area each polity ruled.', rank: 'land ruled' },
  flat: { label: 'Original 2D', short: '2D', blurb: 'Flattened into the original GeoHistoGram: where and when, nothing else.', rank: 'land ruled' },
};

// Time to depth. Like the original chart, older centuries are packed tighter.
const Z_ANCH = [[-3500, -293], [-3000, -284], [-2000, -262], [-1000, -232], [-500, -210], [0, -184], [500, -150], [1000, -112], [1500, -66], [1800, -33], [1900, -20], [2000, -4], [2025, 0]];
const ZS = 0.8;
const zOf = monotone(Z_ANCH.map((a) => a[0]), Z_ANCH.map((a) => a[1] * ZS));
const Z_MIN = zOf(YEAR_MIN), Z_MAX = zOf(YEAR_MAX);
function yearOfZ(z) {
  if (z <= Z_MIN) return YEAR_MIN;
  if (z >= Z_MAX) return YEAR_MAX;
  let lo = YEAR_MIN, hi = YEAR_MAX;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (zOf(mid) < z) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const dZdY = (y) => (zOf(y + 0.5) - zOf(y - 0.5));
const fracOfYear = (y) => (zOf(y) - Z_MIN) / (Z_MAX - Z_MIN);
const yearOfFrac = (f) => yearOfZ(Z_MIN + clamp(f, 0, 1) * (Z_MAX - Z_MIN));

// ───────────────────────── data prep ─────────────────────────
const P = POLITIES.map((p, idx) => {
  const q = { ...p, idx };
  [q.start, q.end] = p.years;
  q.col = new THREE.Color(p.color);
  q.val = { gdp: p.gdp, pop: p.pop, area: p.area };
  q.lobes = (p.lobes || [{ years: p.years, x: p.x, lane: p.lane }]).map((l) => {
    const [s, e] = l.years || p.years;
    const keys = cleanKeys(l.x || [[s, l.lane[0], l.lane[1]], [e, l.lane[0], l.lane[1]]]);
    return {
      start: s, end: e, keyYears: keys.map((k) => k[0]),
      x0: monotone(keys.map((k) => k[0]), keys.map((k) => k[1])),
      x1: monotone(keys.map((k) => k[0]), keys.map((k) => k[2])),
    };
  });
  q.env = {}; q.envKeys = {}; q.peakYear = {};
  for (const m of ['gdp', 'pop', 'area']) {
    let keys = (p.vm && p.vm[m]) || p.v;
    if (!keys) {
      const alive = q.end >= YEAR_MAX;
      keys = [[q.start, 0.12], [q.peak, 1], [q.end, alive ? 1 : 0.12]];
    }
    keys = cleanKeys(keys);
    q.envKeys[m] = keys;
    q.env[m] = monotone(keys.map((k) => k[0]), keys.map((k) => k[1]));
    let best = keys[0];
    for (const k of keys) if (k[1] > best[1]) best = k;
    q.peakYear[m] = clamp(best[0], q.start, q.end);
  }
  return q;
});
const BY_ID = Object.fromEntries(P.map((p) => [p.id, p]));
const MAXV = {};
for (const m of ['gdp', 'pop', 'area']) MAXV[m] = Math.max(...P.map((p) => p.val[m] ?? 0));
const HSCALE = { gdp: MAX_H / MAXV.gdp, pop: MAX_H / MAXV.pop, area: MAX_H / MAXV.area };

function valueAt(p, m, y) {
  if (m === 'flat') m = 'area';
  if (y < p.start || y > p.end || p.val[m] == null) return null;
  return p.val[m] * clamp(p.env[m](y), 0, 1);
}
function heightAt(p, m, y) {
  if (m === 'flat') return 0.42 + (p.idx % 6) * 0.07;
  if (p.val[m] == null) return MIN_H;
  return Math.max(MIN_H, HSCALE[m] * p.val[m] * clamp(p.env[m](y), 0, 1));
}

// ───────────────────────── renderer ─────────────────────────
const host = $('#stage');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  if (!renderer.getContext()) throw new Error('no context');
} catch (e) {
  $('#fallback').hidden = false;
  throw e;
}
const DPR = Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 1.75);
renderer.setPixelRatio(DPR);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
host.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
labelRenderer.domElement.className = 'labels';
host.appendChild(labelRenderer.domElement);

const FOG = new THREE.Color('#0b080b');
const scene = new THREE.Scene();
scene.background = FOG.clone();

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 3000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 8;
controls.maxDistance = 520;
controls.screenSpacePanning = false;
controls.zoomSpeed = 0.9;
controls.rotateSpeed = 0.6;

const rt = new THREE.WebGLRenderTarget(innerWidth * DPR, innerHeight * DPR, { type: THREE.HalfFloatType, samples: isCoarse ? 0 : 4 });
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(DPR);
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.45, 0.78);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// Shared uniforms
const U = {
  uTime: { value: 0 },
  uScanZ: { value: 0 },
  uFogColor: { value: FOG },
  uFogDensity: { value: 0.0036 },
  uMaxH: { value: MAX_H },
  uLight: { value: new THREE.Vector3(-0.45, 0.8, 0.4).normalize() },
  uFlat: { value: 0 },
};

// ───────────────────────── polity meshes ─────────────────────────
const VERT = /* glsl */`
  attribute float aYear;
  attribute float aProf;
  varying vec3 vWorld;
  varying float vYear;
  varying float vProf;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vYear = aYear;
    vProf = aProf;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const FRAG = /* glsl */`
  uniform vec3 uColor;
  uniform float uHover;
  uniform float uDim;
  uniform float uTime;
  uniform float uScanZ;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uMaxH;
  uniform vec3 uLight;
  uniform float uFlat;
  varying vec3 vWorld;
  varying float vYear;
  varying float vProf;

  void main() {
    vec3 cr = cross(dFdx(vWorld), dFdy(vWorld));
    float cl = length(cr);
    vec3 N = cl > 1e-10 ? cr / cl : vec3(0.0, 1.0, 0.0);
    vec3 V = normalize(cameraPosition - vWorld);
    if (dot(N, V) < 0.0) N = -N;
    float diff = max(dot(N, uLight), 0.0);
    float hemi = 0.5 + 0.5 * N.y;
    float hn = clamp(vWorld.y / uMaxH, 0.0, 1.0);

    vec3 base = uColor;
    // dark, glossy body
    vec3 col = base * (0.02 + 0.2 * diff + 0.05 * hemi);
    vec3 H = normalize(uLight + V);
    col += mix(base, vec3(1.0), 0.5) * pow(max(dot(N, H), 0.0), 40.0) * 0.25;
    // heat rises: taller ground glows hotter
    col += base * 0.28 * pow(hn, 1.6);
    // molten crest along each ridge
    float crest = pow(vProf, 40.0);
    col += mix(base, vec3(1.0, 0.92, 0.8), 0.45) * crest * (0.35 + 2.2 * hn);
    // rim light for silhouettes
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.5);
    col += base * rim * 0.42;
    // century contour lines glow like filaments
    float yc = vYear / 100.0;
    float w = max(fwidth(yc), 1e-4);
    float line = 1.0 - smoothstep(0.0, w * 1.3, abs(fract(yc + 0.5) - 0.5));
    col += mix(base, vec3(1.0, 0.9, 0.8), 0.25) * line * (0.3 + 1.4 * hn) * vProf;
    // faint height contours, like a topo map
    float hc = vWorld.y / 2.0;
    float hw = max(fwidth(hc), 1e-4);
    float hline = 1.0 - smoothstep(0.0, hw * 1.2, abs(fract(hc + 0.5) - 0.5));
    col += base * hline * 0.09 * step(0.4, vWorld.y);
    // flattened into the original chart: lift the colours like printed ink
    col += base * uFlat * (0.32 + 0.25 * vProf);
    // the time scanner
    float sd = abs(vWorld.z - uScanZ);
    col += vec3(1.0, 0.82, 0.55) * (1.0 - smoothstep(0.0, 0.6, sd)) * 2.2;
    col += vec3(1.0, 0.5, 0.2) * exp(-sd * 0.45) * 0.22;
    // hover + focus
    col *= 1.0 + uHover * 0.75;
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(lum) * 0.09 + base * 0.015, uDim * 0.92);
    // fog
    float d = length(cameraPosition - vWorld);
    float f = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
    col = mix(col, uFogColor, clamp(f, 0.0, 1.0));
    col = clamp(col, 0.0, 6.0);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const prof = (u) => Math.pow(Math.sin(Math.PI * u), 0.72);

function sampleYears(p, lobe, step) {
  const s = new Set([lobe.start, lobe.end]);
  const extra = [...lobe.keyYears, ...p.envKeys.gdp.map((k) => k[0]), ...p.envKeys.pop.map((k) => k[0]), ...p.envKeys.area.map((k) => k[0])];
  for (const y of extra) if (y > lobe.start && y < lobe.end) s.add(y);
  let y = lobe.start;
  while (y < lobe.end) {
    y += step / Math.max(dZdY(y), 1e-4);
    if (y < lobe.end) s.add(y);
  }
  const arr = [...s].sort((a, b) => a - b);
  const out = [arr[0]];
  for (let i = 1; i < arr.length; i++) if (arr[i] - out[out.length - 1] > 0.05) out.push(arr[i]);
  if (out[out.length - 1] !== lobe.end) out.push(lobe.end);
  return out;
}

// Builds a ridge for one lobe: rows over time, columns across the footprint,
// plus a zero-height row at each end so the ridge is closed with a wall.
function buildLobe(p, lobe, step, cols) {
  const ys = sampleYears(p, lobe, step);
  const R = ys.length + 2, C = cols + 1, N = R * C;
  const pos = new Float32Array(N * 3);
  const H = [new Float32Array(N), new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  const aYear = new Float32Array(N), aProf = new Float32Array(N);
  const us = [], pr = [];
  for (let c = 0; c < C; c++) { const u = (1 - Math.cos(Math.PI * c / cols)) / 2; us.push(u); pr.push(prof(u)); }
  for (let r = 0; r < R; r++) {
    const y = ys[clamp(r - 1, 0, ys.length - 1)];
    const cap = r === 0 || r === R - 1;
    let x0 = lobe.x0(y), x1 = lobe.x1(y);
    if (x1 < x0) [x0, x1] = [x1, x0];
    const z = zOf(y);
    const hs = METRICS.map((m) => heightAt(p, m, y));
    for (let c = 0; c < C; c++) {
      const i = r * C + c;
      const k = cap ? 0 : pr[c];
      pos[i * 3] = (x0 + (x1 - x0) * us[c]) * COL;
      pos[i * 3 + 1] = hs[0] * k;
      pos[i * 3 + 2] = z;
      for (let j = 0; j < 4; j++) H[j][i] = hs[j] * k;
      aYear[i] = y; aProf[i] = k;
    }
  }
  const idx = new Uint32Array((R - 1) * cols * 6);
  let o = 0;
  for (let r = 0; r < R - 1; r++) for (let c = 0; c < cols; c++) {
    const a = r * C + c, b = a + 1, d = a + C, e = d + 1;
    idx[o++] = a; idx[o++] = d; idx[o++] = b;
    idx[o++] = b; idx[o++] = d; idx[o++] = e;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aYear', new THREE.BufferAttribute(aYear, 1));
  g.setAttribute('aProf', new THREE.BufferAttribute(aProf, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.H = H;
  g.computeBoundingSphere();
  return g;
}

const terrain = new THREE.Group();
scene.add(terrain);
const pickRoot = new THREE.Group(); // coarse invisible copies used for hover picking
const pickMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const morphables = [];
const pickables = [];

for (const p of P) {
  p.mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uColor: { value: p.col }, uHover: { value: 0 }, uDim: { value: 0 } },
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
  });
  p.meshes = [];
  for (const lobe of p.lobes) {
    const g = buildLobe(p, lobe, 0.55, 22);
    const mesh = new THREE.Mesh(g, p.mat);
    mesh.frustumCulled = false;
    mesh.userData.pid = p.id;
    terrain.add(mesh);
    p.meshes.push(mesh);
    morphables.push(g);
    const pg = buildLobe(p, lobe, 1.6, 8);
    const pm = new THREE.Mesh(pg, pickMat);
    pm.userData.pid = p.id;
    pickRoot.add(pm);
    pickables.push(pm);
    morphables.push(pg);
  }
}
pickRoot.updateMatrixWorld(true);

// Label anchors per metric: the crest at the polity's peak.
for (const p of P) {
  p.anchor = {};
  for (const m of METRICS) {
    let y = m === 'flat' ? (p.start + p.end) / 2 : p.peakYear[m];
    // choose the widest lobe alive at y
    let best = null, bw = -1;
    for (const l of p.lobes) {
      const yy = clamp(y, l.start, l.end);
      const w = Math.abs(l.x1(yy) - l.x0(yy)) - Math.abs(yy - y) * 0.01;
      if (w > bw) { bw = w; best = { l, yy }; }
    }
    const yy = best.yy;
    const xc = (best.l.x0(yy) + best.l.x1(yy)) / 2 * COL;
    p.anchor[m] = new THREE.Vector3(xc, heightAt(p, m, yy) + 0.6, zOf(yy));
  }
  p.labelPos = new THREE.Vector3();
}

// ───────────────────────── floor ─────────────────────────
{
  const len = (Z_MAX - Z_MIN) + 70;
  const g = new THREE.PlaneGeometry(WORLD_W + 70, len, 1, 700);
  g.rotateX(-Math.PI / 2);
  g.translate(WORLD_W / 2, -0.04, (Z_MIN + Z_MAX) / 2 - 5);
  const pos = g.attributes.position;
  const yr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    yr[i] = z < Z_MIN ? YEAR_MIN - (Z_MIN - z) / dZdY(YEAR_MIN) : z > Z_MAX ? YEAR_MAX + (z - Z_MAX) / dZdY(YEAR_MAX) : yearOfZ(z);
  }
  g.setAttribute('aYear', new THREE.BufferAttribute(yr, 1));
  const tints = REGIONS.map((r) => new THREE.Color(r.tint));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uTints: { value: tints }, uCol: { value: COL }, uZMin: { value: Z_MIN }, uZMax: { value: Z_MAX } },
    vertexShader: /* glsl */`
      attribute float aYear;
      varying vec3 vWorld; varying float vYear;
      void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz; vYear = aYear; gl_Position = projectionMatrix * viewMatrix * wp; }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uTints[${NCOL}];
      uniform float uCol, uZMin, uZMax, uScanZ, uFogDensity, uTime;
      uniform vec3 uFogColor;
      varying vec3 vWorld; varying float vYear;
      float aline(float v, float w){ return 1.0 - smoothstep(0.0, w, abs(v)); }
      void main(){
        vec3 c = vec3(0.010, 0.008, 0.012);
        float cx = vWorld.x / uCol;
        float inT = step(uZMin - 0.5, vWorld.z) * step(vWorld.z, uZMax + 0.5);
        float inX = step(0.0, cx) * step(cx, ${NCOL}.0);
        float inside = inT * inX;
        if (inX > 0.5) {
          int i = int(clamp(floor(cx), 0.0, ${NCOL - 1}.0));
          vec3 t = uTints[i];
          float fx = fract(cx);
          float lane = smoothstep(0.0, 0.035, fx) * smoothstep(1.0, 0.965, fx);
          c += t * 0.035 * lane * inT;
          // dashed lane centre, like the original chart
          float dash = step(0.55, fract(vWorld.z / 1.6));
          c += t * 0.22 * aline(fx - 0.5, fwidth(cx) * 1.2) * dash * inT;
          // column edges
          c += t * 0.10 * aline(fx - 0.0, fwidth(cx) * 1.5) * inT + t * 0.10 * aline(fx - 1.0, fwidth(cx) * 1.5) * inT;
        }
        // time lines
        float wy = max(fwidth(vYear), 1e-3);
        float cen = aline(fract(vYear / 100.0 + 0.5) - 0.5, wy / 100.0 * 1.3);
        float mil = aline(fract(vYear / 500.0 + 0.5) - 0.5, wy / 500.0 * 1.6);
        float zero = aline(vYear, wy * 2.0);
        float span = step(-6.0, vWorld.x) * step(vWorld.x, ${WORLD_W}.0 + 6.0) * inT;
        c += vec3(0.85, 0.75, 0.68) * (cen * 0.045 + mil * 0.14 + zero * 0.25) * span;
        // scanner on the floor
        float sd = abs(vWorld.z - uScanZ);
        float sx = step(-3.0, vWorld.x) * step(vWorld.x, ${WORLD_W}.0 + 3.0);
        c += vec3(1.0, 0.6, 0.25) * (exp(-sd * sd * 6.0) * 1.1 + exp(-sd * 0.35) * 0.06) * sx;
        // fog
        float d = length(cameraPosition - vWorld);
        float f = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
        c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(g, mat));
}

// ───────────────────────── sky ─────────────────────────
{
  const g = new THREE.SphereGeometry(1400, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { uFogColor: U.uFogColor },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uFogColor; varying vec3 vDir;
      void main(){
        float h = vDir.y;
        vec3 top = vec3(0.006, 0.006, 0.014);
        vec3 c = mix(uFogColor, top, smoothstep(0.0, 0.45, h));
        // embers of the deep past glowing on the far horizon
        float glow = exp(-abs(h) * 9.0) * smoothstep(0.1, -0.9, vDir.z);
        c += vec3(0.32, 0.09, 0.03) * glow * 0.55;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(g, mat);
  sky.position.set(WORLD_W / 2, 0, (Z_MIN + Z_MAX) / 2);
  scene.add(sky);
}

// ───────────────────────── scanner curtain ─────────────────────────
const curtain = (() => {
  const g = new THREE.PlaneGeometry(WORLD_W + 10, 31, 1, 1);
  g.translate(WORLD_W / 2, 15.5, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: U.uTime, uOpacity: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uOpacity; varying vec2 vUv;
      void main(){
        float edge = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x);
        float a = 0.035 + pow(1.0 - vUv.y, 2.2) * 0.2 + exp(-vUv.y * 50.0) * 0.5 + exp(-(1.0 - vUv.y) * 160.0) * 0.6;
        a += (sin(vUv.y * 140.0 - uTime * 3.0) * 0.5 + 0.5) * 0.012 * (1.0 - vUv.y);
        vec3 c = mix(vec3(1.0, 0.45, 0.15), vec3(1.0, 0.8, 0.5), vUv.y);
        gl_FragColor = vec4(c * a * edge * uOpacity, 1.0);
      }
    `,
  });
  const m = new THREE.Mesh(g, mat);
  m.renderOrder = 10;
  scene.add(m);
  return m;
})();

// ───────────────────────── embers ─────────────────────────
const embers = (() => {
  const n = isCoarse ? 700 : 1500;
  const g = new THREE.BufferGeometry();
  const a = new Float32Array(n * 3), s = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    a[i * 3] = Math.random() * (WORLD_W + 20) - 10;
    a[i * 3 + 1] = Math.random() * 34;
    a[i * 3 + 2] = Z_MIN + Math.random() * (Z_MAX - Z_MIN + 12);
    s[i * 4] = 0.4 + Math.random() * 1.2;        // rise speed
    s[i * 4 + 1] = Math.random() * 6.283;          // phase
    s[i * 4 + 2] = 0.5 + Math.random() * 1.6;      // size
    s[i * 4 + 3] = Math.random();                  // hue
  }
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(s, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uPx: { value: renderer.getPixelRatio() * innerHeight / 2 } },
    vertexShader: /* glsl */`
      attribute vec4 aSeed; uniform float uTime, uPx; varying float vA; varying float vHue;
      void main(){
        vec3 p = position;
        float t = uTime * aSeed.x * 0.55;
        p.y = mod(p.y + t, 34.0);
        p.x += sin(uTime * 0.6 + aSeed.y) * 0.9;
        p.z += cos(uTime * 0.45 + aSeed.y * 1.7) * 0.7;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float flick = 0.55 + 0.45 * sin(uTime * 3.0 + aSeed.y * 9.0);
        vA = smoothstep(0.0, 3.0, p.y) * smoothstep(34.0, 20.0, p.y) * flick * exp(-max(-mv.z - 120.0, 0.0) * 0.008);
        vHue = aSeed.w;
        gl_PointSize = aSeed.z * uPx * 0.035 / max(-mv.z, 1.0) * 6.0;
      }
    `,
    fragmentShader: /* glsl */`
      varying float vA; varying float vHue;
      void main(){
        vec2 q = gl_PointCoord - 0.5; float d = length(q);
        float a = smoothstep(0.5, 0.0, d);
        vec3 c = mix(vec3(1.0, 0.38, 0.08), vec3(1.0, 0.78, 0.35), vHue);
        gl_FragColor = vec4(c * a * vA * 0.9, 1.0);
      }
    `,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return pts;
})();

// ───────────────────────── labels ─────────────────────────
const labels = [];
for (const p of P) {
  const el = document.createElement('button');
  el.className = 'plabel';
  el.type = 'button';
  el.style.setProperty('--c', p.color);
  el.innerHTML = `<span class="n"></span><span class="y"></span>`;
  el.querySelector('.n').textContent = p.name;
  el.querySelector('.y').textContent = fmtSpan(p.start, p.end);
  el.addEventListener('click', (e) => { e.stopPropagation(); select(p.id, true); });
  el.addEventListener('pointerenter', () => setHover(p.id));
  el.addEventListener('pointerleave', () => setHover(null));
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 1);
  scene.add(obj);
  p.label = { obj, el, w: p.name.length * 7.2 + 14, imp: 0 };
  labels.push(p);
}

function addStaticLabel(text, cls, x, y, z) {
  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text;
  const o = new CSS2DObject(el);
  o.position.set(x, y, z);
  scene.add(o);
  return o;
}
REGIONS.forEach((r, i) => {
  const o = addStaticLabel(r.name, 'rlabel', (i + 0.5) * COL, 0.2, Z_MAX + 5);
  o.element.style.setProperty('--c', r.tint);
});
const YEAR_TICKS = [-3000, -2000, -1000, -500, 0, 500, 1000, 1500, 1800, 1900, 2000];
for (const y of YEAR_TICKS) {
  const t = y === 0 ? 'BCE | CE' : fmtYear(y);
  addStaticLabel(t, 'ylabel left', -2.5, 0.2, zOf(y));
  addStaticLabel(t, 'ylabel right', WORLD_W + 2.5, 0.2, zOf(y));
}
const scanLabel = addStaticLabel('', 'scanlabel', -1, 31.6, 0);

// ───────────────────────── state ─────────────────────────
const state = {
  metric: 'gdp',
  weights: [1, 0, 0, 0],
  morph: null,
  scanYear: 1,
  playing: false,
  follow: false,
  hover: null,
  selected: null,
  topdown: false,
  camTween: null,
  needsLabelSort: true,
  vs: { x: 0, y: 0 },
};

// Screen space the HUD covers, so the camera can centre things in what is left.
const isNarrow = () => innerWidth <= 860;
function safeInsets() {
  const card = $('#card');
  const cardOpen = !card.hidden;
  if (isNarrow()) {
    if (innerHeight <= 560) return { top: 50, bottom: 96, left: 0, right: 0 };
    return { top: 150, bottom: cardOpen ? card.offsetHeight + 120 : 104, left: 0, right: 0 };
  }
  return { top: 70, bottom: 104, left: cardOpen ? 372 : 0, right: 190 };
}

function setWeightsGeometry(w) {
  U.uFlat.value = w[3];
  for (const g of morphables) {
    const pos = g.attributes.position.array, H = g.userData.H, n = H[0].length;
    for (let i = 0; i < n; i++) pos[i * 3 + 1] = w[0] * H[0][i] + w[1] * H[1][i] + w[2] * H[2][i] + w[3] * H[3][i];
    g.attributes.position.needsUpdate = true;
  }
  updateLabelAnchors();
}

// Polities alive at the scanner year get their label on the scanner; the rest sit on their peak.
function liveLobeAt(p, y) {
  let best = null, bw = -1;
  for (const l of p.lobes) {
    if (y < l.start || y > l.end) continue;
    const w = Math.abs(l.x1(y) - l.x0(y));
    if (w > bw) { bw = w; best = l; }
  }
  return best;
}
function updateLabelAnchors() {
  const w = state.weights, y = state.scanYear;
  for (const p of P) {
    const l = liveLobeAt(p, y);
    p.live = !!l;
    if (l) {
      let h = 0;
      METRICS.forEach((m, j) => { if (w[j]) h += w[j] * heightAt(p, m, y); });
      p.labelPos.set((l.x0(y) + l.x1(y)) / 2 * COL, h + 0.6, zOf(y));
    } else {
      p.labelPos.set(0, 0, 0);
      METRICS.forEach((m, j) => { if (w[j]) p.labelPos.addScaledVector(p.anchor[m], w[j]); });
    }
    p.label.obj.position.copy(p.labelPos);
  }
  state.needsLabelSort = true;
}

function setMetric(m, { instant = false } = {}) {
  if (!METRICS.includes(m)) return;
  const prev = state.metric;
  state.metric = m;
  const target = METRICS.map((x) => (x === m ? 1 : 0));
  if (instant || reduceMotion) {
    state.weights = target; setWeightsGeometry(target); finishMorph();
  } else {
    state.morph = { from: [...state.weights], to: target, t0: performance.now(), dur: 1100 };
  }
  document.querySelectorAll('#metricSeg button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
  $('#blurb').textContent = MINFO[m].blurb;
  for (const p of P) {
    const mm = m === 'flat' ? 'area' : m;
    p.label.imp = m === 'flat' ? (p.end - p.start) / 100 + (p.val.area ?? 0) : (p.val[mm] ?? 0) * HSCALE[mm];
  }
  state.needsLabelSort = true;
  if (m === 'flat' && !state.topdown) setTopdown(true);
  if (m !== 'flat' && state.topdown && prev === 'flat') setTopdown(false);
  updateRank();
  drawStream();
  if (state.selected) renderCard(BY_ID[state.selected]);
  writeHash();
}
function finishMorph() {
  for (const g of morphables) g.computeBoundingSphere();
}

// ───────────────────────── camera ─────────────────────────
// Default view: from the south-west corner, so time runs left to right like the timeline bar
// and the low ridges of the Americas sit in front of the tall Asian ones.
function fitOverview() {
  const a = camera.aspect;
  if (a < 0.9) {
    // portrait: look up the time axis from the present
    const k = a < 0.6 ? 1.45 : 1.12;
    return { pos: new THREE.Vector3(WORLD_W * 0.5 - 14, 196 * k, 100 * k), target: new THREE.Vector3(WORLD_W * 0.5, 0, -100) };
  }
  const k = a < 1.3 ? 1.22 : 1;
  const target = new THREE.Vector3(60, 6, -72);
  const off = new THREE.Vector3(-100, 86, 168).multiplyScalar(k);
  return { pos: target.clone().add(off), target };
}
function topdownView() {
  const land = camera.aspect >= 1;
  const L = (Z_MAX - Z_MIN) + 18, W = WORLD_W + 16;
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const ins = safeInsets();
  const fw = Math.max(0.3, (innerWidth - ins.left - ins.right) / innerWidth);
  const fh = Math.max(0.3, (innerHeight - ins.top - ins.bottom) / innerHeight);
  const [sx, sy] = land ? [L, W] : [W, L];   // world extent across, and up, the screen
  const d = Math.max(sy / 2 / (t * fh), sx / 2 / (t * camera.aspect * fw)) * 1.04;
  const cz = (Z_MIN + Z_MAX) / 2 + 3;
  const target = new THREE.Vector3(WORLD_W / 2, 0, cz);
  // wide screens: past on the left, present on the right; tall screens: present at the bottom
  const pos = land ? new THREE.Vector3(WORLD_W / 2 - 0.6, d, cz) : new THREE.Vector3(WORLD_W / 2, d, cz + 0.6);
  return { pos, target };
}
function flyTo(view, dur = 1500) {
  if (reduceMotion) dur = 1;
  state.camTween = { p0: camera.position.clone(), t0v: controls.target.clone(), p1: view.pos.clone(), t1: view.target.clone(), s: performance.now(), dur };
}
controls.addEventListener('start', () => { state.camTween = null; });

function setTopdown(on) {
  state.topdown = on;
  $('#btnTop').classList.toggle('on', on);
  if (on) {
    controls.maxPolarAngle = Math.PI * 0.485;
    flyTo(topdownView(), 1600);
    if (state.metric !== 'flat') setMetric('flat');
  } else {
    flyTo(fitOverview(), 1600);
  }
}

function flyToPolity(p) {
  const m = state.metric;
  const a = p.anchor[m].clone();
  const h = heightAt(p, m === 'flat' ? 'area' : m, m === 'flat' ? p.peakYear.area : p.peakYear[m]);
  const target = new THREE.Vector3(a.x, Math.min(h * 0.45, 10), a.z);
  let w = 0;
  for (const l of p.lobes) { const y = clamp((p.start + p.end) / 2, l.start, l.end); w = Math.max(w, Math.abs(l.x1(y) - l.x0(y)) * COL); }
  const span = Math.abs(zOf(p.end) - zOf(p.start));
  let dist = clamp(40 + h * 1.9 + Math.max(w, span) * 0.7, 62, 190);
  // on narrow screens, back off until the polity's width fits
  const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
  dist = Math.max(dist, Math.min(340, (w * 0.6 + 6) / Math.tan(hfov / 2)));
  const dir = camera.position.clone().sub(controls.target);
  dir.y = 0;
  if (dir.lengthSq() < 1e-3) dir.set(0, 0, 1);
  dir.normalize();
  const elev = state.topdown ? 1.25 : 0.78;
  const pos = target.clone().add(dir.multiplyScalar(Math.cos(elev) * dist)).add(new THREE.Vector3(0, Math.sin(elev) * dist, 0));
  flyTo({ pos, target }, 1400);
}

// ───────────────────────── scanner / time ─────────────────────────
function setScanYear(y, { fromUser = false } = {}) {
  y = clamp(y, YEAR_MIN, YEAR_MAX);
  const z0 = zOf(state.scanYear);
  state.scanYear = y;
  const z = zOf(y);
  U.uScanZ.value = z;
  curtain.position.z = z;
  scanLabel.position.z = z;
  scanLabel.element.textContent = fmtYear(y);
  updateLabelAnchors();
  if (state.follow && !state.topdown) {
    const dz = z - z0;
    camera.position.z += dz;
    controls.target.z += dz;
  }
  const f = fracOfYear(y);
  $('#cursor').style.left = `${f * 100}%`;
  $('#bigYear').textContent = fmtYear(y);
  $('#track').setAttribute('aria-valuenow', String(Math.round(y)));
  $('#track').setAttribute('aria-valuetext', fmtYear(y));
  updateRank();
  if (fromUser) writeHash();
}

function updateRank() {
  const m = state.metric === 'flat' ? 'area' : state.metric;
  const y = state.scanYear;
  const rows = [];
  for (const p of P) { const v = valueAt(p, m, y); if (v != null && v > 0) rows.push([p, v]); }
  rows.sort((a, b) => b[1] - a[1]);
  const top = rows.slice(0, isCoarse ? 5 : 8);
  $('#rankYear').textContent = fmtYear(y);
  $('#rankWhat').textContent = MINFO[state.metric].rank;
  const max = top.length ? top[0][1] : 1;
  const ol = $('#rankList');
  ol.innerHTML = '';
  for (const [p, v] of top) {
    const li = document.createElement('li');
    li.innerHTML = `<button type="button"><span class="dot"></span><span class="nm"></span><span class="v"></span><span class="bar"><i></i></span></button>`;
    li.style.setProperty('--c', p.color);
    li.querySelector('.nm').textContent = p.name;
    li.querySelector('.v').textContent = fmtVal(m, v);
    li.querySelector('.bar i').style.width = `${(v / max) * 100}%`;
    li.classList.toggle('sel', p.id === state.selected);
    li.querySelector('button').addEventListener('click', () => select(p.id, true));
    li.querySelector('button').addEventListener('pointerenter', () => setHover(p.id));
    li.querySelector('button').addEventListener('pointerleave', () => setHover(null));
    ol.appendChild(li);
  }
  if (!top.length) ol.innerHTML = `<li class="empty">No states with data here.</li>`;
}

// Stacked "stream" of all polities over time, drawn behind the timeline.
function drawStream() {
  const cv = $('#stream');
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const m = state.metric === 'flat' ? 'area' : state.metric;
  const step = 2, n = Math.ceil(w / step);
  const order = [...P].sort((a, b) => (a.anchor.flat.x - b.anchor.flat.x));
  const cols = [];
  let maxT = 0;
  for (let i = 0; i < n; i++) {
    const y = yearOfFrac((i + 0.5) / n);
    let tot = 0; const vs = [];
    for (const p of order) { const v = valueAt(p, m, y); if (v) { vs.push([p, v]); tot += v; } }
    cols.push(vs); maxT = Math.max(maxT, tot);
  }
  for (let i = 0; i < n; i++) {
    let yb = h;
    for (const [p, v] of cols[i]) {
      const hh = (v / maxT) * (h - 2);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = state.selected && state.selected !== p.id ? 0.25 : 0.85;
      ctx.fillRect(i * step, yb - hh, step + 0.5, hh);
      yb -= hh;
    }
  }
  ctx.globalAlpha = 1;
}

// ───────────────────────── hover / select ─────────────────────────
function setHover(id) {
  if (state.hover === id) return;
  state.hover = id;
  renderer.domElement.style.cursor = id ? 'pointer' : '';
  if (!id) hideTip();
}

function select(id, fly = false) {
  state.selected = id;
  const p = id ? BY_ID[id] : null;
  if (p) { renderCard(p); $('#card').hidden = false; if (fly) flyToPolity(p); }
  else $('#card').hidden = true;
  document.body.classList.toggle('has-sel', !!p);
  updateRank();
  drawStream();
  writeHash();
}

function lineage(p) {
  if (!p.line) return [null, null];
  const L = P.filter((q) => q.line === p.line).sort((a, b) => a.start - b.start || a.end - b.end);
  const i = L.indexOf(p);
  return [L[i - 1] || null, L[i + 1] || null];
}

function renderCard(p) {
  const c = $('#card');
  c.style.setProperty('--c', p.color);
  c.querySelector('.cname').textContent = p.name;
  c.querySelector('.cmeta').textContent = `${p.kind[0].toUpperCase()}${p.kind.slice(1)} · ${fmtSpan(p.start, p.end)} · ${p.region || ''}`;
  c.querySelector('.cnote').textContent = p.note || '';
  const stats = c.querySelector('.cstats');
  stats.innerHTML = '';
  for (const m of ['gdp', 'pop', 'area']) {
    const v = p.val[m];
    const d = document.createElement('div');
    d.className = 'stat' + (m === (state.metric === 'flat' ? 'area' : state.metric) ? ' cur' : '');
    d.innerHTML = `<span class="k"></span><span class="v"></span><span class="bar"><i></i></span><span class="when"></span>`;
    d.querySelector('.k').textContent = MINFO[m].label;
    d.querySelector('.v').textContent = v == null ? 'n/a' : fmtVal(m, v);
    d.querySelector('.bar i').style.width = v == null ? '0' : `${Math.max(2, (v / MAXV[m]) * 100)}%`;
    d.querySelector('.when').textContent = v == null ? 'not a state' : `peak c. ${fmtYear(p.peakYear[m])}`;
    stats.appendChild(d);
  }
  const est = p.start < 1 || p.kind === 'civilization' || p.kind === 'culture';
  c.querySelector('.cest').hidden = !est;
  const [a, b] = lineage(p);
  const lin = c.querySelector('.clineage');
  lin.innerHTML = '';
  if (a || b) {
    if (a) { const x = document.createElement('button'); x.type = 'button'; x.textContent = `← ${a.name}`; x.onclick = () => select(a.id, true); lin.appendChild(x); }
    if (b) { const x = document.createElement('button'); x.type = 'button'; x.textContent = `${b.name} →`; x.onclick = () => select(b.id, true); lin.appendChild(x); }
  }
}

const tip = $('#tip');
function showTip(p, y, cx, cy) {
  const m = state.metric === 'flat' ? 'area' : state.metric;
  const v = valueAt(p, m, y);
  tip.style.setProperty('--c', p.color);
  tip.querySelector('.tn').textContent = p.name;
  tip.querySelector('.tv').textContent = v == null ? fmtSpan(p.start, p.end) : `${fmtYear(y)}: ${fmtVal(m, v)} ${m === 'area' ? '' : MINFO[m].rank.replace('share of ', 'of ')}`;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.transform = `translate(${Math.min(cx + 16, innerWidth - r.width - 8)}px, ${Math.max(8, cy - r.height - 12)}px)`;
}
function hideTip() { tip.hidden = true; }

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let pointer = null, pickPending = false, downAt = null;
renderer.domElement.addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (!isCoarse) pickPending = true;
});
renderer.domElement.addEventListener('pointerleave', () => { pointer = null; setHover(null); });
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  downAt = null;
  if (moved > 6) return;
  const hit = pick(e.clientX, e.clientY);
  select(hit ? hit.pid : null, !!hit);
});
function pick(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(pickables, false);
  if (!hits.length) return null;
  return { pid: hits[0].object.userData.pid, point: hits[0].point };
}

// ───────────────────────── label layout ─────────────────────────
let sorted = [];
const tmpV = new THREE.Vector3();
function layoutLabels() {
  if (state.needsLabelSort) { sorted = [...P].sort((a, b) => (b.live - a.live) || (b.label.imp - a.label.imp)); state.needsLabelSort = false; }
  const W = innerWidth, H = innerHeight;
  const placed = [];
  const order = [...sorted];
  const bump = (id) => { const i = order.findIndex((p) => p.id === id); if (i > 0) order.unshift(order.splice(i, 1)[0]); };
  if (state.hover) bump(state.hover);
  if (state.selected) bump(state.selected);
  const camPos = camera.position;
  const reserved = isCoarse ? [] : [$('#rank').getBoundingClientRect(), $('#card').hidden ? null : $('#card').getBoundingClientRect()].filter(Boolean);
  let shown = 0;
  const cap = isCoarse ? 16 : 30;
  for (const p of order) {
    const L = p.label;
    const special = p.id === state.hover || p.id === state.selected;
    tmpV.copy(p.labelPos).project(camera);
    let visible = tmpV.z < 1 && Math.abs(tmpV.x) < 1.05 && Math.abs(tmpV.y) < 1.05;
    let alpha = 1;
    if (visible && !state.topdown) {
      const d = camPos.distanceTo(p.labelPos);
      const near = 60 + L.imp * 4 + (p.live ? 90 : 0);
      alpha = clamp(1 - (d - near) / 90, p.live ? 0.55 : 0, 1);
      if (alpha < 0.08 && !special) visible = false;
    }
    if (visible && state.selected && !special) alpha *= 0.35;
    if (visible) {
      const sx = (tmpV.x * 0.5 + 0.5) * W, sy = (-tmpV.y * 0.5 + 0.5) * H;
      const r = { x0: sx - L.w / 2, x1: sx + L.w / 2, y0: sy - 30, y1: sy };
      if (!special) {
        if (shown >= cap) visible = false;
        for (const q of placed) if (r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0) { visible = false; break; }
        if (visible) for (const q of reserved) if (r.x0 < q.right && r.x1 > q.left && r.y0 < q.bottom && r.y1 > q.top) { visible = false; break; }
      }
      if (visible) { placed.push(r); shown++; }
    }
    L.obj.visible = visible;
    if (visible) {
      L.el.style.opacity = alpha.toFixed(2);
      L.el.classList.toggle('hot', special);
    }
  }
}

// ───────────────────────── UI wiring ─────────────────────────
document.querySelectorAll('#metricSeg button').forEach((b) => b.addEventListener('click', () => setMetric(b.dataset.m)));
$('#btnOverview').addEventListener('click', () => { if (state.metric === 'flat') setMetric('gdp'); state.topdown = false; $('#btnTop').classList.remove('on'); flyTo(fitOverview()); });
$('#btnTop').addEventListener('click', () => setTopdown(!state.topdown));
$('#btnFollow').addEventListener('click', () => { state.follow = !state.follow; $('#btnFollow').classList.toggle('on', state.follow); $('#btnFollow').setAttribute('aria-pressed', String(state.follow)); });
$('#btnAbout').addEventListener('click', () => { $('#about').hidden = false; });
$('#about').addEventListener('click', (e) => { if (e.target.id === 'about' || e.target.closest('.close')) $('#about').hidden = true; });
$('#card .x').addEventListener('click', () => select(null));
$('#card .cfly').addEventListener('click', () => state.selected && flyToPolity(BY_ID[state.selected]));
$('#rankToggle').addEventListener('click', () => document.body.classList.toggle('rank-open'));

const playBtn = $('#play');
function setPlaying(on) {
  state.playing = on;
  playBtn.classList.toggle('on', on);
  playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play through time');
  if (on && state.scanYear >= YEAR_MAX - 0.5) setScanYear(YEAR_MIN);
}
playBtn.addEventListener('click', () => setPlaying(!state.playing));

const track = $('#track');
function scrubFromEvent(e) {
  const r = track.getBoundingClientRect();
  setScanYear(yearOfFrac((e.clientX - r.left) / r.width), { fromUser: true });
}
track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); setPlaying(false); scrubFromEvent(e); track.classList.add('drag'); });
track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) scrubFromEvent(e); });
track.addEventListener('pointerup', () => track.classList.remove('drag'));
track.addEventListener('keydown', (e) => {
  const f = fracOfYear(state.scanYear);
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault(); e.stopPropagation();
    setScanYear(yearOfFrac(f + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.05 : 0.01)), { fromUser: true });
  }
});
{
  const ticks = $('#ticks');
  for (const y of [-3000, -2000, -1000, 0, 500, 1000, 1500, 1800, 1900, 2000]) {
    const s = document.createElement('span');
    s.style.left = `${fracOfYear(y) * 100}%`;
    s.textContent = y === 0 ? '1 CE' : y < 0 ? `${-y} BCE` : String(y);
    if ([-2000, 500, 1900].includes(y)) s.className = 'minor';
    ticks.appendChild(s);
  }
}

addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea')) return;
  if (e.key === 'Escape') { if (!$('#about').hidden) $('#about').hidden = true; else select(null); }
  else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); setPlaying(!state.playing); }
  else if (['1', '2', '3', '4'].includes(e.key)) setMetric(METRICS[+e.key - 1]);
  else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target === document.body) {
    setScanYear(yearOfFrac(fracOfYear(state.scanYear) + (e.key === 'ArrowRight' ? 1 : -1) * 0.01), { fromUser: true });
  }
});

// URL hash: #gdp/1500/mughal
let hashTimer = 0;
function writeHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const h = `#${state.metric}/${Math.round(state.scanYear)}${state.selected ? '/' + state.selected : ''}`;
    if (location.hash !== h) history.replaceState(null, '', h);
  }, 250);
}
function readHash() {
  const [m, y, id] = location.hash.slice(1).split('/');
  return { m: METRICS.includes(m) ? m : null, y: y && !isNaN(+y) ? +y : null, id: id && BY_ID[id] ? id : null };
}

addEventListener('hashchange', () => {
  const h = readHash();
  if (h.m && h.m !== state.metric) setMetric(h.m);
  if (h.y != null && Math.round(h.y) !== Math.round(state.scanYear)) setScanYear(h.y);
  if ((h.id || null) !== state.selected) select(h.id, !!h.id);
});

addEventListener('resize', () => {
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h); composer.setSize(w, h); labelRenderer.setSize(w, h);
  bloom.resolution.set(w, h);
  embers.material.uniforms.uPx.value = renderer.getPixelRatio() * h / 2;
  drawStream();
});

// ───────────────────────── loop ─────────────────────────
const clock = new THREE.Clock();
let frame = 0;
function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  U.uTime.value += dt;
  frame++;

  if (state.morph) {
    const t = clamp((now - state.morph.t0) / state.morph.dur, 0, 1), e = easeInOut(t);
    state.weights = state.morph.from.map((a, i) => lerp(a, state.morph.to[i], e));
    setWeightsGeometry(state.weights);
    if (t >= 1) { state.morph = null; finishMorph(); }
  }

  if (state.camTween) {
    const c = state.camTween, t = clamp((now - c.s) / c.dur, 0, 1), e = easeInOut(t);
    camera.position.lerpVectors(c.p0, c.p1, e);
    controls.target.lerpVectors(c.t0v, c.t1, e);
    if (t >= 1) state.camTween = null;
  }

  if (state.playing) {
    const f = fracOfYear(state.scanYear) + dt / 48;
    setScanYear(yearOfFrac(f));
    if (f >= 1) setPlaying(false);
  }

  // hover / dim easing
  for (const p of P) {
    const hv = p.id === state.hover ? 1 : 0;
    const dm = state.selected && p.id !== state.selected ? 1 : 0;
    p.mat.uniforms.uHover.value += (hv - p.mat.uniforms.uHover.value) * Math.min(1, dt * 10);
    p.mat.uniforms.uDim.value += (dm - p.mat.uniforms.uDim.value) * Math.min(1, dt * 6);
  }

  // keep the subject centred in the space the HUD leaves free
  {
    const ins = safeInsets();
    const tx = (ins.right - ins.left) / 2, ty = (ins.bottom - ins.top) / 2;
    const k = Math.min(1, dt * 5);
    state.vs.x += (tx - state.vs.x) * k;
    state.vs.y += (ty - state.vs.y) * k;
    if (Math.abs(state.vs.x) + Math.abs(state.vs.y) > 0.5) camera.setViewOffset(innerWidth, innerHeight, state.vs.x, state.vs.y, innerWidth, innerHeight);
    else if (camera.view && camera.view.enabled) camera.clearViewOffset();
  }

  controls.update();

  if (pickPending && pointer && !state.camTween) {
    pickPending = false;
    const hit = pick(pointer.x, pointer.y);
    setHover(hit ? hit.pid : null);
    if (hit) showTip(BY_ID[hit.pid], yearOfZ(hit.point.z), pointer.x, pointer.y);
  }

  if (frame % 2 === 0 || state.camTween || state.morph) layoutLabels();
  composer.render();
  labelRenderer.render(scene, camera);
  requestAnimationFrame(tick);
}

// ───────────────────────── boot ─────────────────────────
const init = readHash();
setMetric(init.m || 'gdp', { instant: true });
setScanYear(init.y ?? 1);
const start = init.m === 'flat' ? topdownView() : fitOverview();
if (init.m === 'flat') { state.topdown = true; $('#btnTop').classList.add('on'); }
if (reduceMotion || init.id) {
  camera.position.copy(start.pos); controls.target.copy(start.target);
} else {
  camera.position.set(-150, 250, Z_MIN - 60);
  controls.target.set(WORLD_W / 2, 0, Z_MIN * 0.6);
  flyTo(start, 3800);
}
controls.update();
if (init.id) select(init.id, true);
document.body.classList.add('ready');
const dropHint = () => document.body.classList.add('hint-off');
setTimeout(dropHint, 11000);
renderer.domElement.addEventListener('pointerdown', dropHint, { once: true });
requestAnimationFrame(tick);
setTimeout(drawStream, 50);
window.__geogram = { state, setMetric, setScanYear, select, flyTo, fitOverview, topdownView, camera, controls, bloom, embers, curtain, composer, renderer, scene, terrain, U, P, valueAt };
