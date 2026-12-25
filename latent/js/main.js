import * as THREE from 'three';
import { G, makeTable } from './light.js';
import { Strip, WIDTH, FRAME, loader } from './film.js';
import { makeLoupe, GLASS, OUTER, HEIGHT } from './loupe.js';
import { makeJourney, view, ease, S as scroll, TILE } from './journey.js';
import { makePhoto } from './photo.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const table = $('#table'), canvas = $('#gl');
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => location.reload());
const touch = matchMedia('(pointer: coarse)').matches;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
// `cam` looks at the table from above, `eye2` is the one that follows the light
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 10, 900), eye2 = new THREE.PerspectiveCamera(26, 1, 10, 900);
scene.background = new THREE.Color();
const white = new THREE.Color('#fbfdff');
const eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 300);
eye.position.z = 200;

const [manifest, D] = await Promise.all([
  fetch('img/manifest.json').then(r => r.json()), fetch('data/pixel.json').then(r => r.json()),
  document.fonts.load('40px DotGothic16'), document.fonts.load('500 40px "Funnel Display"'),
]);

// What lies on the table
scene.add(makeTable());
const liminal = new Strip(manifest.liminal, { neg: 'neg', a: 'pos', micro: 'micro' }, { first: 11, edge: '#7a3208', glow: '#f3a13a' }, renderer, wake);
scene.add(liminal.obj);
const loupe = makeLoupe();
scene.add(loupe.obj);
const field = new THREE.WebGLRenderTarget(16, 16, { colorSpace: THREE.SRGBColorSpace, samples: 4, depthBuffer: false, minFilter: THREE.LinearFilter });
loupe.u.view.value = field.texture;

// The followed pixel of the photo in the strip, and the way of its light
const FOLLOWED = liminal.frames.find(f => f.id === D.photo.file), photo = makePhoto(D), journey = makeJourney(renderer, D);
FOLLOWED.u.pixel.value.set(D.photo.cropX, D.photo.cropY, photo.wide, 1);
{ const c = new THREE.Color(D.input.srgb), m = Math.max(c.r, c.g, c.b); G.only.value.copy(c).multiplyScalar(.8 / m); } // its colour in the photo, brighter

// The screens. On the first one: `tilt` in radians, `rest` the frame the loupe waits on, `at` where on the screen (0..1).
const hold = touch ? 'Keep still to see' : 'Hold to see';
const rim = [{ text: touch ? 'Drag the loupe along the film' : 'Move the loupe over the film', at: 0 }, { text: `${hold} the grain`, at: 180, side: 'bottom' }];
// `text`: when the words of a screen come and go, in screens; `stop`: where stepping lands
const screens = [
  { film: liminal, tilt: .105, rest: 1, at: .33, text: [-2, -1, .10, .22], stop: 0 },
  { text: [.80, .92, 1.24, 1.38], stop: 1 }, { text: [1.62, 1.74, 2.24, 2.38], stop: 2.04 }, { text: [2.62, 2.74, 3.22, 3.36], stop: 3 }, { text: [3.60, 3.72, 4.24, 4.38], stop: 4 },
  { text: [4.62, 4.74, 5.16, 5.28], stop: 5.02 }, { text: [5.58, 5.70, 6.40, 6.52], stop: 6.09 }, { text: [6.89, 6.985, 99, 100], stop: 7 },
];
$$('.screen').forEach((el, i) => Object.assign(screens[i], { el, pin: $('.pin', el), blocks: $$('.head > *, .foot > *', el), step: $('.step', el) }));
const LAST = screens.length - 1;

// Pixels and millimetres
let stage = { x0: 0, x1: 1, y0: 0, y1: 1 };
let W = 1, H = 1, P = 1; // viewport, pixels per mm at the table
const v3 = new THREE.Vector3(), ray = new THREE.Vector3();
function toTable(px, py, z = 0) {
  v3.set(px / W * 2 - 1, 1 - py / H * 2, .5).unproject(cam);
  ray.copy(v3).sub(cam.position);
  const t = (z - cam.position.z) / ray.z;
  return { x: cam.position.x + ray.x * t, y: cam.position.y + ray.y * t };
}
function toScreen(x, y, z = 0) { v3.set(x, y, z).project(cam); return { x: (v3.x + 1) / 2 * W, y: (1 - v3.y) / 2 * H }; }

