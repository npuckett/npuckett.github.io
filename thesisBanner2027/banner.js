// DF THESIS banner — Winter 2027.
//
// A port of the 2026 p5.js + toxiclibs sketch (npuckett.github.io/thesisBanner)
// with the same look and the same physics: the letter outlines become a chain
// of dots joined by springs to every neighbour within reach, spring strength
// breathes on a sine wave, gravity sits the word on the floor and occasionally
// floats it up, and the pointer shoves the whole structure around.
//
// What's new:
//   - the dots are solid: they collide and never overlap;
//   - it fills its iframe at any width (the 2026 canvas was fixed at 797x200),
//     and the frame's edges are walls: resizing pushes and squeezes the word,
//     which then slowly re-forms to fit once the frame stops changing;
//   - the course title ("Interdisciplinary Thesis 2", Lato Bold like Canvas's
//     headings) is drawn along the bottom as a solid floor: the word lands on
//     the tops of its letters, and past its end on the line it sits on;
//   - no libraries and no font loading (shapes are pre-built in glyphs.js);
//   - it pauses when off-screen and holds still under prefers-reduced-motion.
//
// Keys: R = random gravity kick. T (or ?tune in the URL) = tuning panel.
// Units: CSS pixels, tuned at the 2026 size (120px letters) and scaled by k.

import GLYPHS from "./glyphs.js";

// ---------------------------------------------------------------- tuning
const TEXT = "DF THESIS";
const BANNER_H = 250;               // the front page iframe height (tuning view uses it)
const REF_FONT = 120;              // 2026 FONT_SIZE; every px constant below is at this size

const P = {
  gravity: 0.09,                   // 2026 NORMAL_GRAVITY
  floatMin: -0.04, floatMax: -0.08,
  floatChance: 0.003,
  floatSteps: [40, 90],
  kick: 0.25,                      // R key: random gravity in [-kick, kick] for a second
  springMin: 0.02, springMax: 0.15,
  breathSpeed: 0.035,              // 2026 OSCILLATION_SPEED
  springDistance: 25,              // join every pair of dots closer than this
  iterations: 50,                  // constraint passes per frame (toxiclibs default)
  drag: 0.05,
  dotRadius: 4,                    // 2026 PARTICLE_SIZE
  spacing: 10,                     // dot spacing along the outline (2026 sampleFactor 0.1)
  collide: 1,                      // 1 = dots are solid, 0 = they pass through each other
  mouseRadius: 80,
  mouseForce: 0.6,
  mouseVelMult: 0.08,
  pressRadius: 1.5,                // x mouseRadius: pull-in radius while pressed
  pressForce: 0.8,
  grabRadius: 30,                  // pressed: the nearest dot within this follows the pointer
  ambientForce: 0.02, ambientChance: 0.05,
  homePull: 0,                     // optional: drift each letter back to its place (0 = off, as in 2026)
  lineWidth: 0.3,
  wallSpeed: 12,                   // px/frame: how fast a shrinking edge sweeps in
  reformDelay: 700,                // ms the frame must hold still before the word re-forms
  reformFrames: 240,               // length of the re-form glide (60 = 1 second)
  titleSize: 32,                   // px; meant to match a Canvas page heading
  titleBottom: 6,                  // px between the ground line and the frame's bottom
  groundGap: 0,                    // px between the lowest descender and the ground line
  groundWidth: 2,                  // px; the ground line under the title (0 = none)
  titleColor: "#2d3b45",           // Canvas body text colour
};
const DEFAULTS = structuredClone(P);

// ---------------------------------------------------------------- setup
const stage = document.getElementById("stage");
const canvas = document.createElement("canvas");
stage.appendChild(canvas);
const ctx = canvas.getContext("2d");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let W = 0, H = 0, k = 1;
let n = 0;                          // particle count
let x, y, px, py, fx, fy, glyph;    // particle state (typed arrays)
let homeX, homeY;                   // initial positions (for the optional home pull)
let sA, sB, sRest;                  // springs
let glyphCount = 0;

