// The chibi's geometry helpers (plain three.js, no state): the head shape, tapered tubes for limbs
// and tails, and hair locks with vertex colours. Shared by engine.js and parts.js.

import * as THREE from "three";

export const sph = (theta, a, r = 1) => new THREE.Vector3(Math.sin(theta) * Math.sin(a) * r, Math.cos(theta) * r, Math.sin(theta) * Math.cos(a) * r);

// a tapered, flattened hair lock (or tail) along a curve; flat side faces away from `center`
export function lockGeo(points, rMax, flat = .5, center = new THREE.Vector3(), seg = 28, radial = 10, baseFrac = .55) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => p.isVector3 ? p : new THREE.Vector3(...p)), false, "centripetal");
  const pos = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, P = curve.getPointAt(t), T = curve.getTangentAt(t).normalize();
    let O = P.clone().sub(center); O.sub(T.clone().multiplyScalar(O.dot(T))); if (O.lengthSq() < 1e-6) O.set(0, 0, 1); O.normalize();
    const S = new THREE.Vector3().crossVectors(T, O).normalize();
    const r = rMax * Math.pow(Math.sin(Math.PI * (baseFrac * .32 + (1 - baseFrac * .32) * t)), .85);
    for (let j = 0; j < radial; j++) { const a = j / radial * Math.PI * 2, cx = Math.cos(a) * r, cy = Math.sin(a) * r * flat;
      pos.push(P.x + S.x * cx + O.x * cy, P.y + S.y * cx + O.y * cy, P.z + S.z * cx + O.z * cy); }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < radial; j++) { const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

export function shapePoint(v) { let { x, y, z } = v; const cheek = Math.exp(-((y + .18) ** 2) / .16); x *= 1.07 + .07 * cheek;
  if (y < -.35) { const k = (-y - .35) / .65; x *= 1 - .38 * k * k; z *= 1 - .12 * k * k; y = -.35 - (-y - .35) * .82; } z *= z > 0 ? .9 : 1.05; y *= .96; return new THREE.Vector3(x, y, z); }
// soft chibi head shape applied to a sphere's vertices (also used for the face decal so it sits on the surface)
export function shapeHead(geo, normals = true) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); let { x, y, z } = v;
    const cheek = Math.exp(-((y + .18) ** 2) / .16);
    x *= 1.07 + .07 * cheek;
    if (y < -.35) { const k = (-y - .35) / .65; x *= 1 - .38 * k * k; z *= 1 - .12 * k * k; y = -.35 - (-y - .35) * .82; }
    z *= z > 0 ? .9 : 1.05; y *= .96;
    p.setXYZ(i, x, y, z); }
  if (normals) geo.computeVertexNormals(); return geo;
}
// a smooth tube whose radius goes from r0 to r1, with rounded ends (for limbs)
export function taperTube(points, r0, r1, seg = 16, radial = 18) {
  const curve = new THREE.CatmullRomCurve3(points), pos = [], idx = [], up = new THREE.Vector3(0, 0, 1);
  const rings = seg + 1, caps = 6;
  const ring = (P, T, r) => { let N = new THREE.Vector3().crossVectors(T, up); if (N.lengthSq() < 1e-6) N.set(1, 0, 0); N.normalize(); const B = new THREE.Vector3().crossVectors(T, N).normalize();
    for (let j = 0; j < radial; j++) { const a = j / radial * Math.PI * 2; pos.push(P.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r, P.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r, P.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r); } };
  const T0 = curve.getTangentAt(0), T1 = curve.getTangentAt(1), P0 = curve.getPointAt(0), P1 = curve.getPointAt(1);
  for (let c = caps; c >= 1; c--) { const a = c / caps * Math.PI / 2; ring(P0.clone().addScaledVector(T0, -Math.sin(a) * r0), T0, Math.cos(a) * r0 + 1e-4); }
  for (let i = 0; i < rings; i++) { const t = i / seg; ring(curve.getPointAt(t), curve.getTangentAt(t), r0 + (r1 - r0) * t); }
  for (let c = 1; c <= caps; c++) { const a = c / caps * Math.PI / 2; ring(P1.clone().addScaledVector(T1, Math.sin(a) * r1), T1, Math.cos(a) * r1 + 1e-4); }
  const total = caps + rings + caps;
  for (let i = 0; i < total - 1; i++) for (let j = 0; j < radial; j++) { const a = i * radial + j, b = i * radial + (j + 1) % radial, c2 = a + radial, d = b + radial; idx.push(a, b, c2, b, d, c2); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}


// a hair lock: tapered, flattened, with vertex colours for darker roots, lighter tips and an "angel ring" shine band
export function hairLockGeo(points, rMax, flat, center, offset, ring = true, seg = 30, radial = 10, colourFn = null) {
  const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
  const pos = [], col = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, P = curve.getPointAt(t), T = curve.getTangentAt(t).normalize();
    let Ov = P.clone().sub(center); Ov.sub(T.clone().multiplyScalar(Ov.dot(T))); if (Ov.lengthSq() < 1e-6) Ov.set(0, 0, 1); Ov.normalize();
    const S = new THREE.Vector3().crossVectors(T, Ov).normalize();
    const r = rMax * Math.pow(Math.sin(Math.PI * (.16 + .84 * t)), .8);
    const W = P.clone().add(offset); const ang = Math.atan2(W.x, W.z);
    for (let j = 0; j < radial; j++) { const a = j / radial * Math.PI * 2, cx = Math.cos(a) * r, cy = Math.sin(a) * r * flat;
      pos.push(P.x + S.x * cx + Ov.x * cy, P.y + S.y * cx + Ov.y * cy, P.z + S.z * cx + Ov.z * cy);
      let k = .78 + .22 * Math.min(1, t / .35) + .05 * t;
      // the "angel ring": a shine band round the crown, scalloped lock by lock, brightest in its
      // middle and tinted cool lilac (it rides in the vertex colours, so it survives the merge)
      let tint = 0;
      if (ring && Math.sin(a) > -.2) { const band = .5 + .04 * Math.sin(ang * 13); const d = Math.abs(W.y - band); if (d < .04) { k = 1.62; tint = 1; } else if (d < .075) { k = 1.26; tint = .5; } }
      const cf = colourFn ? colourFn(t) : null; // a second colour along the lock (streak, tips, ombre), over a white material
      col.push(k * (1 - .05 * tint) * (cf ? cf[0] : 1), k * (1 - .03 * tint) * (cf ? cf[1] : 1), k * (1 + .06 * tint) * (cf ? cf[2] : 1)); }

  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < radial; j++) { const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