// Finds each film's place in the space its screen's text leaves free.
function layout() {
  W = innerWidth; H = innerHeight;
  P = Math.min(H / 96, W / Math.min(135, 28.5 + .0905 * W));
  const dpr = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
  const D = H / P / 2 / Math.tan(13 * Math.PI / 180);
  cam.aspect = W / H; cam.near = D * .3; cam.far = D * 2;
  cam.position.set(0, -D * .164, D * .9865); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  G.view.value.set(W / P / 2, H / P / 2); eye2.aspect = W / H;
  journey.resize(W, H, Math.min(dpr, W < 700 ? 2 : 1.6)); photo.u.size.value.set(W, H);
  const n = Math.min(1600, Math.ceil(GLASS * 2 * P * 1.05 * dpr * 1.2 / 2) * 2);
  field.setSize(n, n);
  const phone = W < 700, reach = OUTER * P * 1.05;
  // a new window size keeps the screen you are on
  const here = clamp(Math.round(S), 0, LAST), was = screens[here].top !== undefined ? yOf(screens[here].stop) : undefined, rested = was !== undefined && Math.abs(target() - screens[here].stop) < .15;
  screens.forEach(s => { s.top = s.el.offsetTop; });
  if (glide) glide.to = yOf(screens[glide.idx].stop);
  else if (rested && Math.abs(was - yOf(screens[here].stop)) > 1) scrollTo(0, yOf(screens[here].stop));
  for (const s of screens) {
    const flow = getComputedStyle(s.pin).position !== 'fixed';
    s.rects = s.blocks.map(b => { const r = b.getBoundingClientRect(); return { x0: r.left, x1: r.right, y0: r.top + (flow ? scrollY : 0), y1: r.bottom + (flow ? scrollY : 0), head: !!b.closest('.head') }; }).filter(r => r.x1 > r.x0);
    s.flow = flow;
    if (!s.film) continue;
    const gap = Math.max(16, H * .026) / P;
    const f = s.film.frames[s.rest], focus = { ...f.focus, ...s.focus }, tilt = phone ? s.tilt * .75 : s.tilt;
    const c = Math.cos(tilt), k = Math.sin(tilt);
    focus.y = clamp(focus.y, .30, .70); // no rebate in the glass at rest
    let lo = -Infinity, hi = Infinity; // limits for the strip's edges along its normal
    for (const r of s.rects) for (const x of [r.x0, r.x1]) {
      const q = toTable(x, r.head ? r.y1 : r.y0), d = -k * q.x + c * q.y;
      if (r.head) hi = Math.min(hi, d - gap - 1.5); else lo = Math.max(lo, d + gap);
    }
    const scale = Math.min(phone ? 1.3 : 1.06, (hi - lo) / WIDTH);
    const fx = (f.x + (focus.x - .5) * FRAME[0]) * scale, fy = (.5 - focus.y) * FRAME[1] * scale;
    const wx = toTable((phone ? .5 : s.at) * W, H / 2).x;
    let best = null;
    for (let i = 0; i <= 24; i++) { // the loupe has to have room at its resting point, too
      const m = mix(lo + WIDTH / 2 * scale, hi - WIDTH / 2 * scale, i / 24);
      const along = (wx + k * (m + fy)) / c - fx;
      const pose = { x: along * c - m * k, y: along * k + m * c, r: tilt, s: scale };
      const p = toScreen(wx, pose.y + fx * k + fy * c), out = clear(p, s, reach);
      const cost = Math.hypot(out.x - p.x, out.y - p.y) + Math.abs(i / 24 - .5) * 30;
      if (!best || cost < best.cost) best = { cost, pose, p: out };
    }
    s.pose = best.pose; s.point = best.p;
  }
  setPose(liminal.obj, screens[0].pose, 0); follow();
  engrave(false);
  for (const l of labels) l.w = l.h = undefined;
  // where the scene is drawn: beside the text, or above it on a phone
  const words = screens.slice(1, LAST).flatMap(s => s.rects), right = Math.max(...words.map(r => r.x1)), up = Math.min(...words.map(r => r.y0));
  stage = phone || W < H ? { x0: W * .035, x1: W * .965, y0: H * .08, y1: up - 14 } : { x0: Math.max(right + W * .03, W * .36), x1: W * .975, y0: H * .06, y1: H * .95 };
  journey.hush.set(...(phone || W < H ? [0, 0, up - 60, 70] : [right + W * .01, W * .16, 0, 0]));
  wake();
}
// Slides a circle out of the text of a screen, so that the loupe never covers words.
function clear(p, s, reach) {
  const q = { ...p }, pad = 18, dy = s.flow ? -scrollY : 0;
  for (let k = 0; k < 6; k++) for (const r of s.rects) {
    const y0 = r.y0 + dy, y1 = r.y1 + dy, nx = clamp(q.x, r.x0, r.x1), ny = clamp(q.y, y0, y1);
    let dx = q.x - nx, dy2 = q.y - ny; const d = Math.hypot(dx, dy2), need = reach + pad;
    if (d >= need) continue;
    if (d < 1) { q.y = r.head ? y1 + need : y0 - need; continue; }
    q.x += dx / d * (need - d); q.y += dy2 / d * (need - d);
  }
  return q;
}

