import { describe, expect, it } from "vitest";
import * as THREE from "three";
// @ts-expect-error plain JavaScript, no types
import { FACE_UV, prepareExport } from "../src/pip3d/export3d.js";

describe("3D downloads", () => {
  it("bakes the face where the decal sits on the head (phi ±0.9 round the front, theta 0.25π–0.75π)", () => {
    expect(FACE_UV.u0 * Math.PI * 2).toBeCloseTo(Math.PI / 2 - 0.9);
    expect(FACE_UV.u1 * Math.PI * 2).toBeCloseTo(Math.PI / 2 + 0.9);
    expect([FACE_UV.v0, FACE_UV.v1]).toEqual([0.25, 0.75]);
  });
  it("keeps the character's own parts, with plain materials, standing on the ground, figure-sized", () => {
    const root = new THREE.Group();
    root.position.set(3, 1, 0); root.rotation.y = 1.2; root.scale.setScalar(1.1);
    const body = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshToonMaterial({ color: "#ff0000" })); body.position.y = 1; root.add(body);
    const outline = new THREE.Mesh(body.geometry, new THREE.MeshBasicMaterial({ side: THREE.BackSide })); outline.userData.isOutline = { w: 0.02, color: "#000" }; body.add(outline);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ transparent: true })); face.userData.faceDecal = true; root.add(face);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.5), new THREE.MeshToonMaterial()); head.userData.headSkin = true; root.add(head);
    root.add(new THREE.Sprite());
    const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshToonMaterial()); hidden.visible = false; root.add(hidden);
    const baked = new THREE.Texture();
    const out = prepareExport(root, { format: "usdz", headTexture: baked });
    const meshes: THREE.Mesh[] = [];
    out.traverse((o: THREE.Object3D) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    expect(meshes).toHaveLength(2); // the body and the head: no outline, decal, sprite or hidden part
    expect(meshes.every((m) => (m.material as THREE.Material).type === "MeshStandardMaterial")).toBe(true);
    expect((meshes.find((m) => m.userData.headSkin)!.material as THREE.MeshStandardMaterial).map).toBe(baked);
    expect((meshes.find((m) => !m.userData.headSkin)!.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("ff0000");
    expect(out.scale.x).toBeCloseTo(0.18);
    const box = new THREE.Box3().setFromObject(out);
    expect(box.min.y).toBeCloseTo(0);
    // the original is untouched
    expect(body.children).toContain(outline);
    expect(root.position.x).toBe(3);
  });
});
