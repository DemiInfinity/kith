import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { faceStep, frameDelay, HOT_MS, IDLE_FPS, QUIET_MS, wakeAt } from "../src/pip3d/frameBudget";
// @ts-expect-error plain JavaScript, no types
import { mergeRigid, mergedOutlineMaterial } from "../src/pip3d/merge.js";

const base = { now: 100_000, lastEvent: 100_000, busy: false, calm: false, hidden: false };

describe("the 3D frame budget", () => {
  it("runs at full speed while something happens", () => {
    expect(frameDelay({ ...base, busy: true, lastEvent: 0 })).toBe(0);
    expect(frameDelay({ ...base, lastEvent: base.now - HOT_MS / 2 })).toBe(0);
  });
  it("idles at a calmer rate, then stops after a quiet while", () => {
    expect(frameDelay({ ...base, lastEvent: base.now - HOT_MS - 1 })).toBeCloseTo(1000 / IDLE_FPS);
    expect(frameDelay({ ...base, lastEvent: base.now - QUIET_MS - 1 })).toBeNull();
  });
  it("wakes for the next blink once stopped, unless calm or hidden", () => {
    const quiet = { ...base, lastEvent: 0 };
    expect(wakeAt(quiet, base.now + 3000)).toBe(base.now + 3000);
    expect(wakeAt(quiet, base.now - 5)).toBe(base.now);
    expect(wakeAt({ ...quiet, calm: true }, base.now + 3000)).toBeNull();
    expect(wakeAt({ ...quiet, hidden: true }, base.now + 3000)).toBeNull();
  });
  it("draws nothing while hidden, and only on events when calm (reduced motion, Still Pip)", () => {
    expect(frameDelay({ ...base, hidden: true, busy: true })).toBeNull();
    expect(frameDelay({ ...base, calm: true })).toBeNull();
    expect(frameDelay({ ...base, calm: true, busy: true })).toBe(0);
  });
  it("keeps the small pictures' cap", () => {
    expect(frameDelay({ ...base, maxFps: 12 })).toBeCloseTo(1000 / 12);
    expect(frameDelay({ ...base, maxFps: 12, lastEvent: base.now - HOT_MS - 1 })).toBeCloseTo(1000 / 12);
  });
  it("rounds gaze and lids so the face is redrawn only when it changes", () => {
    expect(faceStep(0.101, -0.049, 0.96)).toEqual([0.1, -0.05, 1]);
    expect(faceStep(0.11, 0, 0.94)).toEqual(faceStep(0.12, 0.01, 0.98).map((v, i) => (i === 2 ? 0.9 : v)));
  });
});

describe("merging rigid parts", () => {
  const ramp = new THREE.DataTexture(new Uint8Array([120, 200, 255]), 3, 1, THREE.RedFormat);
  const mats = { outline: mergedOutlineMaterial(), keep: new Set(), byRamp: new Map(), toon: (r: unknown) => new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: r as THREE.Texture }) };
  const part = (color: string, x: number, outline = true) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshToonMaterial({ color, gradientMap: ramp }));
    m.position.x = x; m.scale.set(1, 2, 1);
    if (outline) { const o = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial()); o.userData.isOutline = { w: 0.02, color: "#2A1C27" }; m.add(o); }
    return m;
  };
  it("bakes rigid parts into one mesh and one outline, and leaves moving parts their own", () => {
    const root = new THREE.Group();
    root.add(part("#ff0000", 0), part("#00ff00", 1), part("#0000ff", 2, false));
    const arm = new THREE.Group(); arm.userData.anim = true; arm.add(part("#ffffff", 0)); root.add(arm);
    mergeRigid(root, mats);
    const meshes = root.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[];
    expect(meshes).toHaveLength(2);
    const body = meshes.find((m) => m.renderOrder === 0)!, hull = meshes.find((m) => m.renderOrder === -1)!;
    expect(body.geometry.attributes.position.count).toBe(3 * new THREE.SphereGeometry(0.1, 8, 6).attributes.position.count);
    expect(hull.geometry.attributes.olDir).toBeTruthy();
    // the part's own scale is baked in: the top of the first sphere is at y = 0.2
    body.geometry.computeBoundingBox();
    expect(body.geometry.boundingBox!.max.y).toBeCloseTo(0.2);
    // the outline push keeps its part's scale (taller along y)
    const d = hull.geometry.attributes.olDir as THREE.BufferAttribute;
    let maxY = 0; for (let i = 0; i < d.count; i++) maxY = Math.max(maxY, d.getY(i));
    expect(maxY).toBeCloseTo(0.04, 2);
    // the colour moved into vertex colours
    const c = body.geometry.attributes.color as THREE.BufferAttribute;
    expect(c.getX(0)).toBeCloseTo(1); expect(c.getY(0)).toBeCloseTo(0);
    // the moving part was merged inside itself
    expect(arm.children.filter((x) => (x as THREE.Mesh).isMesh)).toHaveLength(2);
  });
});
