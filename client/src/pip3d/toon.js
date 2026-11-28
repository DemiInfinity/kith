// The toon look the chibis, the toon blob and Pip's room share: colour ramps in three steps with
// the shadows hue-shifted towards purple (the way anime paints them) rather than just darker, and a
// soft fresnel rim light. The ramps are colours, so the toon shader reads all three channels.

import * as THREE from "three";

/** A ramp texture from RGB steps (darkest first). */
export const makeRamp = (steps) => { const d = new Uint8Array(steps.flat().flatMap((v, i) => (i % 3 === 2 ? [v, 255] : [v]))); const t = new THREE.DataTexture(d, steps.length, 1, THREE.RGBAFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; };
export const TOON_STEPS = [[104, 88, 150], [104, 88, 150], [196, 180, 222], [255, 252, 250]];
export const SKIN_STEPS = [[222, 186, 210], [222, 186, 210], [244, 228, 238], [255, 253, 250]];
const RIM = { color: new THREE.Color("#F6D2FF"), strength: .32, power: 3.2 };

/** A MeshToonMaterial that reads the colour ramp and adds the rim light. */
export function toonMat(params) {
  const m = new THREE.MeshToonMaterial(params);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: RIM.color }; sh.uniforms.rimStrength = { value: RIM.strength };
    sh.fragmentShader = sh.fragmentShader
      .replace("texture2D( gradientMap, coord ).r", "texture2D( gradientMap, coord ).rgb")
      .replace("#include <common>", "#include <common>\nuniform vec3 rimColor; uniform float rimStrength;")
      .replace("#include <opaque_fragment>", `float kithRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), ${RIM.power.toFixed(2)});\n outgoingLight += rimColor * kithRim * rimStrength * diffuseColor.rgb;\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => "kith-toon";
  return m;
}
