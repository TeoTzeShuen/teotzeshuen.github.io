import * as THREE from 'three';
import { G, HASH, PANE } from './light.js';

// The finished picture, drawn around the followed pixel: first that pixel alone, then the photo, then the table it lies on.
export function makePhoto(D) {
  const wide = 4469, u = { // the site's crop is 4469 pixels of the photo wide
    pos: { value: null }, mid: { value: null }, fine: { value: null }, size: { value: new THREE.Vector2() }, view: G.view, lamp: G.lamp,
    at: { value: new THREE.Vector2() }, k: { value: 1 }, turn: { value: 0 }, open: { value: 0 }, // place on screen, CSS pixels per photo pixel, how far the photo is uncovered
    pixel: { value: new THREE.Vector2(D.photo.cropX, D.photo.cropY) }, neg: { value: new THREE.Color(D.scan.negSrgb) }, own: { value: new THREE.Color(D.scan.srgb) }, fill: { value: 0 }, flip: { value: 0 }, dawn: { value: 1 }, // the pixel is poured in, turned positive, and the rest of the photo gets its light
  };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: u, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 p; void main() { p = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `varying vec2 p; uniform sampler2D pos, mid, fine; uniform vec2 size, view, at, pixel; uniform float k, turn, open, fill, flip, dawn, lamp; uniform vec3 neg, own; ${HASH} ${PANE}
    void main() {
      vec2 s = vec2(p.x, 1. - p.y) * size, d = (s - at) / k; float a = cos(turn), b = sin(turn);
      vec2 q = vec2(a * d.x + b * d.y, -b * d.x + a * d.y); // photo pixels from the followed one
      vec2 crop = vec2(${wide}., ${(wide * 2 / 3).toFixed(1)}), i = pixel + q / crop, e = (abs(i - .5) - .5) * crop * k; // e: CSS pixels outside the photo
      float edge = max(e.x, e.y), aa = .7;
      vec3 c = pane((p - .5) * view * 2., view) * lamp;
      vec2 o = max(e, 0.), far = max(e - vec2(0., -3.) + vec2(0., -6.), 0.);
      c *= 1. - (.34 * exp(-length(o) * .5) + .20 * exp(-length(o - vec2(0., 5.) * step(.5, i.y)) * .055)) * lamp;
      vec3 f = texture2D(pos, i).rgb; vec2 r;
      r = smoothstep(vec2(0.), vec2(60.), 360. - abs(q)); f = mix(f, texture2D(mid, .5 + (q + .5) / 720.).rgb, r.x * r.y * smoothstep(.35, .7, k));
      r = smoothstep(vec2(0.), vec2(4.), 32. - abs(q)); f = mix(f, texture2D(fine, (floor(q + .5) + 32.5) / 64.).rgb, r.x * r.y * smoothstep(1.2, 2.5, k));
      vec2 n = abs(floor(q + .5)); f *= smoothstep(open * 2., open * .7, max(n.x, n.y)); // pixel by pixel outwards
      vec2 w = q + .5; float poured = smoothstep(0., .04, fill * 1.05 - w.y), turned = smoothstep(0., .04, flip * 1.05 - w.x);
      vec3 mine = mix(neg, own, turned) * poured;
      f *= mix(.16, 1., dawn);
      f = mix(f, mine, step(max(n.x, n.y), .5) * smoothstep(1., 3., k)); // on its own at first, then one of many
      c = mix(c, f, smoothstep(aa, -aa, edge));
      vec2 g = max(abs(q) - .5, 0.); c += mix(neg, own, flip) * fill * .22 * exp(-length(g) * 3.) * smoothstep(1.5, .5, open) * step(.5, max(n.x, n.y)); // its light falls around it
      gl_FragColor = vec4(c, 1.);
      #include <colorspace_fragment>
    }`,
  }));
  m.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(m);
  return { scene, u, wide };
}