// State. Everything on the table follows from the scroll position S and the loupe's pixel position.
let S = 0, T = 0, last = 0, running = false, intro = 0, ready = false, started = false, glide = null;
let deep = 0, plunge = 0, dive = null, holding = false, lit = 0, inside = false, twist = 0, spin = 0, ink = 1;
const at = { x: 0, y: 0 }, aim = { x: 0, y: 0 };
let mode = 'rest'; // who leads the loupe: rest, pointer or keys

const target = () => {
  const y = scrollY;
  for (let i = 0; i < LAST; i++) if (y < screens[i + 1].top) return i + clamp((y - screens[i].top) / (screens[i + 1].top - screens[i].top), 0, 1);
  return LAST;
};
const yOf = s => {
  if (s >= LAST) return screens[LAST].top;
  const i = clamp(Math.floor(s), 0, LAST - 1);
  return mix(screens[i].top, screens[i + 1].top, s - i);
};
const bezier = (x1, y1, x2, y2) => {
  const at = (a, b, t) => (((1 - 3 * b + 3 * a) * t + 3 * b - 6 * a) * t + 3 * a) * t;
  const dt = (a, b, t) => (3 * (1 - 3 * b + 3 * a) * t + 2 * (3 * b - 6 * a)) * t + 3 * a;
  return x => {
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 8; i++) {
      const e = at(x1, x2, t) - x, d = dt(x1, x2, t);
      if (Math.abs(e) < 1e-5) break;
      if (e > 0) hi = t; else lo = t;
      t = d > 1e-4 ? clamp(t - e / d, lo, hi) : (lo + hi) / 2;
    }
    return at(y1, y2, t);
  };
};
const stepEase = bezier(.37, 0, .63, 1);
function stepTo(idx, focus) {
  const goal = screens[idx].stop;
  start();
  mode = 'rest'; travel = 0; table.style.cursor = 'default'; holding = false;
  glide = { idx, from: scrollY, to: yOf(goal), t0: performance.now(), ms: clamp(1400 + Math.abs(goal - target()) * 2600, 2200, 4400), focus };
  wake();
}
const origin = new THREE.Vector3(); // the followed pixel on the table, where the scene below it hangs
function follow() { liminal.obj.updateMatrixWorld(); origin.copy(spotOf(D.photo.cropX, D.photo.cropY)); journey.root.position.copy(origin); journey.root.updateMatrixWorld(true); }
const setPose = (o, p, along) => {
  o.position.set(p.x + Math.cos(p.r) * along, p.y + Math.sin(p.r) * along, 0);
  o.rotation.z = p.r; o.scale.set(p.s, p.s, 1);
};
const spotOf = (x, y) => new THREE.Vector3(FOLLOWED.x + (x - .5) * FRAME[0], (.5 - y) * FRAME[1], 0).applyMatrix4(liminal.obj.matrixWorld); // a place in the photo, on the table

// The rim's words change with how deep you look.
function engrave(deeper) {
  inside = deeper;
  loupe.write(inside ? [{ text: 'Dye clouds', at: 0 }, { text: `${dive.f.micro.fovMm} mm of film across`, at: 180, side: 'bottom' }] : rim, P * Math.min(devicePixelRatio || 1, 2), clamp(15.5 / P, 1.72, 2.3));
}

