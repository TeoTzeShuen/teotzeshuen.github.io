import * as THREE from 'three';
import { G, ROOM, HASH, multiply } from './light.js';

// The loupe, in millimetres: glass, a printed collar around it, and a knurled grip.
export const GLASS = 16, OUTER = 23.5, HEIGHT = 13.7;
const TYPE = [17.8, 21.3]; // the collar's printed band
const SHEET = 21.6; // half the side of the collar's print sheet

// Runs of [radius, height]; the surface is smooth within a run and has an edge between runs.
const PROFILE = [
  [[16, 12.6], [16, 13.7]],
  [[16, 13.7], [16.1, 14.25], [16.35, 14.55], [16.75, 14.6]], // retaining ring
  [[16.75, 14.6], [16.9, 14.45], [16.95, 13.9]],
  [[16.95, 13.9], [17.4, 13.9]], // groove
  [[17.4, 13.9], [17.45, 14.6], [17.65, 14.75]],
  [[17.65, 14.75], [21.35, 14.25]], // collar
  [[21.35, 14.25], [21.75, 13.85]], // polished edge
  [[21.75, 13.85], [21.8, 13.2]],
  [[21.8, 13.2], [21.95, 13.55], [22.3, 13.5], [22.9, 13], [23.3, 12.1], [23.5, 10.6], [23.5, 2.6], [23.2, 2.0]], // grip
  [[23.2, 7], [22.7, 6.7]],
  [[22.7, 6.7], [22.7, .4], [22.6, 0]], // skirt
];

