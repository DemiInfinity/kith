// Fewer draw calls for the chibi: every rigid part under one animated node is baked into a single
// mesh per toon ramp (its colour moves into vertex colours), and every inverted-hull outline under
// that node into one outline mesh (its width and colour move into vertex attributes). Animated
// nodes (marked `userData.anim`) keep their own transform and are merged the same way inside.
//
// The outline is exact: each vertex keeps the push it had in its own part's space (normal × width,
// through the part's own scale), so scaled parts keep the outline they had.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** The outline material for merged outlines: pushed out along a per-vertex vector, coloured per vertex. */
export function mergedOutlineMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 olDir;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n transformed += olDir;");
  };
  m.customProgramCacheKey = () => "kith-outline-merged";
  return m;
}

const _m = new THREE.Matrix4(), _n = new THREE.Matrix3(), _c = new THREE.Color(), _v = new THREE.Vector3(), _d = new THREE.Vector3();

function indexed(g) {
  if (g.index) return g.index.array;
  const n = g.attributes.position.count, a = new Uint32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}
function flipIfMirrored(idx, m) {
  if (m.determinant() >= 0) return idx;
  const out = Array.from(idx);
  for (let i = 0; i < out.length; i += 3) { const t = out[i + 1]; out[i + 1] = out[i + 2]; out[i + 2] = t; }
  return out;
}

/**
 * The part's geometry in the node's space, with its colour baked in. A patterned part (a map)
 * gets texture coordinates wrapped round the node's upright axis, so its pattern carries on from
 * part to part at the same size.
 */
export function colourGeo(mesh, m, withUv = false) {
  const src = mesh.geometry, pos = src.attributes.position, nor = src.attributes.normal, col = src.attributes.color;
  const n = pos.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3);
  _n.getNormalMatrix(m);
  const base = mesh.material.color;
  for (let i = 0; i < n; i++) {
    _v.fromBufferAttribute(pos, i).applyMatrix4(m); P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
    _v.fromBufferAttribute(nor, i).applyMatrix3(_n).normalize(); N[i * 3] = _v.x; N[i * 3 + 1] = _v.y; N[i * 3 + 2] = _v.z;
    const k = col ? [col.getX(i), col.getY(i), col.getZ(i)] : [1, 1, 1];
    C[i * 3] = base.r * k[0]; C[i * 3 + 1] = base.g * k[1]; C[i * 3 + 2] = base.b * k[2];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("color", new THREE.BufferAttribute(C, 3));
  if (withUv) {
    const U = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { U[i * 2] = (Math.atan2(P[i * 3], P[i * 3 + 2]) / (Math.PI * 2) + .5) * 6; U[i * 2 + 1] = P[i * 3 + 1] * 8; }
    g.setAttribute("uv", new THREE.BufferAttribute(U, 2));
  }
  // A pattern drawn in the shader (toon.js): its code, and where on the tile, wrapped round the
  // node's upright axis so it carries on from part to part at the same size. Every part gets both
  // (plain parts code 0), so any parts can be merged together.
  const code = mesh.userData.pat || mesh.material.userData?.pat || 0, PA = new Float32Array(n).fill(code), PU = new Float32Array(n * 2);
  if (code) for (let i = 0; i < n; i++) { PU[i * 2] = (Math.atan2(P[i * 3], P[i * 3 + 2]) / (Math.PI * 2) + .5) * 6; PU[i * 2 + 1] = P[i * 3 + 1] * 8; }
  g.setAttribute("pat", new THREE.BufferAttribute(PA, 1));
  g.setAttribute("puv", new THREE.BufferAttribute(PU, 2));
  g.setIndex(Array.from(flipIfMirrored(indexed(src), m)));
  return g;
}