function pictureAt(p) { // the frame nearest to a point on the table
  let best = null;
  const o = liminal.obj;
  liminal.frames.forEach(f => {
    const spot = new THREE.Vector3(f.x + (f.micro.x - .5) * FRAME[0], (.5 - f.micro.y) * FRAME[1], 0).applyMatrix4(o.matrixWorld);
    const mid = new THREE.Vector3(f.x, 0, 0).applyMatrix4(o.matrixWorld), d = Math.hypot(mid.x - p.x, mid.y - p.y);
    if (!best || d < best.d) best = { f, d, spot, scale: o.scale.x };
  });
  return best && best.d < 45 ? best : null;
}

function wake() { if (!running) { running = true; last = 0; requestAnimationFrame(frame); } }

// The camera: above the table at first, then level with it, and from there down along the light.
const HERO = Math.atan2(.9865, .164), RAD = Math.PI / 180, local = (x, y, z) => new THREE.Vector3(x, -z, y);
function aimCamera(from) {
  const D0 = cam.position.length(), v = view(Math.max(S, 1)), t = ease(S, .50, .97), swing = ease(S, .36, .68);
  const w = stage.x1 - stage.x0, h = stage.y1 - stage.y0, unit = Math.min(w / v.w, h / v.h); // CSS pixels per unit
  const dist = Math.exp(mix(Math.log(D0), Math.log(H / unit / 2 / Math.tan(13 * RAD)), t));
  const pitch = mix(HERO, v.pitch * RAD, swing), yaw = mix(0, v.yaw * RAD, swing);
  const goal = local(...v.at).multiplyScalar(t).add(new THREE.Vector3(from.x, from.y, 0).multiplyScalar(ease(S, .30, .60)));
  eye2.position.copy(goal).add(local(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist));
  eye2.up.set(0, 0, 1); eye2.lookAt(goal); eye2.near = dist * .3; eye2.far = dist * 3;
  eye2.setViewOffset(W, H, -((stage.x0 + stage.x1) / 2 - W / 2) * t, -((stage.y0 + stage.y1) / 2 - H / 2) * t, W, H);
  eye2.updateMatrixWorld();
}
function place3(p, out) { // a point of the scene below the table, in CSS pixels
  v3.set(...p).applyMatrix4(journey.root.matrixWorld).project(eye2);
  out.x = (v3.x + 1) / 2 * W; out.y = (1 - v3.y) / 2 * H; return out;
}

function frame(now) {
  const dt = last ? Math.min((now - last) / 1000, .05) : 1 / 60; last = now;
  let busy = false;
  // goes towards a value and reports whether it is there yet
  const to = (v, goal, rate, eps) => { if (Math.abs(goal - v) < eps) return goal; busy = true; return v + (goal - v) * (1 - Math.exp(-dt * rate)); };

  if (glide) {
    const u = clamp((now - glide.t0) / glide.ms, 0, 1), k = stepEase(u);
    scrollTo(0, mix(glide.from, glide.to, k));
    if (u < 1) busy = true;
    else { const done = glide; glide = null; if (done.focus) screens[done.idx].step?.focus({ preventScroll: true }); }
  }
  T = target();
  S = to(S, T, 11, 2e-4); scroll.value = S;
  if (ready && intro < 1) { intro = Math.min(1, intro + dt / 2.6); busy = true; }
  words();
  renderer.autoClear = true;
  if (S < 1.4) busy = tableScreen(dt, to) || busy; else renderer.setClearColor(0, 1);
  if (S > 6) { // the finished pixel, and the photo around it
    const u = photo.u, spot = place3([0, TILE.y, 0], {}), size = Math.abs(place3([TILE.size / 2, TILE.y, 0], {}).x - spot.x) * 2;
    const box = $('.stage', screens[LAST].el).getBoundingClientRect(), early = Math.max(0, screens[LAST].el.getBoundingClientRect().top), wide = Math.min(box.width, box.height * 1.5), f = ease(S, 6.48, 6.89);
    const end = wide / photo.wide, turn = -.022 * ease(S, 6.6, 7);
    u.k.value = Math.exp(mix(Math.log(size), Math.log(end), f)); u.turn.value = turn;
    // the pixel wanders to its place in the photo, where that will be when the page has got there, while the photo shrinks around it
    const dx = (D.photo.cropX - .5) * wide, dy = (D.photo.cropY - .5) * wide * 2 / 3, g = 1 - (1 - f) * (1 - f), c = Math.cos(turn), s = Math.sin(turn);
    u.at.value.set(mix(spot.x, (box.left + box.right) / 2 + c * dx - s * dy, g), mix(spot.y, (box.top + box.bottom) / 2 - early + s * dx + c * dy, g));
    u.open.value = Math.exp(mix(Math.log(.35), Math.log(9000), ease(S, 6.48, 6.70)));
    if (S < 6.48) u.open.value = .01;
    u.fill.value = clamp((S - 6.17) / .08, 0, 1); u.flip.value = clamp((S - 6.29) / .09, 0, 1); u.dawn.value = ease(S, 6.54, 6.78);
    G.lamp.value = ease(S, 6.70, 6.90);
    renderer.setRenderTarget(null); renderer.render(photo.scene, eye);
  }
  if (S > .5 && S < 6.8) {
    if (S >= 1.4) aimCamera(origin);
    if (S >= 1.4 && S <= 6) { renderer.setRenderTarget(null); renderer.clear(); }
    journey.render(eye2, 1 - ease(S, 6.41, 6.49));
  }
  label();
  if (busy) requestAnimationFrame(frame); else running = false;
}