function sampleText() {
  const upm = GLYPHS.unitsPerEm;
  const adv = GLYPHS.advance;
  // fit: 2026 proportions (120px letters in a 200px banner), shrunk to fit narrow frames
  const naturalW = TEXT.length * adv / upm;          // text width per 1px of font size
  const size = Math.min(REF_FONT * T.top / 200, (W * 0.92) / naturalW);
  const kk = size / REF_FONT;
  const s = size / upm;

  const contours = [];                               // [{pts, g}]
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let g = 0;
  [...TEXT].forEach((ch, i) => {
    const cs = GLYPHS.glyphs[ch];
    if (!cs) return;
    for (const c of cs) {
      const pts = c.map(([gx, gy]) => [i * adv * s + gx * s, -gy * s]);
      for (const [a, b] of pts) { minX = Math.min(minX, a); maxX = Math.max(maxX, a); minY = Math.min(minY, b); maxY = Math.max(maxY, b); }
      contours.push({ pts, g });
    }
    g++;
  });
  glyphCount = g;
  const ox = W / 2 - (minX + maxX) / 2, oy = T.top / 2 - (minY + maxY) / 2;

  // walk each outline and drop a dot every `spacing` px (evenly, closed loop)
  const out = [];
  const step = P.spacing * kk;
  for (const { pts, g } of contours) {
    const m = pts.length, cum = [0];
    for (let i = 1; i <= m; i++) {
      const [a1, b1] = pts[i - 1], [a2, b2] = pts[i % m];
      cum.push(cum[i - 1] + Math.hypot(a2 - a1, b2 - b1));
    }
    const L = cum[m], count = Math.max(3, Math.round(L / step));
    let seg = 0;
    for (let j = 0; j < count; j++) {
      const d = (j * L) / count;
      while (cum[seg + 1] < d) seg++;
      const t = (d - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      const [a1, b1] = pts[seg], [a2, b2] = pts[(seg + 1) % m];
      out.push([ox + a1 + (a2 - a1) * t, oy + b1 + (b2 - b1) * t, g]);
    }
  }
  return { pts: out, k: kk };
}

// match the canvas to the frame; returns false if the frame has no real size yet
function sizeCanvas() {
  const r = stage.getBoundingClientRect();
  W = Math.max(1, Math.round(r.width));
  H = Math.max(1, Math.round(r.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  layoutTitle(dpr);
  return W > 40 && H > 40;
}

// ---------------------------------------------------------------- title floor
// The title is drawn once into its own layer and turned into a distance field
// (distance from each pixel to the nearest pixel of ink), so any dot can be
// pushed straight out of the letters: it lands on tops, slides off the dot of
// an i, and can drop into the gaps between words.
const TITLE = GLYPHS.title;
const titlePath = new Path2D(TITLE.path);
const T = { s: 1, ground: 0, base: 0, top: 0, layer: null, gy0: 0, gw: 0, gh: 0, dist: null, colTop: null };

function layoutTitle(dpr = Math.min(window.devicePixelRatio || 1, 2)) {
  let size = P.titleSize;
  const inkW = TITLE.xMax / TITLE.unitsPerEm;          // ink width per 1px of font size
  if (inkW * size > W - 4) size = Math.max(8, (W - 4) / inkW);
  const s = size / TITLE.unitsPerEm;
  T.s = s;
  T.ground = H - P.titleBottom - P.groundWidth;        // top of the ground line
  T.base = T.ground - P.groundGap + TITLE.yMin * s;    // baseline (yMin is the descender, negative)
  T.top = T.base - TITLE.yMax * s;                     // top of the tallest letter

  // visible layer
  const L = T.layer || (T.layer = document.createElement("canvas"));
  L.width = Math.round(W * dpr); L.height = Math.round(H * dpr);
  const lc = L.getContext("2d");
  lc.setTransform(dpr * s, 0, 0, -dpr * s, 0, dpr * T.base);
  lc.fillStyle = P.titleColor;
  lc.fill(titlePath);
  if (P.groundWidth > 0) {                             // the ground: full width, under the title
    lc.setTransform(dpr, 0, 0, dpr, 0, 0);
    lc.fillRect(0, T.ground, W, P.groundWidth);
  }

  // collision mask at 1px, covering the title band plus room for a dot above it
  const gy0 = Math.max(0, Math.floor(T.top - 16)), gy1 = Math.min(H, Math.ceil(T.ground));
  const gw = W, gh = Math.max(1, gy1 - gy0);
  const mc = document.createElement("canvas");
  mc.width = gw; mc.height = gh;
  const m = mc.getContext("2d", { willReadFrequently: true });
  m.setTransform(s, 0, 0, -s, 0, T.base - gy0);
  m.fill(titlePath);
  const alpha = m.getImageData(0, 0, gw, gh).data;
  const solid = new Uint8Array(gw * gh);
  const colTop = new Float32Array(gw).fill(Infinity);
  for (let yy = 0; yy < gh; yy++)
    for (let xx = 0; xx < gw; xx++)
      if (alpha[(yy * gw + xx) * 4 + 3] >= 128) {
        solid[yy * gw + xx] = 1;
        if (colTop[xx] === Infinity) colTop[xx] = gy0 + yy;
      }
  T.gy0 = gy0; T.gw = gw; T.gh = gh; T.colTop = colTop; T.solid = solid;
  T.dist = distanceField(solid, gw, gh);
}

// exact Euclidean distance transform (Felzenszwalb & Huttenlocher), in pixels
function distanceField(solid, w, h) {
  const INF = 1e20, f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = solid[i] ? 0 : INF;
  const pass = (len, get, set) => {
    for (let q = 0; q < len; q++) f[q] = get(q);
    let kk = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let sct;
      while ((sct = ((f[q] + q * q) - (f[v[kk]] + v[kk] * v[kk])) / (2 * q - 2 * v[kk])) <= z[kk]) kk--;
      kk++; v[kk] = q; z[kk] = sct; z[kk + 1] = INF;
    }
    kk = 0;
    for (let q = 0; q < len; q++) { while (z[kk + 1] < q) kk++; d[q] = (q - v[kk]) * (q - v[kk]) + f[v[kk]]; }
    for (let q = 0; q < len; q++) set(q, d[q]);
  };
  for (let xx = 0; xx < w; xx++) pass(h, (q) => g[q * w + xx], (q, val) => { g[q * w + xx] = val; });
  for (let yy = 0; yy < h; yy++) pass(w, (q) => g[yy * w + q], (q, val) => { g[yy * w + q] = val; });
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(g[i]);
  return out;
}

// distance (px) from a point to the title's ink, bilinear between pixel centres
function titleDist(ax, ay) {
  const fx0 = ax - 0.5, fy0 = ay - T.gy0 - 0.5;
  const ix = Math.max(0, Math.min(T.gw - 2, Math.floor(fx0)));
  const iy = Math.max(0, Math.min(T.gh - 2, Math.floor(fy0)));
  const tx = Math.max(0, Math.min(1, fx0 - ix)), ty = Math.max(0, Math.min(1, fy0 - iy));
  const D = T.dist, w = T.gw, i = iy * w + ix;
  const a = D[i] + (D[i + 1] - D[i]) * tx, b = D[i + w] + (D[i + w + 1] - D[i + w]) * tx;
  return a + (b - a) * ty - 0.5;                       // -0.5: from pixel centre to ink edge
}

function titleCollide() {
  if (!T.dist || T.gh < 2) return;
  const r = P.dotRadius * k, y0 = T.gy0, y1 = T.gy0 + T.gh;
  for (let i = 0; i < n; i++) {
    if (y[i] + r < y0 || y[i] > y1 || x[i] < 0 || x[i] >= T.gw) continue;
    const cx = Math.floor(x[i]), cy = Math.floor(y[i] - y0);
    if (cy >= 0 && cy < T.gh && T.solid[cy * T.gw + cx]) {
      // centre is inside a letter (only after a hard crush): lift it out the top
      y[i] = T.colTop[cx] - r;
      continue;
    }
    const d = titleDist(x[i], y[i]);
    if (d >= r) continue;
    let gx = titleDist(x[i] + 1, y[i]) - titleDist(x[i] - 1, y[i]);
    let gy = titleDist(x[i], y[i] + 1) - titleDist(x[i], y[i] - 1);
    const len = Math.hypot(gx, gy);
    if (len < 1e-6) { gx = 0; gy = -1; } else { gx /= len; gy /= len; }
    x[i] += gx * (r - d); y[i] += gy * (r - d);
  }
}

// lay the word out fresh at the current size (first load, Restart, layout sliders)
let built = false;
function build() {
  built = sizeCanvas();
  wallW = W; wallH = H;
  reform = null;

  const { pts, k: kNew } = sampleText();
  k = kNew;
  n = pts.length;
  x = new Float64Array(n); y = new Float64Array(n);
  px = new Float64Array(n); py = new Float64Array(n);
  fx = new Float64Array(n); fy = new Float64Array(n);
  homeX = new Float64Array(n); homeY = new Float64Array(n);
  glyph = new Int32Array(n);
  pts.forEach(([a, b, g], i) => { x[i] = px[i] = homeX[i] = a; y[i] = py[i] = homeY[i] = b; glyph[i] = g; });

  // springs: every pair closer than springDistance (as in 2026), found via grid buckets
  const reach = P.springDistance * k;
  const A = [], B = [], R = [];
  const grid = bucket(reach);
  for (let i = 0; i < n; i++) {
    forNeighbours(grid, reach, x[i], y[i], (j) => {
      if (j <= i) return;
      const d = Math.hypot(x[j] - x[i], y[j] - y[i]);
      if (d < reach) { A.push(i); B.push(j); R.push(d); }
    });
  }
  sA = Int32Array.from(A); sB = Int32Array.from(B); sRest = Float64Array.from(R);
  draw();
}

// spatial hash: cell -> particle indices
function bucket(cell) {
  const m = new Map();
  for (let i = 0; i < n; i++) {
    const key = Math.floor(x[i] / cell) * 4096 + Math.floor(y[i] / cell);
    let list = m.get(key);
    if (!list) m.set(key, (list = []));
    list.push(i);
  }
  return m;
}
function forNeighbours(grid, cell, ax, ay, fn) {
  const cx = Math.floor(ax / cell), cy = Math.floor(ay / cell);
  for (let gx = cx - 1; gx <= cx + 1; gx++)
    for (let gy = cy - 1; gy <= cy + 1; gy++) {
      const list = grid.get(gx * 4096 + gy);
      if (list) for (const j of list) fn(j);
    }
}

// ---------------------------------------------------------------- pointer
const ptr = { x: 0, y: 0, lastX: 0, lastY: 0, inside: false, down: false, fresh: true };
function setPtr(ev) {
  const r = canvas.getBoundingClientRect();
  ptr.x = ev.clientX - r.left;
  ptr.y = ev.clientY - r.top;
  if (ptr.fresh) { ptr.lastX = ptr.x; ptr.lastY = ptr.y; ptr.fresh = false; }
  ptr.inside = true;
}
stage.addEventListener("pointermove", setPtr);
stage.addEventListener("pointerdown", (ev) => { setPtr(ev); ptr.down = true; });
window.addEventListener("pointerup", () => { ptr.down = false; });
stage.addEventListener("pointerleave", () => { ptr.inside = false; ptr.down = false; ptr.fresh = true; });
stage.addEventListener("pointercancel", () => { ptr.inside = false; ptr.down = false; ptr.fresh = true; });

// ---------------------------------------------------------------- re-form
// After the frame stops changing size, the word glides into a fresh layout for
// the new size: each dot eases toward its new spot while the dots, springs and
// spacing rescale. Dots pass through each other for most of the glide (so a
// crushed pile can untangle) and turn solid again near the end. The springs
// relax through the middle of the glide for the same reason. Then the word is
// released and drops to the floor, as on first load. The new layout always has
// the same dots in the same order (dot count doesn't depend on size), so dot i
// simply travels to target i.
let reform = null;
function startReform() {
  if (!built || reduceMotion) { build(); return; }
  const { pts, k: k1 } = sampleText();
  if (pts.length !== n) { build(); return; }
  const tx = new Float64Array(n), ty = new Float64Array(n);
  pts.forEach(([a, b], i) => { tx[i] = a; ty[i] = b; });
  reform = { t: 0, dur: P.reformFrames, tx, ty, k0: k, k1, rest0: Float64Array.from(sRest) };
}
function stepReform() {
  const R = reform;
  R.t++;
  const u = Math.min(1, R.t / R.dur);
  const e = u * u * (3 - 2 * u);                   // smoothstep
  // springs fade out over the first quarter and back in over the last, so a
  // folded letter (which satisfies every spring length) can unfold on the way
  R.springK = Math.max(0, 1 - 4 * Math.min(u, 1 - u));
  const kNow = R.k0 + (R.k1 - R.k0) * e;
  const scale = kNow / R.k0;
  for (let s = 0; s < sRest.length; s++) sRest[s] = R.rest0[s] * scale;
  k = kNow;
  // glide: move both the position and the previous position, so the dot is
  // carried along without gaining speed (no overshoot)
  const a = 0.015 + 0.15 * e;
  for (let i = 0; i < n; i++) {
    x[i] += (R.tx[i] - x[i]) * a;  y[i] += (R.ty[i] - y[i]) * a;
    px[i] += (R.tx[i] - px[i]) * a; py[i] += (R.ty[i] - py[i]) * a;
  }
  if (u >= 1) {
    homeX = R.tx; homeY = R.ty;
    reform = null;
  }
}

// ---------------------------------------------------------------- physics
let time = 0;
let floatLeft = 0, floatLen = 0, floatG = 0;
let kickG = 0, kickLeft = 0;

function stepPhysics() {
  moveWalls();

  // breathing spring strength
  time += P.breathSpeed;
  const strength = P.springMin + (P.springMax - P.springMin) * (Math.sin(time) * 0.5 + 0.5);

  // gravity with occasional float events, easing back as they end
  let g = P.gravity;
  if (floatLeft > 0) {
    floatLeft--;
    const t = floatLeft / floatLen;
    g = P.gravity + (floatG - P.gravity) * t;
  } else if (Math.random() < P.floatChance) {
    floatLen = floatLeft = Math.floor(P.floatSteps[0] + Math.random() * (P.floatSteps[1] - P.floatSteps[0]));
    floatG = P.floatMin + Math.random() * (P.floatMax - P.floatMin);
  }
  if (kickLeft > 0) { kickLeft--; g = kickG; }
  g *= k;

  fx.fill(0); fy.fill(0);

  // pointer: push away while hovering, faster movement pushes harder (2026 behaviour)
  const mvx = ptr.x - ptr.lastX, mvy = ptr.y - ptr.lastY;
  const mSpeed = Math.hypot(mvx, mvy);
  ptr.lastX = ptr.x; ptr.lastY = ptr.y;
  const MR = P.mouseRadius * k, PR = MR * P.pressRadius;

  const amb = P.ambientForce * k;
  for (let i = 0; i < n; i++) {
    fy[i] += g;
    if (ptr.inside) {
      const dx = x[i] - ptr.x, dy = y[i] - ptr.y;
      const d = Math.hypot(dx, dy);
      if (d < MR && d > 0) {
        const fall = 1 - d / MR;
        const mag = fall * P.mouseForce * k + mSpeed * P.mouseVelMult * fall;
        fx[i] += (dx / d) * mag; fy[i] += (dy / d) * mag;
      }
      if (ptr.down && d < PR && d > 5 * k) {
        const a = P.pressForce * k * (1 - d / PR);
        fx[i] -= (dx / d) * a; fy[i] -= (dy / d) * a;
      }
    }
    if (Math.random() < P.ambientChance) {
      fx[i] += (Math.random() * 2 - 1) * amb;
      fy[i] += (Math.random() * 2 - 1) * amb;
    }
  }

  // optional: pull each letter as a whole (not each dot) back toward its place
  if (P.homePull > 0) {
    const sx = new Float64Array(glyphCount), sy = new Float64Array(glyphCount), c = new Float64Array(glyphCount);
    for (let i = 0; i < n; i++) { sx[glyph[i]] += homeX[i] - x[i]; sy[glyph[i]] += homeY[i] - y[i]; c[glyph[i]]++; }
    for (let i = 0; i < n; i++) { const gi = glyph[i]; fx[i] += sx[gi] / c[gi] * P.homePull; fy[i] += sy[gi] / c[gi] * P.homePull; }
  }

  // Verlet integration with drag
  const keep = 1 - P.drag;
  for (let i = 0; i < n; i++) {
    const vx = (x[i] - px[i]) * keep, vy = (y[i] - py[i]) * keep;
    px[i] = x[i]; py[i] = y[i];
    x[i] += vx + fx[i]; y[i] += vy + fy[i];
  }

  // pressed: the nearest dot follows the pointer
  if (ptr.down && ptr.inside) {
    let best = -1, bestD = P.grabRadius * k;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(x[i] - ptr.x, y[i] - ptr.y);
      if (d < bestD) { best = i; bestD = d; }
    }
    if (best >= 0) { x[best] = ptr.x; y[best] = ptr.y; }
  }

  if (reform) stepReform();
  const springK = strength * (reform ? reform.springK : 1);
  const solid = P.collide && !(reform && reform.t < reform.dur * 0.8);

  // constraints: springs every pass; solid dots + walls every few passes and at the end
  const iters = P.iterations, collideEvery = 5;
  for (let it = 0; it < iters; it++) {
    for (let s = 0; s < sA.length; s++) {
      const a = sA[s], b = sB[s];
      const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.hypot(dx, dy) + 1e-6;
      const c = ((d - sRest[s]) / d) * springK * 0.5;
      x[a] += dx * c; y[a] += dy * c;
      x[b] -= dx * c; y[b] -= dy * c;
    }
    if (it % collideEvery === collideEvery - 1 || it === iters - 1) {
      if (solid) collide();
      titleCollide();
      walls();
    }
  }
}

function collide() {
  const r = P.dotRadius * k, d2 = 2 * r, cell = d2;
  const grid = bucket(cell);
  for (let i = 0; i < n; i++) {
    forNeighbours(grid, cell, x[i], y[i], (j) => {
      if (j <= i) return;
      const dx = x[j] - x[i], dy = y[j] - y[i];
      const dd = dx * dx + dy * dy;
      if (dd >= d2 * d2) return;
      let d = Math.sqrt(dd), nx, ny;
      if (d < 1e-6) { const a = Math.random() * Math.PI * 2; nx = Math.cos(a); ny = Math.sin(a); d = 0; }
      else { nx = dx / d; ny = dy / d; }
      const push = (d2 - d) * 0.5;
      x[i] -= nx * push; y[i] -= ny * push;
      x[j] += nx * push; y[j] += ny * push;
    });
  }
}

// The frame's edges are walls. When the frame shrinks, the right wall and the
// floor move in at a limited speed and shove the dots ahead of them (clamping a
// Verlet position gives the dot the wall's velocity); when it grows they jump
// out and the word gets room to fall or slide into.
let wallW = 0, wallH = 0;
function moveWalls() {
  const vmax = P.wallSpeed * k;
  wallW = W >= wallW ? W : Math.max(W, wallW - vmax);
  wallH = H >= wallH ? H : Math.max(H, wallH - vmax);
}
function walls() {
  const r = P.dotRadius * k, m = 10 * k;
  const x0 = Math.max(r, m * 0.6), x1 = wallW - x0, y0 = m;
  const y1 = Math.min(wallH - m, T.ground - (H - wallH)) - r;   // the floor is the ground line
  for (let i = 0; i < n; i++) {
    if (x[i] < x0) x[i] = x0; else if (x[i] > x1) x[i] = x1;
    if (y[i] < y0) y[i] = y0; else if (y[i] > y1) y[i] = y1;
  }
}

// ---------------------------------------------------------------- drawing
function draw() {
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  if (T.layer) ctx.drawImage(T.layer, 0, 0, W, H);

  ctx.strokeStyle = "#000";
  ctx.lineWidth = Math.max(0.25, P.lineWidth * k);
  ctx.beginPath();
  for (let s = 0; s < sA.length; s++) {
    ctx.moveTo(x[sA[s]], y[sA[s]]);
    ctx.lineTo(x[sB[s]], y[sB[s]]);
  }
  ctx.stroke();

  const r = P.dotRadius * k + ctx.lineWidth / 2;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    ctx.moveTo(x[i] + r, y[i]);
    ctx.arc(x[i], y[i], r, 0, Math.PI * 2);
  }
  ctx.fill();
}

