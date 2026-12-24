import * as THREE from 'three';

// Uniforms every material shares. `lens` is 1 while the view through the loupe is drawn.
export const G = {
  lens: { value: 0 }, // 0: the table as you see it, 1: what the loupe shows
  print: { value: 1 }, // under the loupe: 0 the negative itself, 1 its print
  zoom: { value: 0 }, // 0: the print, 1: the microscope render
  view: { value: new THREE.Vector2(80, 50) }, // half the visible table, mm
  lamp: { value: 1 }, // the lamp under the table
  dive: { value: 0 }, // 0: the print, 1: down to one of its pixels
  only: { value: new THREE.Color() }, single: { value: 0 }, // the colour of that pixel in the photo, and how far it shows
};

// The room as reflected in metal, glass and film: a window to the upper left, a strip lamp to the right,
// and the light table itself below the horizon. k widens the edges for rougher surfaces.
export const ROOM = `
float box(vec2 q, vec2 s, float e) { vec2 d = smoothstep(s + e, s - e, abs(q)); return d.x * d.y; }
vec3 room(vec3 d, float k) {
  vec3 w = normalize(vec3(-.52, .60, .60)), x = normalize(cross(vec3(0., 0., 1.), w)), y = cross(w, x);
  vec2 q = vec2(dot(d, x), dot(d, y)) / max(dot(d, w), .05);
  float e = .025 + k * .5;
  float bars = 1. - .85 * (1. - smoothstep(.02, .035 + e, min(abs(q.x + .02), abs(q.y - .1)))) * (1. - smoothstep(0., .25, k));
  vec3 c = vec3(.93, .97, 1.) * 5. * box(q, vec2(.42, .5), e) * bars * step(0., dot(d, w));
  vec3 v = normalize(vec3(.80, -.10, .52)), t = normalize(cross(vec3(0., 0., 1.), v)), u = cross(v, t);
  q = vec2(dot(d, t), dot(d, u)) / max(dot(d, v), .05);
  c += vec3(1., .93, .84) * 1.8 * box(q, vec2(.7, .10), e) * step(0., dot(d, v));
  c += mix(vec3(.16, .17, .18), vec3(.05), smoothstep(0., .9, d.z));
  return c + vec3(1.05) * smoothstep(.10 + k * .4, -.14 - k * .4, d.z);
}`;

export const HASH = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }`;

// Shadows and coloured light multiply what is on the table already.
export const multiply = {
  transparent: true, depthTest: false, depthWrite: false,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
};

// The pane of the light table.
export const PANE = `
vec3 pane(vec2 p, vec2 view) {
  // even in the middle, cooler and dimmer towards the edges, like an opal pane over lamps
  float d = length(p / view * vec2(.62, .74));
  vec3 c = mix(vec3(.980, .992, 1.), vec3(.70, .775, .85), smoothstep(.62, 1.55, d));
  c *= 1. - .012 * noise(p * .035);
  // a little dust, which only the loupe really shows
  vec2 i = floor(p / 9.), f = fract(p / 9.) * 9. - 4.5, o = (vec2(hash(i), hash(i + 7.)) - .5) * 7.;
  float r = .02 + .06 * hash(i + 3.) * hash(i + 4.);
  c *= 1. - .26 * step(.62, hash(i + 11.)) * smoothstep(r + .03, r - .02, length((f - o) * vec2(1., .6 + hash(i + 5.))));
  return c;
}`;

export function makeTable() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { view: G.view, lens: G.lens, lamp: G.lamp },
    vertexShader: 'varying vec2 p; void main() { p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec2 p; uniform vec2 view; uniform float lens, lamp; ${HASH} ${PANE}
    void main() {
      vec3 c = pane(p, view) * lamp;
      // under the loupe the opal pane shows its texture
      if (lens > .5) c *= 1. - .05 * (noise(p * 6.) * .6 + noise(p * 17.) * .4);
      gl_FragColor = vec4(c + (hash(p * 91.7) - .5) / 255. * lamp, 1.);
      #include <colorspace_fragment>
    }`,
  }));
  m.renderOrder = -10;
  return m;
}