function tableScreen(dt, to) {
  let busy = false;
  const go = (...a) => { const v = to(...a); if (v !== a[1]) busy = true; return v; };
  const scr = screens[0], reach = OUTER * P * 1.05;
  setPose(liminal.obj, scr.pose, intro < 1 ? (1 - ease(Math.min(1, intro * 1.7))) * 46 : 0);
  follow();

  // where the loupe wants to be
  if (mode === 'rest') { aim.x = scr.point.x; aim.y = scr.point.y; if (intro < 1) aim.x += (1 - ease(Math.min(1, intro * 1.7))) * W * .16; }
  const goal = mode === 'rest' ? aim : clear(aim, scr, reach), rate = mode === 'rest' ? 9 : 16;
  at.x = go(at.x, goal.x, rate, .05); at.y = go(at.y, goal.y, rate, .05);
  if (mode === 'pointer') table.style.cursor = Math.hypot(goal.x - pointer.x, goal.y - pointer.y) > 8 ? 'default' : 'none';

  // looking deeper: held down, to the grain
  const c = toTable(at.x, at.y), pos = toTable(at.x, at.y, HEIGHT);
  if (holding && !dive) { dive = pictureAt(c); if (dive) dive.from = c; else holding = false; }
  const way = holding && dive ? 1 : 0;
  if (plunge !== way) { plunge = way ? Math.min(1, plunge + dt / 1.7) : Math.max(0, plunge - dt / .8); busy = true; }
  deep = ease(plunge);
  if (!holding && deep === 0) dive = null;
  const base = 1.9;
  let mag = base, cx = c.x, cy = c.y;
  if (dive) {
    mag = base * Math.pow(2 * GLASS / (dive.f.micro.fovMm * .97 * dive.scale) / base, deep);
    const k = base / mag * (1 - ease(deep, 0, .7));
    cx = dive.spot.x + (dive.from.x - dive.spot.x) * k + (c.x - dive.from.x) * (deep < 1e-3 ? 1 : 1 / Math.pow(mag / base, .9));
    cy = dive.spot.y + (dive.from.y - dive.spot.y) * k + (c.y - dive.from.y) * (deep < 1e-3 ? 1 : 1 / Math.pow(mag / base, .9));
  }
  // scrolling: to the followed pixel, down to its pixels and into it, while the lamp under the table goes out
  const over = ease(S, .06, .26), near = ease(S, .10, .50);
  mag *= Math.pow(2600 / base, near);
  cx = mix(cx, origin.x, over); cy = mix(cy, origin.y, over); pos.x = mix(pos.x, origin.x, over); pos.y = mix(pos.y, origin.y, over);
  G.dive.value = near; G.single.value = ease(S, .47, .53); G.lamp.value = 1 - ease(S, .16, .44);
  G.zoom.value = deep;
  G.print.value = intro < 1 ? ease(intro, .55, .95) : 1;
  busy = liminal.step(dt, false) || busy;

  // the rim: fade out, change, turn into place
  if (deep > .55 !== inside) { ink = Math.max(0, ink - dt * 9); busy = true; if (!ink) { engrave(!inside); twist = .22; spin = 0; } }
  else if (ink < 1) { ink = Math.min(1, ink + dt * 6); busy = true; }
  if (twist || spin) { spin += (-120 * twist - 15 * spin) * dt; twist += spin * dt; busy = true; if (Math.abs(twist) < 4e-4 && Math.abs(spin) < 4e-3) twist = spin = 0; }
  lit = go(lit, document.activeElement === table && table.matches(':focus-visible') ? 1 : 0, 14, .004);
  aimCamera(origin);
  const u = loupe.u;
  u.ink.value = ink * (1 - ease(S, .12, .32)); u.twist.value = twist; u.focus.value = lit; u.eye.value.copy(eye2.position);
  loupe.obj.position.set(pos.x, pos.y, 0);
  scene.background.copy(white).multiplyScalar(G.lamp.value);

  // what the loupe sees, then the table with the loupe on it
  G.lens.value = 1; loupe.obj.visible = false;
  const h = GLASS * 1.2 / mag;
  eye.position.x = cx; eye.position.y = cy; eye.left = eye.bottom = -h; eye.right = eye.top = h; eye.updateProjectionMatrix();
  renderer.setRenderTarget(field); renderer.render(scene, eye);
  renderer.setRenderTarget(null);
  G.lens.value = 0; loupe.obj.visible = true;
  renderer.render(scene, eye2);
  supply();
  return busy;
}

