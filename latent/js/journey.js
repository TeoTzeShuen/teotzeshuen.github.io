import * as THREE from 'three';
import { HASH } from './light.js';

// The way of the light under the table, in units of its own: x to the right, y up, z towards the viewer, with the followed
// pixel of the photo at the origin. The light only ever goes down. `S` is the scroll position in screens, and every piece
// of the scene knows the S at which the light gets there, so that scrolling back runs all of it backwards.
export const S = { value: 0 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
export const ease = (x, a = 0, b = 1) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const scale = (knots, x) => { // a piecewise linear scale
  let i = 0; const up = knots[1][0] > knots[0][0];
  while (i < knots.length - 2 && (up ? x > knots[i + 1][0] : x < knots[i + 1][0])) i++;
  const [a, b] = [knots[i], knots[i + 1]];
  return mix(a[1], b[1], clamp((x - a[0]) / (b[0] - a[0]), 0, 1));
};
const NEVER = 99;

// The camera: at each S it frames a box of the scene, w by h units around a point, from an angle in degrees.
const VIEWS = [
  { S: 1.00, at: [0, -85, 0], w: 100, h: 58, yaw: 0, pitch: 7 },
  { S: 2.00, at: [11, -157, 0], w: 124, h: 100, yaw: -11, pitch: 9 },
  { S: 3.00, at: [0, -224, 0], w: 118, h: 62, yaw: 5, pitch: 20 },
  { S: 4.00, at: [2, -326, 0], w: 104, h: 62, yaw: -17, pitch: 12 },
  { S: 5.00, at: [6, -425, 0], w: 104, h: 106, yaw: 24, pitch: 27 },
  { S: 5.55, at: [0, -430, 0], w: 92, h: 112, yaw: 10, pitch: 12 },
  { S: 6.05, at: [0, -513, 0], w: 102, h: 92, yaw: 0, pitch: 6 },
  { S: 6.40, at: [0, -548, 0], w: 60, h: 46, yaw: 0, pitch: 0 },
];
export function view(s) { // s from 1 on; before that the table's camera hands over to the first view
  let i = 0; while (i < VIEWS.length - 2 && s > VIEWS[i + 1].S) i++;
  const a = VIEWS[i], b = VIEWS[i + 1], t = clamp((s - a.S) / (b.S - a.S), 0, 1), f = .1 * t + .9 * ease(t, .17, .83);
  const v = { at: a.at.map((x, k) => mix(x, b.at[k], f)) };
  for (const k of ['w', 'h', 'yaw', 'pitch']) v[k] = mix(a[k], b[k], f);
  return v;
}
export const TILE = { y: -552, size: 12 }; // where the finished pixel lies

const X = i => (i - 40) * 1.125; // the place of band i
const FILM = -228, MM = 112; // the film's back: the red layer's height, and units per millimetre
const HD = { y: -350, x: e => (e + 1.636) * 19.2, h: 17 }; // the characteristic curves: base, place of log E, units per density
const LAYER = [-452, -424, -396], UM = 4; // the crystals: heights of the red, green and blue layers, units per micrometre

// When light reaches a height
const falls = y => scale([[-1, .62], [-72, .84], [-100, .995], [-107, 1.30], [-200, 2.02], [FILM, 2.42]], y);
const falls2 = y => scale([[-380, 5.36], [-470, 5.62], [-503, 5.82], [-528, 6.02], [TILE.y + 6, 6.17]], y);

export function makeJourney(renderer, D) {
  const root = new THREE.Group();
  root.rotation.x = Math.PI / 2; // y of the scene is up out of the table
  const scene = new THREE.Scene(); scene.add(root);

  // ---- Colours, all of them from spectra
  const [cx, cy, cz] = D.draw.cie;
  const toRGB = (x, y, z) => [3.2406 * x - 1.5372 * y - .4986 * z, -.9689 * x + 1.8758 * y + .0415 * z, .0557 * x - .204 * y + 1.057 * z];
  const bright = c => { const m = Math.max(...c, 1e-9); return c.map(v => Math.max(v, 0) / m); };
  const hue = Array.from({ length: 81 }, (_, i) => { // a wavelength, dimmer where the eye sees less, but never gone
    const c = bright(toRGB(cx[i], cy[i], cz[i]).map(v => Math.max(v, 0))), k = .28 + .72 * Math.pow(cy[i] / Math.max(...cy), .3);
    return c.map(v => (v * .93 + .015) * k);
  });
  const lampColour = t => { // a white lamp (equal energy) after something that lets t[i] through
    const sum = [0, 0, 0], w = [0, 0, 0];
    for (let i = 0; i < 81; i++) [cx, cy, cz].forEach((c, k) => { sum[k] += c[i] * t[i]; w[k] += c[i]; });
    return toRGB(sum[0] / w[0] * .9505, sum[1] / w[1], sum[2] / w[2] * 1.089).map(v => Math.max(v, 0));
  };
  const warm = bright(new THREE.Color(D.input.srgb).toArray());
  const LIGHT = [[1, .13, .035], [.22, .95, .16], [.16, .30, 1]]; // what the red, green and blue layers caught
  const DYE = D.draw.dyes.map((d, c) => lampColour(d.map(v => Math.pow(10, -1.1 * v))).map(v => Math.pow(v, 1.35))); // cyan, magenta, yellow
  const top = a => Math.max(...a);

  // ---- Lines of light: ribbons that face the viewer, with a soft profile
  const lineMaterial = (gain = 1, flat = 0) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { S, gain: { value: gain }, flat_: { value: flat } },
    vertexShader: `attribute vec3 along, tint; attribute float side, wide, at; varying vec3 c; varying float s, w, r0; varying vec3 q;
    void main() {
      vec4 p = modelViewMatrix * vec4(position, 1.); vec3 t = normalize(mat3(modelViewMatrix) * along + vec3(0., 1e-5, 0.));
      vec3 n = normalize(cross(t, normalize(-p.xyz)));
      p.xyz += n * side * wide * 2.6; c = tint; s = side * wide * 2.6; r0 = wide; w = at; q = position;
      gl_Position = projectionMatrix * p;
    }`,
    fragmentShader: `varying vec3 c, q; varying float s, w, r0; uniform float S, gain, flat_; ${HASH}
    void main() {
      float d = S - w, k = s / r0; if (d < 0.) discard;
      float r = flat_ > .5 ? smoothstep(2.2, 1.3, abs(k)) : exp(-k * k * 1.4) - .0001;
      float front = smoothstep(0., .012, d) * (1. + 1.3 * exp(-d * d / .0011)); // the light's head is a little brighter
      vec2 m = q.xy * .55; float mote = step(.93, hash(floor(m) + 3.)) * smoothstep(.16, .02, length(fract(m) - .5));
      gl_FragColor = vec4(c * r * front * gain * (1. + 1.6 * mote * flat_), 1.);
    }`,
  });
  // Each line: pts [[x, y, z], ...], at (S per point), c (colour, or one per point), w (width, or one per point)
  function lines(list, gain, flat) {
    const pos = [], along = [], tint = [], side = [], wide = [], at = [], idx = [];
    const each = (v, i) => Array.isArray(v) ? v[i] : v;
    for (const l of list) l.pts.forEach((p, i) => {
      const a = l.pts[Math.max(i - 1, 0)], b = l.pts[Math.min(i + 1, l.pts.length - 1)], n = pos.length / 3;
      for (const s of [-1, 1]) {
        pos.push(...p); along.push(b[0] - a[0], b[1] - a[1], b[2] - a[2]); side.push(s);
        tint.push(...(Array.isArray(l.c[0]) ? l.c[i] : l.c)); wide.push(each(l.w, i)); at.push(each(l.at, i));
      }
      if (i) idx.push(n - 2, n - 1, n, n - 1, n + 1, n);
    });
    const g = new THREE.BufferGeometry();
    for (const [k, v, n] of [['position', pos, 3], ['along', along, 3], ['tint', tint, 3], ['side', side, 1], ['wide', wide, 1], ['at', at, 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, lineMaterial(gain, flat)); m.frustumCulled = false; root.add(m);
    return m;
  }
  const curve = (a, b, c, d, n = 24) => Array.from({ length: n + 1 }, (_, i) => { // a Bézier curve
    const t = i / n, u = 1 - t; return [0, 1, 2].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
  });
  const times = (c, k) => c.map(v => v * k);
  const show = (amount, ...m) => m.forEach(o => { o.visible = amount > .002; o.material.uniforms.gain.value = o.userData.gain * amount; });

  // ---- 81 bands. `power` is what a band carries at each height, 0 to 1
  function bands(apex, foot, height, value, power, clock, to) {
    return Array.from({ length: 81 }, (_, i) => {
      const x = X(i), y = foot + height * value[i], pts = curve([0, apex, 0], [x * .12, apex - 7, 0], [x, y + 9, 0], [x, y, 0], 18);
      const c = pts.map((_, k) => times(hue[i], mix(.42, .20, k / 18) * power(i, apex)));
      const put = (p, y) => { pts.push(p); c.push(times(hue[i], power(i, y))); };
      put([x, y - .01, 0], y); put([x, foot, 0], foot);
      to(i, x, put);
      return { pts, c, w: pts.map((_, k) => k < 6 ? mix(.55, .36, k / 6) : .36), at: pts.map((p, k) => k <= 18 ? mix(clock(apex), clock(y), k / 18) : clock(p[1])) };
    });
  }
  // What a sheet of gelatin catches is what lies under its edge.
  const data = new Float32Array(81 * 4 * 16);
  const table = new THREE.DataTexture(data, 81, 16, THREE.RGBAFormat, THREE.FloatType);
  let rows = 0;
  function sheet({ y, h, edge, light, tint, clock, z = 0, deep = 2.4, from = 0, to = 80, x = X }) {
    const row = rows++, n = 240, N = edge.length - 1;
    edge.forEach((_, i) => { if (light) { const k = Math.round(i / N * 80); data.set([...times(hue[k], light[k]), 1], (row * 81 + k) * 4); } });
    const at = t => { const f = t * N, i = Math.min(Math.floor(f), N - 1); return mix(edge[i], edge[i + 1], f - i); };
    const pos = [], up = [], part = [], idx = [];
    const quad = k => idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    for (const [p, front] of [[0, deep / 2], [1, -deep / 2]]) for (let i = 0; i <= n; i++) { // the two faces
      const t = mix(from, to, i / n) / 80, e = at(t) * h + .35, k = pos.length / 3;
      pos.push(x(t * 80), y, z + front, x(t * 80), y + e, z + front); up.push(e, 0, e, e); part.push(p, p);
      if (i < n) quad(k);
    }
    for (let i = 0; i <= n; i++) { // the edge
      const t = mix(from, to, i / n) / 80, e = at(t) * h + .35, k = pos.length / 3;
      pos.push(x(t * 80), y + e, z + deep / 2, x(t * 80), y + e, z - deep / 2); up.push(e, e, e, e); part.push(2, 2);
      if (i < n) quad(k);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('up', new THREE.Float32BufferAttribute(up, 2)); g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { S, gain: { value: 1 }, table: { value: table }, row: { value: (row + .5) / 16 }, when: { value: new THREE.Vector2(clock(y + h), clock(y)) }, h: { value: h }, tint: { value: new THREE.Vector3(...(tint || [1, 1, 1])) } },
      vertexShader: 'attribute vec2 up; attribute float part; varying vec2 e; varying float x, p; void main() { e = up; x = position.x; p = part; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec2 e; varying float x, p; uniform sampler2D table; uniform float S, gain, row, h; uniform vec2 when; uniform vec3 tint;
      void main() {
        float i = x / 1.125 + 40., b = floor(i + .5), d = (i - b) * 1.125 / .36;
        vec3 L = texture2D(table, vec2((b + .5) / 81., row)).rgb;
        float y = e.y / h, there = smoothstep(0., .012, S - mix(when.y, when.x, y));
        float into = (e.x - e.y) / h; // how deep below the edge
        vec3 glow = L * there * (exp(-d * d * 1.4) * 1.15 + .16) * (.22 + .78 * exp(-into * 2.6));
        vec3 c = glow;
        if (p > 1.5) c = (glow * 2. + tint * .10 + tint * .16 * dot(L, vec3(.6)) * there) * smoothstep(.0, .06, e.x / h);
        else c += tint * (.010 + .035 * smoothstep(.6, 0., e.x - e.y));
        c *= smoothstep(when.x - .22, when.x, S);
        gl_FragColor = vec4(c * gain, 1.);
      }`,
    }));
    m.frustumCulled = false; root.add(m); return m;
  }
  const seen = v => Math.pow(clamp(v, 0, 1), .55); // brightness on screen for a share of the brightest

  // ---- 1. The loupe's light, and the spectrum
  const R = D.spectrum.R, L = D.light.L, Rmax = top(R), RLmax = top(R.map((r, i) => r * L[i]));
  const funnel = Array.from({ length: 41 }, (_, i) => -1 - i * 1.775), slim = y => mix(.75, 6.2, Math.pow(clamp((y + 52) / 51, 0, 1), 1.7));
  const beam1 = lines([{ pts: funnel.map(y => [0, y, 0]), at: funnel.map(falls), w: funnel.map(slim), c: funnel.map(y => times(warm, .95 / Math.pow(slim(y) / .75, .85))) }], 1.5);
  // 2. The bands go on through the film: scene light, yellow filter, and the whole emulsion before the base
  const { weighted, yellowFilter, Tbase } = D.layers, YB = -132, YF = -152, YG = -174, YR = -198;
  const rays1 = lines(bands(-70, -100, 27, R.map(v => v / Rmax), (i, y) => {
    const lit = seen(R[i] / Rmax), scene = seen(R[i] * L[i] / RLmax);
    return y >= -99.9 ? lit : (y > YF ? scene : y > YR ? scene * seen(yellowFilter[i]) : scene * seen(Tbase[i]));
  }, falls, (i, x, put) => {
    for (const y of [-108, YF + 8, YF - .1, YR + .1, YR - 1]) put([x, y, 0], y);
    curve([x, YR - 3, 0], [x, YR - 16, 0], [x * .15, FILM + 9, 0], [0, FILM, 0], 14).forEach(p => put(p, p[1]));
  }), .62);

  const caught = weighted.map(w => w.map((v, i) => v * R[i])), most = top(caught.flat());
  const Smax = weighted.map(top);
  const span = w => { const on = w.map((v, i) => v > top(w) * .004 ? i : -1).filter(i => i >= 0); return [Math.max(0, on[0] - 1), Math.min(80, on.at(-1) + 1)]; };
  const glow = c => caught[c].map(v => 1.7 * seen(v / most));
  const SHEETS = [[2, YB], [1, YG], [0, YR]].map(([c, y]) => { const [from, to] = span(weighted[c]); return { c, y, from, to, mesh: sheet({ y, h: 18, edge: weighted[c].map(v => v / Smax[c]), light: glow(c), clock: falls, from, to }) }; });
  const held = yellowFilter.map(t => 1 - t);
  const filter = sheet({ y: YF, h: 8, edge: held, light: held.map((h, i) => .5 * h * seen(R[i] * L[i] / RLmax)), tint: [1, .72, .10], clock: falls });

  // The sums: what a layer caught runs together into one thread, its exposure
  const PLACE = [2.2, 0, -2.2], threads = [], threadEnds = [];
  const middle = c => { let a = 0, b = 0; caught[c].forEach((v, i) => { a += v * i; b += v; }); return X(a / b); };
  const { curves, onCurveLogE, density } = D.development;
  const net = c => curves[c].d.map(d => d - Math.min(...curves[c].d));
  const HZ = [15, 0, -15]; // the three curves, one behind the other
  for (const { c, y, from, to } of SHEETS) {
    const x = middle(c), low = y - 9, sum = caught[c].reduce((a, b) => a + b);
    for (let i = from; i <= to; i += 2) if (caught[c][i] > most * .004) {
      const pts = curve([X(i), y, 3], [X(i), y - 6, 3], [x, y - 3, 3], [x, low, 3], 12);
      threads.push({ pts, at: pts.map(p => falls(p[1]) + .02), w: .26, c: times(hue[i], .8 * seen(caught[c][i] / most)) });
    }
    // down to the film, held there until the halation is done, then on to the curve, along it, and down into the crystals
    const pts = curve([x, low, 3], [x, low - 16, 3], [PLACE[c], FILM + 22, 0], [PLACE[c], FILM, 0], 20), at = pts.map(p => falls(p[1]) + .02);
    const X0 = HD.x(curves[c].x[0]), foot = [X0, HD.y, HZ[c]], go = curve([PLACE[c], FILM, 0], [PLACE[c], FILM - 62, 0], [X0, HD.y + 62, HZ[c]], foot, 40);
    go.slice(1).forEach((p, i) => { pts.push(p); at.push(mix(3.24, 3.56, (i + 1) / 40)); });
    const d = net(c), end = onCurveLogE[c], e = [];
    for (let i = 1; i <= 70; i++) { const g = mix(curves[c].x[0], end, i / 70), k = (g - curves[c].x[0]) / (curves[c].x.at(-1) - curves[c].x[0]) * 63, j = Math.min(Math.floor(k), 62); e.push([HD.x(g), HD.y + HD.h * mix(d[j], d[j + 1], k - j), HZ[c]]); at.push(mix(3.56, 3.93, i / 70)); }
    pts.push(...e);
    const tip = e.at(-1); threadEnds[c] = tip;
    const down = [[tip[0], HD.y, HZ[c]], ...curve([tip[0], HD.y - 1, HZ[c]], [tip[0], HD.y - 24, HZ[c]], [0, LAYER[2] + 34, 0], [PLACE[c] * .6, LAYER[2] + 12, 0], 20), [PLACE[c] * .6, LAYER[c], 0]];
    down.forEach((p, i) => { pts.push(p); at.push(i ? mix(4.30, 4.62, i / (down.length - 1)) : 4.27); });
    threads.push({ pts, at, w: pts.map((_, i) => i < 21 ? .40 : .34), c: pts.map((_, i) => times(LIGHT[c], mix(.75, .34, clamp((i - 20) / 14, 0, 1)))) });
  }
  const thread = lines(threads, 1.5);

  // ---- 3. Halation: a piece of the film base, the light scattered into it, and what comes back
  const d = D.halation.dMm * MM, BACK = FILM - d, SX = 100, SZ = 0, FAR = -100, n = 1.49, red = [1, .20, .05];
  // the film is cut where the light falls, and goes on to the sides and the back
  const cut = [-1, -.45, 0, .45, 1], slab = [FILM, BACK].map(y => ({ pts: cut.map(x => [x * SX, y, SZ]), at: 2.2, w: .16, c: cut.map(x => times([.62, .66, .70], 1 - Math.abs(x))) }));
  const base = lines(slab, .5);
  const fresnel = t => { const s = n * Math.sin(t); if (s >= 1) return 1; const c = Math.cos(t), a = Math.sqrt(1 - s * s), rs = (n * c - a) / (n * c + a), rp = (c - n * a) / (c + n * a); return (rs * rs + rp * rp) / 2; };
  const bounce = [], AZ = 44;
  for (const [k, deg] of [13, 25, 35, 42.6, 47, 52, 57.5, 63].entries()) for (let j = 0; j <= AZ / 2; j++) {
    const t = deg * Math.PI / 180, a = -j / AZ * 2 * Math.PI, r = d * Math.tan(t), f = fresnel(t), out = f < 1, u = [Math.cos(a), Math.sin(a)].map(v => Math.abs(v) < 1e-9 ? 0 : v);
    if (out && j % 2 && !(j % (AZ / 2) === 0)) continue;
    const low = [u[0] * r, BACK, u[1] * r], face = Math.abs(u[1]) < 1e-6 ? 1 : 0, i0 = Math.pow(Math.cos(t), 2) * (face ? 2.4 : .13), w = face ? .24 : .15;
    bounce.push({ pts: [[0, FILM, 0], low], at: [2.52, 2.66], w, c: times(red, i0) });
    if (out) { const s = Math.asin(n * Math.sin(t)), l = 7; bounce.push({ pts: [low, [low[0] + u[0] * Math.sin(s) * l, BACK - Math.cos(s) * l, low[2] + u[1] * Math.sin(s) * l]], at: [2.66, 2.74], w, c: [times(red, i0 * (1 - f)), [0, 0, 0]] }); }
    else bounce.push({ pts: [low, [low[0] * 2, FILM, low[2] * 2]], at: [2.66, 2.80], w, c: times(red, i0 * f) });
  }
  const rc = D.halation.rcMm * MM, circle = Array.from({ length: 49 }, (_, i) => [rc * Math.cos(i / 48 * Math.PI), FILM + .1, -rc * Math.sin(i / 48 * Math.PI)]);
  const cone = lines(bounce, .8), radius = lines([{ pts: circle, at: 2.90, w: .13, c: [.95, .9, .85] }], .8);
  const psf = new THREE.DataTexture(new Float32Array(D.halation.psf.k), 128, 1, THREE.RedFormat, THREE.FloatType);
  psf.minFilter = psf.magFilter = THREE.NearestFilter; psf.needsUpdate = true;
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(SX * 2, SZ - FAR).rotateX(-Math.PI / 2).translate(0, FILM, (SZ + FAR) / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { S, gain: { value: 1 }, psf: { value: psf }, reach: { value: D.halation.psf.maxMm * MM } },
    vertexShader: 'varying vec2 p; void main() { p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 p; uniform sampler2D psf; uniform float S, gain, reach; ${HASH}
    float K(float r) { float f = r / reach * 127., i = floor(f); return mix(texture2D(psf, vec2((i + .5) / 128., .5)).r, texture2D(psf, vec2((i + 1.5) / 128., .5)).r, f - i); }
    void main() {
      float r = length(p), back = smoothstep(2.76, 2.90, S), hit = smoothstep(2.40, 2.44, S);
      vec3 c = vec3(1., .165, .035) * K(r) * .34 * back * (.9 + .2 * noise(p * 2.2)); // the engine's own profile
      c += vec3(1., .50, .22) * hit * (1.4 * exp(-r * r / 3.) + .10 * exp(-r / 5.)) + vec3(.006, .0055, .005);
      gl_FragColor = vec4(c * gain * smoothstep(100., 40., abs(p.x)) * smoothstep(-100., -45., p.y), 1.);
    }`,
  }));
  root.add(ring);

  // ---- 4. The characteristic curves: sheets that take on dye as the exposure climbs along their edge
  const hd = [0, 1, 2].map(c => {
    const e = net(c), x0 = curves[c].x[0], x1 = curves[c].x.at(-1);
    const m = sheet({ y: HD.y, h: HD.h, edge: e, tint: [.8, .85, .9], clock: () => 0, z: HZ[c], deep: 1.2, x: t => HD.x(mix(x0, x1, t / 80)) });
    m.material.uniforms.dye = { value: new THREE.Vector3(...DYE[c]) }; m.material.uniforms.ends = { value: new THREE.Vector2(HD.x(x0), HD.x(onCurveLogE[c])) };
    m.material.fragmentShader = `varying vec2 e; varying float x, p; uniform float S, gain, h; uniform vec3 tint, dye; uniform vec2 ends;
    void main() {
      float t = (x - ends.x) / (ends.y - ends.x), done = t <= 1. ? smoothstep(0., .02, S - mix(3.56, 3.93, t)) : 0.;
      float D = e.x / h, near = smoothstep(.7, 0., e.x - e.y); // density, and nearness of the edge
      vec3 c = tint * (.0015 + .012 * near) + dye * done * D * sqrt(D) * (.24 + .42 * near);
      c += dye * done * exp(-abs(x - ends.y) * .7) * .9 * smoothstep(3.9, 3.96, S); // the pixel's own density
      if (p > 1.5) c = tint * .10 + dye * done * .8;
      gl_FragColor = vec4(c * gain, 1.);
    }`;
    return m;
  });

  // ---- 5. Crystals: the engine's own, 18 µm around the pixel
  const half = D.photo.pixelUm / 2 * UM, list = D.grain.crystals.flatMap((a, c) => Array.from({ length: a.length / 5 }, (_, i) => ({ c, x: a[i * 5], y: a[i * 5 + 1], s: a[i * 5 + 2], size: a[i * 5 + 3], dev: a[i * 5 + 4] })));
  const N = list.length, rnd = i => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
  const place = new Float32Array(N * 4), kind = new Float32Array(N * 4), turn = new Float32Array(N * 3);
  list.forEach((k, i) => {
    place.set([k.x * UM, LAYER[k.c] + (rnd(i) - .5) * 9, k.y * UM, D.grain.radiusUm[k.c][k.s] * k.size * UM], i * 4);
    kind.set([k.c, k.dev, 4.62 + .27 * Math.min(1, Math.hypot(k.x, k.y) / 11) + .03 * rnd(i + 7), k.s], i * 4);
    turn.set([(rnd(i + 1) - .5) * .7, rnd(i + 2) * 6.28, (rnd(i + 3) - .5) * .7], i * 3);
  });
  const field = (geo, mat) => { const g = new THREE.InstancedBufferGeometry(); g.index = geo.index; g.attributes = { ...geo.attributes }; g.instanceCount = N; for (const [k, v, s] of [['place', place, 4], ['kind', kind, 4], ['turn', turn, 3]]) g.setAttribute(k, new THREE.InstancedBufferAttribute(v, s)); const m = new THREE.Mesh(g, mat); m.frustumCulled = false; root.add(m); return m; };
  const crystalUniforms = { S, gain: { value: 1 }, lamp: { value: 0 }, side: { value: half }, dye: { value: DYE.map(c => new THREE.Vector3(...c)) } };
  const inside = 'float own = step(max(abs(place.x), abs(place.z)), side);';
  const plates = field(new THREE.CylinderGeometry(1, 1, .3, 6, 1).toNonIndexed(), new THREE.ShaderMaterial({
    uniforms: crystalUniforms,
    vertexShader: `attribute vec4 place, kind; attribute vec3 turn; uniform float S, side; uniform vec3 dye[3]; varying vec3 q, d; varying float o, a, g, f;
    void main() {
      vec3 s = sin(turn), c = cos(turn); mat3 m = mat3(c.y, 0., -s.y, 0., 1., 0., s.y, 0., c.y) * mat3(1., 0., 0., 0., c.x, s.x, 0., -s.x, c.x) * mat3(c.z, s.z, 0., -s.z, c.z, 0., 0., 0., 1.);
      ${inside} o = own; f = smoothstep(38., 26., length(place.xz)); g = kind.y * smoothstep(0., .06, S - kind.z); a = smoothstep(4.02, 4.3, S);
      d = kind.x < .5 ? dye[0] : kind.x < 1.5 ? dye[1] : dye[2];
      q = m * (position * place.w * .36) * (.2 + .8 * f) + place.xyz; // plates of about a third of their dye cloud
      gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.);
    }`,
    fragmentShader: `varying vec3 q, d; varying float o, a, g, f; uniform float gain, lamp;
    void main() {
      vec3 N = normalize(cross(dFdx(q), dFdy(q))); N *= sign(N.y + .001);
      float l = .10 + .9 * pow(max(dot(N, normalize(vec3(-.35, .8, .45))), 0.), 3.) + .35 * pow(max(dot(N, normalize(vec3(.8, .25, .5))), 0.), 6.);
      vec3 c = mix(vec3(.62, .65, .70) * l, d * (.35 + l) * 1.5, g) * mix(.055 * (1. - .6 * lamp), .30 + .25 * lamp, o) * f;
      gl_FragColor = vec4(c * a * gain, 1.);
    }`,
  }));
  const clouds = field(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: crystalUniforms, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `attribute vec4 place, kind; uniform float S, side; uniform vec3 dye[3]; varying vec2 u; varying vec3 c; varying float g, o;
    void main() {
      float t = clamp((S - kind.z) / .09, 0., 1.); ${inside} o = own; u = position.xy; c = kind.x < .5 ? dye[0] : kind.x < 1.5 ? dye[1] : dye[2];
      g = kind.y * t * smoothstep(38., 24., length(place.xz));
      vec4 p = modelViewMatrix * vec4(place.xyz, 1.); p.xy += position.xy * place.w * 1.1 * kind.y * (.35 + .65 * t * (2. - t));
      gl_Position = projectionMatrix * p;
    }`,
    fragmentShader: `varying vec2 u; varying vec3 c; varying float g, o; uniform float gain, lamp;
    void main() {
      float r = length(u); if (r > 1. || g < .01) discard;
      float w = (exp(-r * 2.4) - .0907) / .9093 * g;
      float a = w * mix(.28, .42, o); vec3 k = c * mix(.07 * (1. - .6 * lamp), .42 + .7 * lamp, o);
      gl_FragColor = vec4(k * a, a) * gain;
    }`,
  }));
  clouds.renderOrder = 2;
  const frames = [], h = half;
  LAYER.forEach(y => [[-h, -h], [h, -h], [h, h], [-h, h]].forEach(([x, z], i, q) => { const [a, b] = q[(i + 1) % 4]; frames.push({ pts: [[x, y, z], [a, y, b]], at: 4.45, w: .13, c: [.9, .88, .82] }); }));
  const outline = lines(frames, .9); outline.renderOrder = 3; outline.material.depthTest = false;

  // ---- 6. A new lamp shines through the pixel. Its colour after each layer follows from the dyes
  const { dyes: DD } = D.draw, amount = D.development.dyes, through = [D.scan.Tneg.map(() => 1)];
  for (const c of [2, 1, 0]) through.push(through.at(-1).map((t, i) => t * Math.pow(10, -amount[c] * DD[c][i])));
  const tint = through.map(lampColour), last = bright(lampColour(D.scan.Tneg));
  const column = lines([
    { pts: [[0, LAYER[2] + 18, 0], [0, LAYER[2], 0], [0, LAYER[1], 0], [0, LAYER[0], 0], [0, LAYER[0] - 6, 0]], at: [5.36, 5.42, 5.49, 5.56, 5.57], w: 4.6, c: [tint[0], tint[0].map((v, i) => (v + tint[1][i]) / 2), tint[1], tint[2], tint[3]].map(c => times(c, .8)) },
  ], .42, 1);
  const beam2 = lines([{ pts: [[0, LAYER[0] - 3, 0], [0, LAYER[0] - 9, 0], [0, -470, 0], [0, -472, 0]], at: [5.565, 5.59, 5.62, 5.625], w: [3.6, 1.3, .8, .5], c: [.3, .8, 1.2, 1].map(k => times(last, k)) }], 1.5);
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(64, 64).rotateX(-Math.PI / 2).translate(0, LAYER[2] + 18, 0), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { gain: { value: 1 } },
    vertexShader: 'varying vec2 p; void main() { p = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 p; uniform float gain; void main() { vec2 q = abs(p) - 7.; float d = length(max(q, 0.)); gl_FragColor = vec4(vec3(.98, .99, 1.) * (2.2 * smoothstep(3.2, 1.6, d) + .16 * exp(-d * .22)) * gain, 1.); }`,
  }));
  root.add(pane);
  const T = D.scan.Tneg, W = D.scan.W, Tmax = top(T), YS = -528, reads = [], Dneg = T.map(t => -Math.log10(t)); // heights on the density scale, 0 for a density of 1.7
  const rays2 = lines(bands(-470, -503, 22, Dneg.map(d => (1.7 - d) / 1.3), (i, y) => seen(T[i] / Tmax) * (y < YS ? 0 : 1), falls2, (i, x, put) => { put([x, YS + 1, 0], YS + 1); put([x, YS - 3, 0], YS - 3); }), .62);
  const read = W.map(w => w.map((v, i) => v * T[i])), readMost = top(read.flat()), seams = [];
  const scanner = [0, 1, 2].map(c => { const [from, to] = span(W[c]); return sheet({ y: YS, h: 13, edge: W[c], light: read[c].map(v => 1.7 * seen(v / readMost)), clock: falls2, from, to }); });
  for (const c of [0, 1, 2]) {
    let a = 0, b = 0; read[c].forEach((v, i) => { a += v * i; b += v; }); const x = reads[c] = X(a / b), [from, to] = span(W[c]), end = [PLACE[c] * 1.6, TILE.y + 6, 0];
    for (let i = from; i <= to; i += 1) if (read[c][i] > readMost * .01) { const pts = curve([X(i), YS, 1], [X(i), YS - 4, 1], [x, YS - 2, 1], [x, YS - 7, 1], 10); seams.push({ pts, at: pts.map(p => falls2(p[1]) + .01), w: .26, c: times(hue[i], .8 * seen(read[c][i] / readMost)) }); }
    const pts = curve([x, YS - 7, 1], [x, YS - 14, 1], [end[0], end[1] + 8, 0], end, 20);
    seams.push({ pts, at: pts.map(p => falls2(p[1]) + .01), w: .42, c: times(LIGHT[c], .9) });
  }
  const sums = lines(seams, 1.5);
  table.needsUpdate = true;

  const all = root.children.filter(o => o.material); all.forEach(o => { o.userData.gain = o.material.uniforms.gain.value; });

  // ---- Light spreads: the scene is drawn in floating point, blurred in several sizes and developed for the screen
  const float = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const target = new THREE.WebGLRenderTarget(4, 4, { ...float, depthBuffer: true, samples: 4 }), small = Array.from({ length: 6 }, () => new THREE.WebGLRenderTarget(4, 4, float));
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), sheetOf = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), screen = new THREE.Scene(); sheetOf.frustumCulled = false; screen.add(sheetOf);
  const pass = (uniforms, fragmentShader, extra = {}) => new THREE.ShaderMaterial({ uniforms, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 u; ${fragmentShader}`, ...extra });
  const down = pass({ t: { value: null }, d: { value: new THREE.Vector2() } }, `uniform sampler2D t; uniform vec2 d; void main() {
    vec3 c = texture2D(t, u).rgb * 4.; for (int i = 0; i < 4; i++) c += texture2D(t, u + d * vec2(i < 2 ? -1. : 1., i == 0 || i == 2 ? -1. : 1.)).rgb; gl_FragColor = vec4(min(c / 8., 40.), 1.); }`);
  const up = pass({ t: { value: null }, d: { value: new THREE.Vector2() }, k: { value: 1 } }, `uniform sampler2D t; uniform vec2 d; uniform float k; void main() {
    vec3 c = vec3(0.); for (int i = 0; i < 4; i++) { vec2 s = vec2(i < 2 ? -1. : 1., i == 0 || i == 2 ? -1. : 1.); c += texture2D(t, u + d * s * .5).rgb * 2. + texture2D(t, u + d * vec2(s.x + s.y, s.x - s.y) * .5).rgb; } gl_FragColor = vec4(c / 12. * k, 1.); }`, { transparent: true, blending: THREE.AdditiveBlending });
  const finish = pass({ t: { value: target.texture }, b: { value: small[0].texture }, gain: { value: 1 }, S, size: { value: new THREE.Vector2() }, hush: { value: new THREE.Vector4() } }, `uniform sampler2D t, b; uniform float gain, S; uniform vec2 size; uniform vec4 hush; ${HASH}
  void main() {
    vec3 c = texture2D(t, u).rgb + texture2D(b, u).rgb * .065;
    vec2 p = vec2(u.x, 1. - u.y) * size;
    c *= 1. - .94 * smoothstep(hush.y, 0., p.x - hush.x) * step(.5, hush.y) - .96 * smoothstep(0., hush.w, p.y - hush.z) * step(.5, hush.w); // quiet behind the text
    c = 1. - exp(-c * 1.25 * gain);
    gl_FragColor = vec4(c, 1.);
    #include <colorspace_fragment>
    gl_FragColor.rgb += (hash(p + fract(S * 7.)) + hash(p + 9.) - 1.) / 255.;
  }`, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  const draw = (material, to) => { sheetOf.material = material; renderer.setRenderTarget(to); renderer.render(screen, flat); };

  return {
    root, scene, hush: finish.uniforms.hush.value,
    resize(w, h, ratio) {
      target.setSize(w * ratio, h * ratio); finish.uniforms.size.value.set(w, h);
      let a = Math.round(w * ratio / 2), b = Math.round(h * ratio / 2); for (const t of small) { t.setSize(Math.max(a, 2), Math.max(b, 2)); a >>= 1; b >>= 1; }
    },
    render(cam, gain) {
      const s = S.value;
      show(ease(s, .62, .72) * (1 - ease(s, 2.3, 2.6)), beam1);
      show(1 - ease(s, 3.16, 3.36), rays1, cone, radius); show(ease(s, 2.2, 2.5) * (1 - ease(s, 3.16, 3.36)), ring);
      show(ease(s, 2.2, 2.5) * (1 - ease(s, 3.25, 3.5)), base);
      show(s < 3 ? 1 : 0, filter, ...SHEETS.map(l => l.mesh));
      show(s < 5.2 ? 1 - ease(s, 4.95, 5.18) : 0, thread);
      show(ease(s, 3.1, 3.4) * (1 - ease(s, 4.4, 4.7)), ...hd);
      const lamp = ease(s, 5.30, 5.40), on = s > 4 && s < 6.3;
      crystalUniforms.lamp.value = lamp; crystalUniforms.gain.value = 1; plates.visible = clouds.visible = on;
      show(on ? 1 : 0, outline); show(on ? lamp : 0, column, pane); show(s > 5.3 ? 1 : 0, beam2, rays2, sums, ...scanner);
      renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(scene, cam);
      let from = target;
      for (const t of small) { down.uniforms.t.value = from.texture; down.uniforms.d.value.set(.5 / t.width, .5 / t.height); draw(down, t); from = t; }
      const auto = renderer.autoClear; renderer.autoClear = false;
      for (let i = small.length - 1; i > 0; i--) { up.uniforms.t.value = small[i].texture; up.uniforms.d.value.set(1 / small[i].width, 1 / small[i].height); up.uniforms.k.value = 1; draw(up, small[i - 1]); }
      finish.uniforms.gain.value = gain; draw(finish, null);
      renderer.autoClear = auto;
    },
    points: { X, FILM, BACK, MM, HD, HZ, LAYER, half, threadEnds, YB, YF, YG, YR, YS, SZ, reads },
  };
}
