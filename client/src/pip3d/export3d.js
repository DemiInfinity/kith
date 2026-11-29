// 3D downloads of a character: a glTF binary (.glb) for any 3D app, and USDZ for iPhone AR Quick
// Look. Made here from the character as it stands (no movement), with plain standard materials
// (the toon shading, outlines and effects are the app's own), the anime face baked into the head's
// own texture, and sized like a small figure (a chibi stands about 35 cm). Nothing leaves the device.
//
// The exporters are loaded only when asked for.

import * as THREE from "three";

/** Where the face decal sits in the head's texture (the decal covers phi ±0.9 rad round the front, theta 0.25π–0.75π). */
export const FACE_UV = { u0: (Math.PI / 2 - .9) / (Math.PI * 2), u1: (Math.PI / 2 + .9) / (Math.PI * 2), v0: .25, v1: .75 };

/** The head's skin with the face painted in (the face canvas as it is now, copied). */
export function bakedHeadTexture(faceCanvas, skinHex, W = 1024, H = 512) {
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.fillStyle = skinHex; g.fillRect(0, 0, W, H);
  // texture v runs up the canvas: v1 (the top of the face) is at y = (1 - v1) · H
  g.drawImage(faceCanvas, FACE_UV.u0 * W, (1 - FACE_UV.v1) * H, (FACE_UV.u1 - FACE_UV.u0) * W, (FACE_UV.v1 - FACE_UV.v0) * H);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const plainMaterial = (m, keepVertexColours) => new THREE.MeshStandardMaterial({
  color: m.color ? m.color.clone() : new THREE.Color("#ffffff"), map: m.map ?? null, vertexColors: !!m.vertexColors && keepVertexColours,
  roughness: m.roughness ?? .75, metalness: 0, transparent: !!m.transparent && m.opacity < 1, opacity: m.opacity ?? 1, alphaTest: m.alphaTest ?? 0, side: THREE.FrontSide,
});

/**
 * A copy of the character ready to export: at rest, facing forward, without outlines, sprites or
 * anything hidden, with standard materials and the face baked into the head. `head` and `face`
 * are the chibi's head mesh and face decal (null for the blob, whose face is real geometry).
 */
export function prepareExport(src, { format, headTexture }) {
  const clone = src.clone(true);
  clone.position.set(0, 0, 0); clone.rotation.set(0, 0, 0); clone.scale.set(1, 1, 1); clone.visible = true;
  const drop = [];
  clone.traverse((o) => {
    if (o === clone) return;
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    if (!o.visible || o.isSprite || o.userData.isOutline || o.userData.faceDecal || mats.some((m) => m.side === THREE.BackSide)) { drop.push(o); return; }
    if (!o.isMesh) return;
    if (o.userData.headSkin && headTexture) { o.material = new THREE.MeshStandardMaterial({ map: headTexture, roughness: .8 }); return; }
    o.material = Array.isArray(o.material) ? o.material.map((m) => plainMaterial(m, format === "glb")) : plainMaterial(o.material, format === "glb");
  });
  for (const o of drop) o.removeFromParent();
  const out = new THREE.Group(); out.name = "Kith character";
  out.add(clone); out.scale.setScalar(.18);
  // stand it on the ground (its lowest point at y = 0)
  out.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(out);
  if (Number.isFinite(box.min.y)) out.position.y = -box.min.y;
  return out;
}

/** The file: .glb (binary glTF) or .usdz. */
export async function writeModel(group, format) {
  if (format === "usdz") {
    const { USDZExporter } = await import("three/examples/jsm/exporters/USDZExporter.js");
    const bytes = await new USDZExporter().parseAsync(group);
    return new Blob([bytes], { type: "model/vnd.usdz+zip" });
  }
  const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
  const buf = await new GLTFExporter().parseAsync(group, { binary: true });
  return new Blob([buf], { type: "model/gltf-binary" });
}

/** True where AR Quick Look can open a USDZ (iPhone and iPad Safari). */
export function arQuickLook() {
  try { return document.createElement("a").relList.supports("ar"); } catch { return false; }
}