// Text comes and goes with the scroll position.
function words() {
  for (const s of screens) {
    const [a, b, c, d] = s.text, v = S < b ? ease(S, a, b) : 1 - ease(S, c, d);
    if (s.shown === v) continue;
    s.shown = v; s.pin.style.opacity = v; s.pin.classList.toggle('off', v < .02);
  }
}

// Quantities in the scene: where, when and what
const num = (v, n = 2) => v.toFixed(n), three = a => a.map(v => num(v, 3)).join('&ensp;'), { points: Q } = journey, HAL = D.halation;
const labels = [
  { p: [4, -52, 0], S: [.80, .86, 1.3, 1.36], t: `${three(D.input.rgb2020)}<br><small>linear RGB</small>` },
  { p: [Q.X(0), -104, 0], S: [.94, .99, 1.28, 1.34], t: '380 nm', a: .5 }, { p: [Q.X(80), -104, 0], S: [.94, .99, 1.28, 1.34], t: '780 nm', a: .5 },
  { p: [48, Q.YB + 7, 0], S: [1.62, 1.68, 2.34, 2.42], t: `${num(D.layers.E[2])}<br><small>blue layer</small>` },
  { p: [48, Q.YF + 3, 0], S: [1.68, 1.74, 2.34, 2.42], t: '<small>yellow filter</small>' },
  { p: [48, Q.YG + 7, 0], S: [1.80, 1.86, 2.34, 2.42], t: `${num(D.layers.E[1])}<br><small>green layer</small>` },
  { p: [48, Q.YR + 7, 0], S: [1.92, 1.98, 2.34, 2.42], t: `${num(D.layers.E[0])}<br><small>red layer</small>` },
  { p: [48, Q.YR - 9, 0], S: [1.96, 2.02, 2.34, 2.42], t: '<small>relative to<br>mid grey</small>' },
  { p: [-50, Q.BACK, Q.SZ], S: [2.52, 2.62, 3.20, 3.30], t: `${num(HAL.dMm, 3)} mm<br><small>film base</small>`, a: .5, dy: 26 },
  { p: [0, Q.BACK - 11, Q.SZ], S: [2.86, 2.94, 3.20, 3.30], t: `${num(HAL.rcMm, 3)} mm <small>ring radius</small>`, a: .5 },
  { p: [0, Q.BACK - 11, Q.SZ], S: [2.92, 3.00, 3.20, 3.30], t: `+${num(HAL.Ehalo[0])} <small>red</small>&ensp;+${num(HAL.Ehalo[1])} <small>green</small>&ensp;+${num(HAL.Ehalo[2])} <small>blue exposure</small>`, a: .5, dy: 26 },
  { p: [12, Q.HD.y + 60, 0], S: [3.74, 3.82, 4.20, 4.28], t: `${num(HAL.Etotal[0])} <small>red</small><br>${num(HAL.Etotal[1])} <small>green</small><br>${num(HAL.Etotal[2])} <small>blue<br>exposure with scatter<br>and halation</small>` },
  ...[0, 1, 2].map(c => ({ p: Q.threadEnds[c], S: [3.90, 3.96, 4.26, 4.34], t: `${num(D.development.density[c])}<br>${['cyan', 'magenta', 'yellow'][c]}`, dx: [-20, -42, -24][c], dy: c === 1 ? -64 : -36, a: .5 })),
  ...[2, 1, 0].map(c => ({ p: [36, Q.LAYER[c], -18], S: [4.84, 4.92, 5.18, 5.26], t: `${D.grain.developedInPixel[c]} of ${D.grain.inPixel[c]}<br><small>developed</small>`, dx: 12 })),
  { p: [0, Q.LAYER[0] - 27, 10], S: [4.50, 4.58, 5.18, 5.26], t: `<small>pixel</small> ${num(D.photo.pixelUm, 1)} µm`, a: .5 },
  ...[2, 1, 0].map(c => ({ p: [Q.reads[c] + 2, Q.YS - 9, 0], S: [6.02, 6.07, 6.14, 6.20], t: `${num(D.scan.D[c])} <small>D</small>` })),
  { p: [TILE.size / 2 + 3, TILE.y, 0], S: [6.18, 6.21, 6.28, 6.31], t: '<small>negative</small>' },
  { p: [TILE.size / 2 + 3, TILE.y, 0], S: [6.36, 6.39, 6.45, 6.48], t: `${three(D.scan.linear2020orWorking)}<br><small>linear RGB</small>` },
].map(l => { const el = document.createElement('span'); el.innerHTML = l.t; $('#labels').append(el); return { a: 0, dx: 0, dy: 0, ...l, el }; });
function label() {
  for (const l of labels) {
    const [a, b, c, d] = l.S, v = S < b ? ease(S, a, b) : 1 - ease(S, c, d);
    if (l.shown !== v) { l.shown = v; l.el.style.opacity = v; l.el.style.visibility = v ? 'visible' : 'hidden'; }
    if (!v) continue;
    l.w ??= l.el.offsetWidth; l.h ??= l.el.offsetHeight / 2 + 4; const q = place3(l.p, {});
    l.el.style.transform = `translate(${clamp(q.x + l.dx - l.a * l.w, 8, W - l.w - 8).toFixed(1)}px, ${clamp(q.y + l.dy, l.h, H - l.h).toFixed(1)}px) translateY(-50%)`;
  }
}

