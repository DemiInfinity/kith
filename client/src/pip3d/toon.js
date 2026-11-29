// The toon look the chibis, the toon blob and Pip's room share: colour ramps in three steps with
// the shadows hue-shifted towards purple (the way anime paints them) rather than just darker, and a
// soft fresnel rim light. The ramps are colours, so the toon shader reads all three channels.

import * as THREE from "three";

/** A ramp texture from RGB steps (darkest first). */
export const makeRamp = (steps) => { const d = new Uint8Array(steps.flat().flatMap((v, i) => (i % 3 === 2 ? [v, 255] : [v]))); const t = new THREE.DataTexture(d, steps.length, 1, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; };
export const TOON_STEPS = [[104, 88, 150], [104, 88, 150], [196, 180, 222], [255, 252, 250]];
export const SKIN_STEPS = [[222, 186, 210], [222, 186, 210], [244, 228, 238], [255, 253, 250]];
const RIM = { color: new THREE.Color("#F6D2FF"), strength: .32, power: 3.2 };

/**
 * Patterns drawn in the shader from two vertex attributes (merge.js bakes them in): `pat`, the
 * pattern's code in catalogue.json (0 plain, 1 spots, 2 stripes, 3 stars, 4 checks, 5 plaid,
 * 6 flowers, 7 zigzag), and `puv`, where on the tile. A light tile with white shapes, multiplied
 * over the colour, like the old outfit patterns, so every patterned piece shares one draw.
 */
const PATTERN_GLSL = `
varying float vPat; varying vec2 vPuv;
float kithStar(vec2 p, float r) { float a = atan(p.y, p.x) + 1.5708; float k = 0.5 + 0.5 * cos(a * 5.0); return step(length(p), r * (0.45 + 0.55 * k)); }
float kithPattern(float id, vec2 uv) {
  if (id < 0.5) return 1.0;
  vec2 f = fract(uv); float m = 0.0;
  if (id < 1.5) { vec2 g = fract(uv * 2.0) - 0.5; m = step(length(g), 0.19); }
  else if (id < 2.5) { m = step(f.y, 0.40625); }
  else if (id < 3.5) { m = max(kithStar(f - vec2(0.25, 0.28), 0.12), kithStar(f - vec2(0.75, 0.75), 0.12)); }
  else if (id < 4.5) { vec2 c = floor(uv * 2.0); m = mod(c.x + c.y, 2.0); }
  else if (id < 5.5) { vec2 g = fract(uv * 2.0); m = 0.55 * (step(g.x, 0.22) + step(g.y, 0.22)) + 0.35 * step(abs(g.x - 0.6), 0.03); m = min(m, 1.0); }
  else if (id < 6.5) { vec2 g = fract(uv * 2.0) - 0.5; float a = atan(g.y, g.x); float r = length(g); m = max(step(r, 0.08), step(r, 0.2 + 0.08 * cos(a * 5.0)) * 0.7); }
  else { float z = abs(fract(uv.x * 3.0) - 0.5) * 0.5; m = step(fract(uv.y * 2.0 + z), 0.35); }
  return mix(0.81, 1.0, m);
}`;

/** A MeshToonMaterial that reads the colour ramp and adds the rim light. `opts.pattern` adds the shader patterns; `opts.wag` the tail wag. */
export function toonMat(params, opts = {}) {
  const m = new THREE.MeshToonMaterial(params);
  const key = `kith-toon${opts.pattern ? "-pat" : ""}${opts.wag ? "-wag" : ""}`;
  m.onBeforeCompile = (sh) => {
    if (opts.pattern) {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float pat; attribute vec2 puv; varying float vPat; varying vec2 vPuv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n vPat = pat; vPuv = puv;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>\n${PATTERN_GLSL}`)
        .replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.rgb *= kithPattern(vPat, vPuv);");
    }
    if (opts.wag) wagShader(sh, opts.wag);
    sh.uniforms.rimColor = { value: RIM.color }; sh.uniforms.rimStrength = { value: RIM.strength };
    sh.fragmentShader = sh.fragmentShader
      .replace("texture2D( gradientMap, coord ).r", "texture2D( gradientMap, coord ).rgb")
      .replace("#include <common>", "#include <common>\nuniform vec3 rimColor; uniform float rimStrength;")
      .replace("#include <opaque_fragment>", `float kithRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), ${RIM.power.toFixed(2)});\n outgoingLight += rimColor * kithRim * rimStrength * diffuseColor.rgb;\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/**
 * A tail's wag, in the vertex shader, so every tail (up to nine kitsune tails) shares one mesh and
 * one draw: each vertex carries `tw` (how far along its tail, 0 at the root, and its tail's phase)
 * and turns round the tail root's upright axis by amp · along · sin(rate · t + phase − along).
 */
export function wagUniforms() { return { uWagT: { value: 0 }, uWagAmp: { value: 0 }, uWagRate: { value: 2 }, uWagLift: { value: 0 } }; }
function wagShader(sh, u) {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 tw; uniform float uWagT; uniform float uWagAmp; uniform float uWagRate; uniform float uWagLift;")
    .replace("#include <begin_vertex>", `#include <begin_vertex>
 { float kw = tw.x; float a = uWagAmp * kw * sin(uWagT * uWagRate + tw.y - kw * 1.6); float c = cos(a), s = sin(a);
   transformed = vec3(c * transformed.x + s * transformed.z, transformed.y + uWagLift * kw * kw, -s * transformed.x + c * transformed.z); }`);
}
/** The merged outline, wagging with its tail. */
export function wagOutlineMaterial(u) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 olDir;").replace("#include <begin_vertex>", "#include <begin_vertex>\n transformed += olDir;");
    wagShader(sh, u);
  };
  m.customProgramCacheKey = () => "kith-outline-wag";
  return m;
}
