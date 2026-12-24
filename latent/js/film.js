import * as THREE from 'three';
import { G, ROOM, HASH, multiply } from './light.js';

// All lengths are millimetres of real 35 mm film: 38 mm per frame, KS perforations of 1.98 x 2.8 mm every 4.75 mm.
export const WIDTH = 35, PITCH = 38, FRAME = [36, 24];

export const loader = async url => {
  // a second try, in case the connection hiccups
  const r = await fetch(url).catch(() => new Promise(ok => setTimeout(ok, 1500)).then(() => fetch(url)));
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const t = new THREE.Texture(await createImageBitmap(await r.blob()));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.wrapS = t.wrapT = url.includes('-micro') ? THREE.MirroredRepeatWrapping : THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
};
const blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
blank.needsUpdate = true;

// One picture: its negative, its print, the microscope render of one point, and the print's own pixels around another.
const PICTURE = `
uniform sampler2D neg, a, micro, mid, fine;
uniform vec3 on;   // how far the first three have faded in
uniform vec4 pixel; // the followed pixel: its place in the frame, the width of the frame in pixels, 1 if it is in this frame
uniform float dive; // 0: the print, 1: its pixels
uniform vec3 only;  // the colour the followed pixel has in the photo
uniform float single;
uniform vec3 spot; // the microscope render: its place in the frame and its field in mm
uniform vec3 base;
uniform float lens, print, zoom;
vec3 picture(vec2 uv) {
  vec2 i = vec2(uv.x, 1. - uv.y);
  vec3 c = mix(base * .82, texture2D(neg, i).rgb, on.x);
  if (lens > .5) {
    c = mix(c, texture2D(a, i).rgb, on.y * print);
    if (pixel.w * dive > 0.) {
      vec2 q = (i - pixel.xy) * vec2(1., 2. / 3.) * pixel.z, near = smoothstep(vec2(0.), vec2(60.), 360. - abs(q)), close = smoothstep(vec2(0.), vec2(4.), 32. - abs(q));
      c = mix(c, texture2D(mid, vec2(.5) + (q + .5) / 720. * vec2(1., 1.)).rgb, near.x * near.y * smoothstep(.12, .3, dive));
      c = mix(c, texture2D(fine, (floor(q + .5) + 32.5) / 64.).rgb, close.x * close.y * smoothstep(.45, .6, dive));
      c = mix(c, only, single);
    }
    vec2 m = (i - spot.xy) * vec2(36., 24.) / spot.z + .5;
    c = mix(c, texture2D(micro, m, 6. * (1. - smoothstep(.62, .97, zoom))).rgb, on.z * smoothstep(.35, .82, zoom));
  }
  return c;
}`;

function pictureUniforms(frame, base) {
  return {
    neg: { value: blank }, a: { value: blank }, micro: { value: blank }, mid: { value: blank }, fine: { value: blank },
    on: { value: new THREE.Vector3() }, pixel: { value: new THREE.Vector4() }, dive: G.dive, only: G.only, single: G.single, spot: { value: new THREE.Vector3(frame.micro.x, frame.micro.y, frame.micro.fovMm) },
    base: { value: base }, lens: G.lens, print: G.print, zoom: G.zoom, lamp: G.lamp,
  };
}