// ---------------------------------------------------------------- loop
const STEP = 1000 / 60;
let running = false, last = 0, acc = 0, raf = 0;
function frame(now) {
  raf = requestAnimationFrame(frame);
  acc += Math.min(100, now - last);
  last = now;
  let steps = 0;
  while (acc >= STEP && steps < 4) { stepPhysics(); acc -= STEP; steps++; }
  if (steps) draw();
}
function setRunning(on) {
  if (reduceMotion) on = false;
  if (on === running) return;
  running = on;
  if (on) { last = performance.now(); acc = 0; raf = requestAnimationFrame(frame); }
  else cancelAnimationFrame(raf);
}

let visible = !document.hidden, onScreen = true, ready = false;
function wake() { if (ready) setRunning(visible && onScreen); }
document.addEventListener("visibilitychange", () => { visible = !document.hidden; wake(); });
new IntersectionObserver((e) => { onScreen = e[0].isIntersecting; wake(); }).observe(stage);

// Resizing moves the walls instead of rebuilding, so the letters get pushed,
// squeezed or given room. Exceptions: the first real size (e.g. a page loaded in
// a hidden tab), and reduced motion, where there's no physics to do the pushing.
let resizeQueued = false, settleTimer = 0;
new ResizeObserver(() => {
  if (!ready || resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    if (!built || reduceMotion) { build(); return; }
    const r = stage.getBoundingClientRect();
    if (Math.round(r.width) === W && Math.round(r.height) === H) return;
    reform = null;                                   // stop mid-glide; resume from where it is
    sizeCanvas();
    draw();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(startReform, P.reformDelay);
  });
}).observe(stage);

