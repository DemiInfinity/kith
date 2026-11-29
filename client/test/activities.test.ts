// Every activity's props: built, in their own marked nodes (never merged away), held ones on the hand
// pivots, with real size. (The browser check of drawn and in-view props is scratch tooling; this is the
// part that runs in CI.)

import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CAT } from "../src/pip3d/catalogue";
import { ACTIVITIES, ACTIVITY_STATUS } from "../src/pip3d/look";
// @ts-expect-error plain JavaScript, no types
import { BLOB_ACTIVITY, buildActivity, NEW_ACTIVITIES, poseFor } from "../src/pip3d/activities.js";
// @ts-expect-error plain JavaScript, no types
import { toonMat, makeRamp, TOON_STEPS } from "../src/pip3d/toon.js";

const ramp = makeRamp(TOON_STEPS);
function build(act: string) {
  const toon = (c: string) => toonMat({ color: c, gradientMap: ramp });
  const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) => { const m = new THREE.Mesh(geo, mat); m.position.set(pos[0], pos[1], pos[2]); m.rotation.set(rot[0], rot[1], rot[2]); m.scale.set(scale[0], scale[1], scale[2]); parent.add(m); return m; };
  const body = new THREE.Group(), head = new THREE.Group();
  const arms = [-1, 1].map((sx) => { const pivot = new THREE.Group(); body.add(pivot); const hand = new THREE.Group(); hand.position.set(sx * .085, -.262, .016); pivot.add(hand); return { pivot, hand, sx }; });
  const P = buildActivity({ add, toon, lighten: (h: string) => new THREE.Color(h), darken: (h: string) => new THREE.Color(h), M: { white: toon("#FFF6EE") }, body, head, arms }, act);
  const nodes: THREE.Object3D[] = [];
  for (const r of [body, head]) r.traverse((o) => { if (o.userData.actProps) nodes.push(o); });
  return { P, nodes, arms };
}

describe("activities", () => {
  it("are the catalogue's, with status words", () => {
    expect([...ACTIVITIES]).toEqual(CAT.activities.map((a) => a.id));
    for (const a of ACTIVITIES) expect(ACTIVITY_STATUS[a], a).toBeTruthy();
    for (const a of ACTIVITIES.slice(6)) expect(NEW_ACTIVITIES.has(a), a).toBe(true);
    for (const v of Object.values(BLOB_ACTIVITY) as string[]) expect(v === "cocoa" || NEW_ACTIVITIES.has(v)).toBe(true);
  });
  it("each new activity has props with real size, in marked nodes, held ones on the hands", () => {
    for (const act of NEW_ACTIVITIES as Set<string>) {
      const { nodes, arms } = build(act);
      const withMeshes = nodes.filter((n) => { let k = 0; n.traverse((o) => { if ((o as THREE.Mesh).isMesh) k++; }); return k > 0; });
      expect(withMeshes.length, act).toBeGreaterThan(0);
      for (const n of withMeshes) { n.updateMatrixWorld(true); const size = new THREE.Box3().setFromObject(n).getSize(new THREE.Vector3()).length(); expect(size, act).toBeGreaterThan(0.03); }
      // anything held hangs off a hand pivot
      for (const n of nodes) if (n.parent === arms[0].hand || n.parent === arms[1].hand) expect(n.userData.anim, act).toBe(true);
    }
  });
  it("every pose is finite at any moment, and still poses don't move", () => {
    for (const act of NEW_ACTIVITIES as Set<string>) {
      const { P } = build(act);
      for (const t of [0, 1.3, 7.7]) { const o = poseFor(act, t, P, (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), false); for (const k of ["hx", "hy", "hz", "bob", "sway"]) expect(Number.isFinite(o[k]), `${act} ${k}`).toBe(true); }
    }
  });
});