// After the first move: the rest of the film, and the pixels around the followed one.
function supply() {
  if (!started || liminal.asked) return;
  liminal.asked = true;
  const order = [...liminal.frames].sort((a, b) => Math.abs(a.x - FOLLOWED.x) - Math.abs(b.x - FOLLOWED.x));
  for (const slot of ['neg', 'a', 'micro']) for (const f of order) liminal.fill(f, slot);
}

// Input
const pointer = { x: 0, y: 0 };
let travel = 0, finger = null;
const start = () => { if (!started) { started = true; wake(); } };
const lead = (px, py) => { mode = 'pointer'; aim.x = px; aim.y = py; };
addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  const d = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y);
  pointer.x = e.clientX; pointer.y = e.clientY;
  start();
  if (S > .05) return;
  if (mode !== 'pointer') { travel += Math.min(d, 60); if (travel < 24) return; aim.x = at.x; aim.y = at.y; }
  lead(pointer.x, pointer.y);
  wake();
});
table.addEventListener('pointerdown', e => {
  start();
  if (S > .05) return;
  if (e.pointerType === 'touch') {
    const near = Math.hypot(e.clientX - at.x, e.clientY - at.y) < OUTER * P * 1.05;
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: near ? at.x - e.clientX : 0, dy: near ? at.y - e.clientY : -8 * P, moved: false };
    if (near) finger.timer = setTimeout(() => { if (finger && !finger.moved) { finger.held = holding = true; wake(); } }, 260);
    return;
  }
  if (e.button) return;
  holding = true; wake();
});
table.addEventListener('pointermove', e => {
  if (!finger || e.pointerId !== finger.id) return;
  if (!finger.moved && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < 7) return;
  if (!finger.moved) { finger.moved = true; clearTimeout(finger.timer); }
  lead(e.clientX + finger.dx, e.clientY + finger.dy); wake();
});
const release = e => {
  if (finger && e?.pointerId === finger.id) {
    clearTimeout(finger.timer);
    if (e.type === 'pointerup' && !finger.moved && !finger.held) lead(finger.x + finger.dx, finger.y + finger.dy);
    finger = null;
  }
  if (holding) holding = false;
  wake();
};
for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, release);
table.addEventListener('contextmenu', e => { if (touch) e.preventDefault(); });

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
table.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || S > .05) return;
  const d = ARROWS[e.key];
  if (d) {
    if (mode !== 'keys') { aim.x = at.x; aim.y = at.y; }
    mode = 'keys'; travel = 0;
    const k = (e.shiftKey ? 1.5 : 5) * P;
    const m = OUTER * P * .5; // most of the loupe stays in sight
    aim.x = clamp(aim.x + d[0] * k, m, W - m); aim.y = clamp(aim.y + d[1] * k, m, H - m);
  } else if (e.key === ' ' || e.key === 'Enter') holding = true;
  else return;
  e.preventDefault(); start(); wake();
});
table.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { holding = false; e.preventDefault(); wake(); } });
for (const n of ['focus', 'blur']) table.addEventListener(n, () => { if (n === 'blur') holding = false; wake(); });