function body() {
  const N = 256, pos = [], nor = [], idx = [];
  for (const run of PROFILE) {
    const seg = run.slice(1).map((p, i) => { const dr = p[0] - run[i][0], dz = p[1] - run[i][1], l = Math.hypot(dr, dz); return [-dz / l, dr / l]; });
    const n = run.map((_, i) => { const a = seg[Math.max(i - 1, 0)], b = seg[Math.min(i, seg.length - 1)], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y); return [x / l, y / l]; });
    const start = pos.length / 3;
    run.forEach(([r, z], i) => { for (let k = 0; k <= N; k++) { const t = k / N * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); pos.push(r * c, r * s, z); nor.push(n[i][0] * c, n[i][0] * s, n[i][1]); } });
    for (let i = 0; i < run.length - 1; i++) for (let k = 0; k < N; k++) { const a = start + i * (N + 1) + k, b = a + N + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export function makeLoupe() {
  const obj = new THREE.Group();
  const sheet = document.createElement('canvas'), x = sheet.getContext('2d');
  let print = new THREE.CanvasTexture(sheet);
  const u = {
    // glass
    view: { value: null }, lamp: G.lamp, only: G.only, single: G.single, eye: { value: new THREE.Vector3() },
    // collar
    sheet: { value: print }, ink: { value: 1 }, twist: { value: 0 }, focus: { value: 0 },
  };
  const world = (names, set) => `varying vec3 ${names}; void main() { q = position; ${set} vec4 v = modelMatrix * vec4(position, 1.); w = v.xyz; gl_Position = projectionMatrix * viewMatrix * v; }`;

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(130, 130), new THREE.ShaderMaterial({
    ...multiply,
    vertexShader: 'varying vec2 q; void main() { q = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 q; void main() {
      float a = .52 * (1. - smoothstep(20.5, 25.5, length(q - vec2(.2, -.4)))) + .17 * (1. - smoothstep(17., 34., length(q - vec2(1.6, -3.)))) + .05 * (1. - smoothstep(20., 52., length(q - vec2(3., -6.))));
      gl_FragColor = vec4(1. - a * vec3(.90, .96, 1.), 1.); }`,
  }));

  const metal = new THREE.Mesh(body(), new THREE.ShaderMaterial({
    transparent: true, // only so that it is drawn after the film
    uniforms: u, vertexShader: world('q, n, w', 'n = normal;'),
    fragmentShader: `varying vec3 q, n, w; uniform vec3 eye; uniform sampler2D sheet; uniform float ink, twist, focus, lamp, single; uniform vec3 only;
    ${ROOM} ${HASH}
    void main() {
      float r = length(q.xy), t = atan(q.y, q.x);
      vec3 N = normalize(n), V = normalize(eye - w), R = vec3(q.xy / r, 0.), T = vec3(-R.y, R.x, 0.);
      bool collar = r > 17.65 && r < 21.35, edge = r >= 21.35 && r < 21.78, grip = r >= 21.8;
      vec3 c = vec3(0.); float f;
      if (grip) { // straight knurling
        float k = t * 132., fine = smoothstep(.9, .35, fwidth(k) / 3.1416) * smoothstep(21.95, 22.2, r), groove = smoothstep(.1, -.75, cos(k));
        N = normalize(N + T * clamp(sin(k) * 1.6, -1., 1.) * .34 * fine);
        f = .055 + .5 * pow(1. - clamp(dot(N, V), 0., 1.), 5.);
        c = (vec3(.0065) * (1. + .8 * N.z) + room(reflect(-V, N), .22) * f) * (1. - .88 * groove * fine) * smoothstep(22., 22.25, r);
      } else if (collar) { // turned face: fine circular grooves spread the reflections along the radius
        for (int i = -3; i <= 3; i++) {
          vec3 M = normalize(N + R * (float(i) * .13 + .06 * (hash(vec2(floor(r * 26.), float(i))) - .5)));
          c += room(reflect(-V, M), .30) * exp(-float(i * i) * .10);
        }
        f = .034; c = c / 5.2 * f * (.90 + .2 * hash(vec2(floor(r * 34.), 3.))); c = c / (1. + c * 14.) + .0075; // never so bright that the type drowns
        // white paint, filled into the engraving
        float a = twist, cs = cos(a), sn = sin(a); vec2 s = mat2(cs, sn, -sn, cs) * q.xy / ${(SHEET * 2).toFixed(1)} + .5;
        vec3 k = texture2D(sheet, s).rgb * ink;
        float lit = .92 + .08 * smoothstep(-20., 20., q.y - q.x);
        c = mix(c, vec3(.89, .85, .77) * lit, k.r);
      } else if (edge) {
        c = room(reflect(-V, N), .10) * .42 + .01;
        c = mix(c, vec3(1., .30, .04), focus);
      } else { // retaining ring and grooves
        c = room(reflect(-V, N), .12) * (.05 + .6 * pow(1. - clamp(dot(N, V), 0., 1.), 5.)) * 1.5 + .004;
        if (r > 16.9 && r < 17.45) c *= .35;
      }
      c *= lamp + .05 * (1. - lamp);
      c += only * single * (.9 * smoothstep(17.6, 16., r) * smoothstep(12., 13.7, q.z) + .05 * smoothstep(21.8, 16.5, r) * (.6 + .8 * hash(vec2(floor(r * 34.), 3.)))) * (1. - lamp); // lit by the glass
      gl_FragColor = vec4(c, 1.);
      #include <colorspace_fragment>
    }`,
  }));

  const glass = new THREE.Mesh(new THREE.CircleGeometry(GLASS + .05, 128).translate(0, 0, HEIGHT), new THREE.ShaderMaterial({
    transparent: true, uniforms: { ...u, zoom: G.zoom }, vertexShader: world('q, w', ''),
    fragmentShader: `varying vec3 q, w; uniform vec3 eye; uniform sampler2D view; uniform float lamp, zoom; ${ROOM}
    vec3 look(vec2 p) { return texture2D(view, clamp(p / 1.2 * .5 + .5, .002, .998)).rgb; }
    void main() {
      vec2 p = q.xy / ${GLASS.toFixed(1)}; float r = length(p), r2 = r * r;
      vec2 o = r > 1e-4 ? p / r : vec2(0.);
      // a strong simple lens: more power towards the rim, then the bevel folds the outside in
      float s = r * (1. - .055 * r2) + .30 * (1. - .85 * zoom) * pow(smoothstep(.86, 1., r), 2.);
      vec3 c = vec3(0.), sum = vec3(0.);
      float spread = .0025 * r + .020 * r2 * r2 + .05 * smoothstep(.88, 1., r);
      for (int i = 0; i < 7; i++) { // red bends least, blue most
        float t = float(i) / 6.;
        vec3 k = max(vec3(1. - abs(t - .12) * 2.3, 1. - abs(t - .5) * 2.6, 1. - abs(t - .88) * 2.3), 0.);
        c += look(o * (s + (.5 - t) * spread)) * k; sum += k;
      }
      c /= sum;
      // the barrel shades the rim, more on the side of the lamp
      c *= 1. - .62 * smoothstep(.70, 1.02, r + .06 * dot(p, normalize(vec2(-.5, .7))));
      // reflections: front of the dome, and a faint upside-down one from its back
      vec3 V = normalize(eye - w);
      vec3 N = normalize(vec3(p * .50, 1.)), M = normalize(vec3(-p * .60, 1.));
      float f = .030 + .5 * pow(1. - clamp(dot(N, V), 0., 1.), 4.);
      c += room(reflect(-V, N), .05) * f * vec3(.90, .96, 1.10) * smoothstep(1.02, .9, r) * smoothstep(.35, 1., r) * .6 * lamp;
      c += room(reflect(-V, M), .22) * .006 * vec3(1.2, .8, 1.2) * smoothstep(1., .8, r) * smoothstep(.3, .9, r) * lamp;
      c += vec3(.75, .9, 1.) * .10 * lamp * smoothstep(.965, .985, r) * smoothstep(1.005, .985, r) * (.5 + .5 * dot(o, normalize(vec2(.5, -.7))));
      gl_FragColor = vec4(c, 1.);
      #include <colorspace_fragment>
    }`,
  }));
  shadow.renderOrder = 20; glass.renderOrder = 21; metal.renderOrder = 22;
  obj.add(shadow, glass, metal);

  // Sets type on the collar. Each item: text, at (degrees clockwise from the top), side ('top' reads clockwise,
  // 'bottom' the other way, so that both stand upright).
  function write(items, pxPerMm, size) {
    const side = Math.min(2048, Math.ceil(SHEET * 2 * pxPerMm * 1.35 / 4) * 4), K = side / (SHEET * 2);
    if (sheet.width !== side) { sheet.width = sheet.height = side; print.dispose(); print = new THREE.CanvasTexture(sheet); print.anisotropy = 8; u.sheet.value = print; }
    x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, side, side);
    x.setTransform(K, 0, 0, K, side / 2, side / 2);
    x.font = `500 ${size}px "Funnel Display"`; x.textBaseline = 'alphabetic'; x.fontKerning = 'normal';
    const mid = (TYPE[0] + TYPE[1]) / 2, cap = size * .70, gap = size * .045;
    items.forEach(({ text, at, side: way = 'top' }) => {
      const up = way === 'top', r = up ? mid - cap / 2 : mid + cap / 2, dir = up ? 1 : -1;
      const place = [...text].map((ch, i) => x.measureText(text.slice(0, i)).width + i * gap);
      const width = x.measureText(text).width + (text.length - 1) * gap;
      x.fillStyle = '#f00';
      const a0 = at * Math.PI / 180;
      [...text].forEach((ch, i) => {
        const cw = x.measureText(ch).width, a = a0 + dir * (place[i] + cw / 2 - width / 2) / mid;
        x.save(); x.rotate(a); x.translate(0, -r); if (!up) x.rotate(Math.PI); x.fillText(ch, -cw / 2, 0); x.restore();
      });
    });
    print.needsUpdate = true;
  }
  return { obj, u, write };
}