window.addEventListener("keyup", (ev) => {
  if (ev.key === "r" || ev.key === "R") { kickG = (Math.random() * 2 - 1) * P.kick; kickLeft = 60; }
  if (ev.key === "t" || ev.key === "T") togglePanel();
});

build();
ready = true;
wake();

// ---------------------------------------------------------------- tuning panel
// Hidden by default (successor of the 2026 sketch's slider panel). Press T, or
// open the page with ?tune. "Copy settings" copies the changed values as JSON
// to paste into P above.
const TUNE = [
  // [key, label, min, max, step, rebuild?]
  ["gravity", "Gravity", -0.1, 0.4, 0.005],
  ["springMin", "Spring min", 0, 0.5, 0.005],
  ["springMax", "Spring max", 0, 1, 0.005],
  ["breathSpeed", "Breath speed", 0, 0.1, 0.001],
  ["drag", "Drag", 0, 0.3, 0.005],
  ["floatChance", "Float chance", 0, 0.02, 0.0005],
  ["mouseRadius", "Pointer radius", 10, 200, 1],
  ["mouseForce", "Pointer force", 0, 3, 0.05],
  ["mouseVelMult", "Pointer speed boost", 0, 0.4, 0.005],
  ["pressForce", "Press pull", 0, 3, 0.05],
  ["ambientForce", "Ambient jitter", 0, 0.2, 0.005],
  ["homePull", "Return to place", 0, 0.01, 0.0002],
  ["collide", "Solid dots (0/1)", 0, 1, 1],
  ["dotRadius", "Dot radius", 1, 8, 0.25],
  ["lineWidth", "Line width", 0, 2, 0.05],
  ["wallSpeed", "Edge push speed", 1, 40, 1],
  ["reformDelay", "Re-form wait (ms)", 0, 5000, 100],
  ["reformFrames", "Re-form length", 30, 900, 10],
  ["titleSize", "Title size", 16, 64, 1, "title"],
  ["titleBottom", "Ground bottom gap", 0, 40, 1, "title"],
  ["groundGap", "Title to ground gap", 0, 20, 1, "title"],
  ["groundWidth", "Ground line width", 0, 6, 0.5, "title"],
  ["spacing", "Dot spacing", 6, 20, 0.5, true],
  ["springDistance", "Spring reach", 8, 60, 1, true],
];
let panel = null;
function togglePanel() {
  if (panel) { panel.remove(); panel = null; stage.style.cssText = ""; build(); return; }
  panel = document.createElement("div");
  // In a tall window the banner keeps its real 200px height and the panel sits below;
  // inside a short iframe the panel overlays the right-hand side instead.
  const roomy = window.innerHeight > 420;
  if (roomy) { stage.style.bottom = "auto"; stage.style.height = BANNER_H + "px"; stage.style.borderBottom = "1px solid #ccc"; }
  panel.style.cssText = (roomy
      ? `position:absolute;top:${BANNER_H + 12}px;left:12px;right:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));column-gap:24px;`
      : "position:fixed;top:4px;right:4px;bottom:4px;width:260px;overflow:auto;background:rgba(255,255,255,.94);border:1px solid #000;padding:6px 8px;") +
    "font:11px/1.3 ui-monospace,Menlo,monospace;color:#000;z-index:10";
  const rows = TUNE.map(([key, label, min, max, st, rebuild]) => {
    const row = document.createElement("label");
    row.style.cssText = "display:grid;grid-template-columns:120px 1fr 52px;gap:4px;align-items:center;margin:2px 0";
    const input = Object.assign(document.createElement("input"), { type: "range", min, max, step: st, value: P[key] });
    const out = document.createElement("span"); out.textContent = P[key];
    input.addEventListener("input", () => {
      P[key] = parseFloat(input.value); out.textContent = input.value;
      if (rebuild === "title") { layoutTitle(); draw(); }
      else if (rebuild) build();
    });
    row.append(Object.assign(document.createElement("span"), { textContent: label }), input, out);
    return row;
  });
  const btn = (text, fn) => { const b = document.createElement("button"); b.textContent = text; b.style.cssText = "margin:6px 6px 0 0;font:inherit"; b.onclick = fn; return b; };
  const copy = btn("Copy settings", async () => {
    const changed = Object.fromEntries(Object.entries(P).filter(([key, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULTS[key])));
    const text = JSON.stringify(changed, null, 2);
    try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; } catch { prompt("Settings:", text); }
    setTimeout(() => (copy.textContent = "Copy settings"), 1500);
  });
  const reset = btn("Reset", () => { Object.assign(P, structuredClone(DEFAULTS)); togglePanel(); togglePanel(); });
  const restart = btn("Restart", () => build());
  const kickBtn = btn("Gravity kick (R)", () => { kickG = (Math.random() * 2 - 1) * P.kick; kickLeft = 60; });
  const wrap = document.createElement("div");
  wrap.append(copy, reset, restart, kickBtn);
  panel.append(...rows, wrap);
  document.body.appendChild(panel);
  build();
}
if (new URLSearchParams(location.search).has("tune")) togglePanel();