/** The part's outline hull in the node's space: position, the push (olDir) and the outline colour. */
export function outlineGeo(mesh, m, ol) {
  const src = mesh.geometry, pos = src.attributes.position, nor = src.attributes.normal, n = pos.count;
  const P = new Float32Array(n * 3), D = new Float32Array(n * 3), C = new Float32Array(n * 3);
  _c.set(ol.color);
  const lin = m.clone().setPosition(0, 0, 0);
  for (let i = 0; i < n; i++) {
    _v.fromBufferAttribute(pos, i).applyMatrix4(m); P[i * 3] = _v.x; P[i * 3 + 1] = _v.y; P[i * 3 + 2] = _v.z;
    _d.fromBufferAttribute(nor, i).normalize().multiplyScalar(ol.w).applyMatrix4(lin); D[i * 3] = _d.x; D[i * 3 + 1] = _d.y; D[i * 3 + 2] = _d.z;
    C[i * 3] = _c.r; C[i * 3 + 1] = _c.g; C[i * 3 + 2] = _c.b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("olDir", new THREE.BufferAttribute(D, 3));
  g.setAttribute("color", new THREE.BufferAttribute(C, 3));
  g.setIndex(Array.from(flipIfMirrored(indexed(src), m)));
  return g;
}

/**
 * Merges every part of a tail group (all its tails) into one mesh and one outline, each vertex
 * carrying `tw`: how far along it is (0 at the root, 1 at `reach`) and its tail's phase
 * (`userData.phase` on the part), for the wag in the shader (toon.js). Returns the two meshes.
 */
export function mergeWag(group, mat, outlineMat, reach) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const geos = [], outs = [], parts = [];
  group.traverse((o) => { if (o.isMesh && !o.userData.isOutline) parts.push(o); });
  const tw = (g, phase) => {
    const p = g.attributes.position, T = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) { _v.fromBufferAttribute(p, i); T[i * 2] = Math.min(1, _v.length() / reach); T[i * 2 + 1] = phase; }
    g.setAttribute("tw", new THREE.BufferAttribute(T, 2));
    return g;
  };
  for (const c of parts) {
    _m.multiplyMatrices(inv, c.matrixWorld);
    const phase = c.userData.phase ?? 0;
    const g = colourGeo(c, _m); g.deleteAttribute("pat"); g.deleteAttribute("puv"); geos.push(tw(g, phase));
    const ol = c.children.find((x) => x.userData.isOutline);
    if (ol) outs.push(tw(outlineGeo(c, _m, ol.userData.isOutline), phase));
  }
  for (const c of parts) { c.removeFromParent(); c.geometry.dispose(); c.material.dispose?.(); }
  group.clear();
  const out = [];
  if (geos.length) { const g = mergeGeometries(geos, false); for (const x of geos) x.dispose(); const m = new THREE.Mesh(g, mat); m.userData.merged = true; group.add(m); out.push(m); }
  if (outs.length) { const g = mergeGeometries(outs, false); for (const x of outs) x.dispose(); const m = new THREE.Mesh(g, outlineMat); m.renderOrder = -1; m.userData.merged = true; group.add(m); out.push(m); }
  group.userData.premerged = true;
  return out;
}

function mergeable(o) {
  if (!o.isMesh || o.userData.isOutline || o.userData.noMerge || Array.isArray(o.material)) return false;
  const mat = o.material;
  return !!mat && mat.isMeshToonMaterial && !mat.transparent && !!o.geometry?.attributes?.position && !!o.geometry.attributes.normal && !o.geometry.morphAttributes?.position;
}

/**
 * Merges the rigid parts under `node` (and, separately, under each animated node inside it).
 * `mats.toon(gradientMap)` gives the shared vertex-coloured toon material for a ramp; `mats.outline`
 * the shared merged-outline material. Returns how many meshes it took away (for the logs).
 */
export function mergeRigid(node, mats) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const byRamp = new Map(), outlines = [], gone = [], nested = [];
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.anim) { if (!c.userData.premerged) nested.push(c); continue; }
      if (mergeable(c)) {
        _m.multiplyMatrices(inv, c.matrixWorld);
        const ramp = c.material.gradientMap, map = c.material.map ?? null, key = map ? `${ramp?.uuid}:${map.uuid}` : ramp;
        if (!byRamp.has(key)) byRamp.set(key, { ramp, map, geos: [] });
        byRamp.get(key).geos.push(colourGeo(c, _m, !!map));
        const ol = c.children.find((x) => x.userData.isOutline);
        if (ol) outlines.push(outlineGeo(c, _m, ol.userData.isOutline));
        gone.push(c);
      }
      walk(c);
    }
  };
  walk(node);
  let removed = 0;
  for (const c of gone) {
    // Anything else hanging off a merged part (not its outline) stays where it was.
    for (const k of [...c.children]) if (!k.userData.isOutline) c.parent.attach(k);
    c.removeFromParent();
    c.geometry.dispose();
    if (!mats.keep.has(c.material)) c.material.dispose();
    removed++;
  }
  for (const { ramp, map, geos } of byRamp.values()) {
    const g = mergeGeometries(geos, false); for (const x of geos) x.dispose();
    if (!g) continue;
    const mesh = new THREE.Mesh(g, mats.toon(ramp, map)); mesh.userData.merged = true; node.add(mesh); removed--;
  }

  if (outlines.length) {
    const g = mergeGeometries(outlines, false); for (const x of outlines) x.dispose();
    if (g) { const mesh = new THREE.Mesh(g, mats.outline); mesh.renderOrder = -1; mesh.userData.merged = true; node.add(mesh); removed--; }
  }
  for (const c of nested) removed += mergeRigid(c, mats);
  return removed;
}