// Pictures of one film, loaded by variant. `slots` says which variant sits in which sampler.
class Pictures {
  constructor(group, slots, renderer, wake) {
    Object.assign(this, { group, slots, renderer, wake });
    const base = new THREE.Color(group.base);
    this.base = base;
    this.frames = group.frames.map(f => ({ ...f, u: pictureUniforms(f, base), fade: {} }));
    this.loading = new Map();
  }
  load(frame, variant) {
    const key = `${frame.id}-${variant}`;
    if (!this.loading.has(key)) {
      this.loading.set(key, loader(`img/${key}.webp`).then(t => {
        this.renderer.initTexture(t);
        return t;
      }).catch(e => { this.loading.delete(key); console.warn(e.message); return null; }));
    }
    return this.loading.get(key);
  }
  async fill(frame, slot, variant = this.slots[slot]) {
    if (!variant || !frame.variants.includes(variant)) return;
    const t = await this.load(frame, variant);
    if (!t || this.slots[slot] !== variant || !this.loading.has(`${frame.id}-${variant}`)) return;
    frame.u[slot].value = t;
    if (frame.fade[slot] === undefined) frame.fade[slot] = 0;
    this.wake();
  }
  // Fades in what has arrived. Returns true while something still changes.
  step(dt, instant) {
    let busy = false;
    for (const f of this.frames) ['neg', 'a', 'micro'].forEach((s, i) => {
      if (f.fade[s] === undefined) { f.u.on.value.setComponent(i, 0); return; }
      if (f.fade[s] < 1) { f.fade[s] = instant ? 1 : Math.min(1, f.fade[s] + dt * 2.6); busy = true; }
      f.u.on.value.setComponent(i, f.fade[s]);
    });
    return busy;
  }
}