// Stepping between screens, and cancelling on manual scroll.
const cancelGlide = () => { glide = null; };
for (const n of ['wheel', 'touchstart']) addEventListener(n, cancelGlide, { passive: true });
addEventListener('keydown', e => {
  if (glide && /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(e.key)) cancelGlide();
});
for (const s of screens) s.step?.addEventListener('click', e => {
  const id = e.currentTarget.getAttribute('href')?.slice(1);
  const idx = screens.findIndex(x => x.el.id === id);
  if (idx < 0) return;
  e.preventDefault();
  if (e.detail) e.currentTarget.blur();
  stepTo(idx, e.detail === 0);
});

addEventListener('scroll', () => {
  start();
  if (Math.abs(target() - S) > .1 || mode === 'rest') { mode = 'rest'; travel = 0; table.style.cursor = 'default'; if (!finger) holding = false; }
  wake();
}, { passive: true });
// Tabbing to something on another screen goes there.
screens.forEach(s => s.pin.addEventListener('focusin', e => {
  if (glide || s.flow || !e.target.matches(':focus-visible') || Math.abs(target() - s.stop) < .15) return;
  scrollTo({ top: yOf(s.stop), behavior: 'smooth' });
}));
canvas.addEventListener('webglcontextlost', () => document.documentElement.classList.remove('table'));
canvas.addEventListener('webglcontextrestored', () => { document.documentElement.classList.add('table'); layout(); });
new ResizeObserver(layout).observe(document.documentElement);
addEventListener('resize', layout);

// The first screen: the negatives and the one print the loupe rests on, everything else after the first move.
layout();
S = T = target();
at.x = screens[0].point.x + W * .16; at.y = screens[0].point.y;
if (S > .5) { intro = 1; started = true; }
await Promise.all([...liminal.frames.map(f => liminal.fill(f, 'neg')), liminal.fill(FOLLOWED, 'a')]);
ready = true;
document.documentElement.classList.add('ready');
wake();
{ // the pixels around the followed one, at full size
  const [mid, fine] = await Promise.all([loader('img/patch-mid.webp'), loader('img/patch-out.png')]);
  fine.minFilter = fine.magFilter = THREE.NearestFilter; fine.generateMipmaps = false; fine.needsUpdate = true;
  Object.assign(photo.u.mid, { value: mid }); photo.u.fine.value = fine; photo.u.pos.value = FOLLOWED.u.a.value;
  FOLLOWED.u.mid.value = mid; FOLLOWED.u.fine.value = fine;
  [mid, fine].forEach(t => renderer.initTexture(t)); renderer.compile(photo.scene, eye); // no hitch when the photo first appears
  wake();
}