// Film lies flat and curls up towards its cut ends.
const CURL = `uniform float len;
float lift(float x) { float e = max(abs(x) - len * .5 + 30., 0.); return e * e * .019; }
float slope(float x) { return max(abs(x) - len * .5 + 30., 0.) * .038 * sign(x); }`;
// `p` is the place on the film in the strip's shader and within the picture in the frames' shader.
const filmVertex = p => `${CURL} varying vec2 p; varying vec3 n, e;
void main() {
  p = ${p};
  vec3 q = vec3(position.xy, lift(position.x));
  n = normalize(mat3(modelMatrix) * vec3(-slope(position.x), position.y * .004, 1.));
  vec4 w = modelMatrix * vec4(q, 1.);
  e = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
// Light from the table passes through the film, more of it is absorbed at a slant, and the room glints on the surface.
const THROUGH = `${ROOM}
uniform float lamp;
vec3 through(vec3 c, vec3 n, vec3 e) {
  vec3 N = normalize(n), V = normalize(e); float v = clamp(dot(N, V), .15, 1.);
  c = pow(max(c, 1e-4), vec3(mix(1., 1. / v, .8)));
  return c * lamp * (1. - .10 * (1. - v)) + lamp * room(reflect(-V, N), .12) * (.035 + .6 * pow(1. - v, 4.)) * .9;
}`;

function edgePrint(film, count, first) {
  // One row pair per frame, so that the type stays sharp under the loupe.
  const K = 40, c = document.createElement('canvas');
  c.width = PITCH * K; c.height = count * 4 * K;
  const x = c.getContext('2d');
  x.scale(K, K); x.fillStyle = '#000'; x.fillRect(0, 0, PITCH, count * 4); x.fillStyle = '#fff';
  x.font = '1.7px DotGothic16'; x.textBaseline = 'alphabetic';
  for (let i = 0; i < count; i++) {
    const n = String(first + i), y = i * 4;
    x.fillText(film, 5, y + 1.62);
    x.fillText(n, 8.6, y + 3.62);
    x.beginPath(); x.moveTo(26, y + 2.42); x.lineTo(27.1, y + 3.02); x.lineTo(26, y + 3.62); x.fill();
    x.fillText(`${n}A`, 27.6, y + 3.62);
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

export class Strip extends Pictures {
  constructor(group, slots, { first, edge, glow }, renderer, wake) {
    super(group, slots, renderer, wake);
    const n = this.frames.length, L = this.len = n * PITCH;
    this.obj = new THREE.Group();
    const len = { value: L }, base = { value: this.base };
    const geo = new THREE.PlaneGeometry(L, WIDTH, 40 * n, 1);

    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(L + 90, WIDTH + 90), new THREE.ShaderMaterial({
      ...multiply, uniforms: { len, base, lens: G.lens },
      vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `${CURL} varying vec2 p; uniform vec3 base; uniform float lens;
      float cover(vec2 q, float s) { vec2 h = vec2(len * .5, 17.5); vec2 c = smoothstep(-s, s, h - abs(q)); return c.x * c.y; }
      void main() {
        float z = lift(clamp(p.x, -len * .5, len * .5));
        float inside = cover(p, .4) * (1. - smoothstep(0., 3., z));
        float near = cover(p - vec2(.3, -.5), 1.1), far = cover(p - vec2(1. + z * .28, -1.6 - z * .42), 4.2 + z * .75);
        float dark = (near * .11 + far * (.07 + .10 * smoothstep(0., 9., z))) * mix(mix(1., .5, cover(p, 2.)), .16, inside);
        float spill = max(cover(p, 5.) * .34, cover(p, 16.) * .20) * mix(1., .35, inside);
        vec3 c = (1. - dark * vec3(.92, .98, 1.04)) * mix(vec3(1.), mix(vec3(1.), sqrt(base), .55), spill);
        gl_FragColor = vec4(c, 1.);
      }`,
    }));

    const film = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { len, base, lens: G.lens, print: G.print, lamp: G.lamp, count: { value: n }, type: { value: edgePrint(group.film, n, first) }, edge: { value: new THREE.Color(edge) }, glow: { value: new THREE.Color(glow) } },
      vertexShader: filmVertex('position.xy'),
      fragmentShader: `varying vec2 p; varying vec3 n, e; uniform float len, lens, print, count; uniform vec3 base, edge, glow; uniform sampler2D type;
      ${THROUGH} ${HASH}
      void main() {
        float x = p.x + len * .5, y = abs(p.y);
        // perforations: 2.01 mm in from the edge, rounded corners
        vec2 h = vec2(mod(x, 4.75) - 2.375, y - 14.09), r = abs(h) - vec2(.99, 1.4) + .5;
        float d = length(max(r, 0.)) + min(max(r.x, r.y), 0.) - .5;
        float w = fwidth(p.y) * .8 + .004, a = smoothstep(-w, w, d);
        if (a < .01) discard;
        float i = min(floor(x / 38.), count - 1.), row = p.y > 0. ? 17.5 - p.y : 2. + (-15.5 - p.y);
        float ink = y > 15.5 ? texture2D(type, vec2((x - i * 38.) / 38., 1. - (i * 4. + row) / (count * 4.))).r : 0.;
        vec3 c = mix(base * (1. - .02 * noise(p * vec2(.12, 2.4))), edge, ink * .9);
        // density wanders a little; the cut edges bend the light into a dark line, then a bright one
        c *= 1. + .05 * (noise(p * .11) - .5);
        float cut = min(d, min(17.5 - y, len * .5 - abs(p.x)));
        c *= 1. - .34 * smoothstep(.15, .03, cut);
        c += .045 * smoothstep(.08, .17, cut) * smoothstep(.27, .17, cut);
        if (lens > .5) c = mix(c, mix(vec3(.0018, .0015, .0013), glow, ink), print);
        else c = through(c, n, e);
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
    }));
    film.renderOrder = 2; shadow.renderOrder = 1;
    this.obj.add(shadow, film);

    this.frames.forEach((f, i) => {
      f.x = (i + .5) * PITCH - L / 2; f.y = 0; f.scale = 1;
      const g = new THREE.PlaneGeometry(FRAME[0], FRAME[1], 36, 1).translate(f.x, 0, 0);
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
        transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        uniforms: Object.assign(f.u, { len }), vertexShader: filmVertex('uv'),
        fragmentShader: `varying vec2 p; varying vec3 n, e; ${PICTURE} ${THROUGH}
        void main() {
          vec3 c = picture(p);
          if (lens < .5) c = through(c, n, e);
          // the gate leaves slightly soft, rounded corners
          vec2 r = abs(p - .5) * vec2(36., 24.) - vec2(18., 12.) + .35;
          float d = length(max(r, 0.)) + min(max(r.x, r.y), 0.) - .35, w = fwidth(d) + .03;
          gl_FragColor = vec4(c, smoothstep(0., -w, d));
          #include <colorspace_fragment>
        }`,
      }));
      m.renderOrder = 3;
      this.obj.add(m);
    });
  }
}
