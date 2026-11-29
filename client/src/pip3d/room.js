// Pip's room: a small procedural room behind the character (a floor and rug, the back wall with a
// window, a desk with a lamp, a shelf of books and a plant, fairy lights), built like the easel and
// the bed. The light follows the local clock: a warm morning, plain daylight, the desk lamp in the
// evening and fairy lights at night; on Low power the room is dim. Pictures from the desk (a comic
// panel) hang on the wall. It's static, so it's merged like the chibi (merge.js): about seven draw
// calls in all, inside the render budget.

import * as THREE from "three";
import { mergeRigid, mergedOutlineMaterial } from "./merge";
import { makeRamp, TOON_STEPS, toonMat } from "./toon";

/** The room's lighting mood for an hour of the day (0–23), and Low power. */
export function roomMood(hour, lowPower = false) {
  const h = ((hour % 24) + 24) % 24;
  const time = h >= 6 && h < 11 ? "morning" : h >= 11 && h < 17 ? "day" : h >= 17 && h < 21 ? "evening" : "night";
  const base = {
    morning: { key: .95, keyColour: "#FFE2B8", hemi: 1, lamp: 0, fairy: 0, sky: ["#BFDFFF", "#FFD9B8"] },
    day: { key: 1, keyColour: "#FFFFFF", hemi: 1, lamp: 0, fairy: 0, sky: ["#7FC3F5", "#D8F0FF"] },
    evening: { key: .6, keyColour: "#FFC48A", hemi: .75, lamp: 1, fairy: .5, sky: ["#6B4FA0", "#F7A26B"] },
    night: { key: .32, keyColour: "#A9B8FF", hemi: .55, lamp: 0, fairy: 1, sky: ["#141038", "#2E2366"] },
  }[time];
  // Low power: a dim room, the lamp off, just the fairy lights
  return lowPower ? { ...base, time, low: true, key: base.key * .55, hemi: base.hemi * .6, lamp: 0, fairy: Math.max(.6, base.fairy) } : { ...base, time, low: false };
}

export function createRoom() {
  const group = new THREE.Group();
  const ramp = makeRamp(TOON_STEPS);
  const mats = { outline: mergedOutlineMaterial(), keep: new Set(), byRamp: new Map() };
  mats.toon = (r) => { if (!mats.byRamp.has(r)) { const m = toonMat({ color: 0xffffff, vertexColors: true, gradientMap: r }); mats.byRamp.set(r, m); mats.keep.add(m); } return mats.byRamp.get(r); };
  mats.keep.add(mats.outline);
  const toon = (c) => toonMat({ color: c, gradientMap: ramp });
  const OLM = new THREE.MeshBasicMaterial({ color: "#2A1C27", side: THREE.BackSide });
  const box = (parent, w, h, d, c, x, y, z, ol = .012) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), toon(c)); m.position.set(x, y, z); parent.add(m);
    if (ol) { const o = new THREE.Mesh(m.geometry, OLM); o.userData.isOutline = { w: ol, color: "#2A1C27" }; m.add(o); }
    return m;
  };
  const FLOOR = -.64, WALL = -1.75;
  // floor, rug, walls
  box(group, 9, .1, 9, "#C9A27E", 0, FLOOR - .05, WALL + 4.5, 0);
  { const rug = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, .02, 48), toon("#E7B4EE")); rug.scale.z = .55; rug.position.set(0, FLOOR + .01, .1); group.add(rug); }
  box(group, 8, 4.6, .1, "#EADFF2", 0, FLOOR + 2.3, WALL, 0);
  box(group, 8, .14, .06, "#FFF6EE", 0, FLOOR + .07, WALL + .08, 0); // skirting
  // the window, its frame and sill
  const win = new THREE.Group(); win.position.set(-1.75, 1.15, WALL + .06); group.add(win);
  for (const [w, h, x, y] of [[1.2, .08, 0, .54], [1.2, .08, 0, -.54], [.08, 1.16, -.56, 0], [.08, 1.16, .56, 0], [1.2, .05, 0, 0], [.05, 1.1, 0, 0]]) box(win, w, h, .08, "#FFFDF7", x, y, 0);
  box(win, 1.4, .07, .22, "#FFFDF7", 0, -.6, .08);
  // the desk, chair-less, with a lamp; the shelf with books and a plant
  const desk = new THREE.Group(); desk.position.set(1.75, FLOOR, WALL + .45); group.add(desk);
  box(desk, 1.5, .08, .62, "#B07A4F", 0, .78, 0);
  for (const [x, z] of [[-.68, -.25], [.68, -.25], [-.68, .25], [.68, .25]]) box(desk, .07, .78, .07, "#9A6842", x, .39, z);
  box(desk, .46, .3, .02, "#8E6CC9", -.3, .97, -.2, .008); // a little drawing propped up
  const lampAt = new THREE.Vector3(.45, 1.35, 0);
  { const l = new THREE.Group(); l.position.set(.45, .82, 0); desk.add(l);
    box(l, .22, .04, .22, "#3A3340", 0, 0, 0, .008); box(l, .03, .4, .03, "#3A3340", 0, .2, 0, .006);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(.17, .2, 24, 1, true), toon("#F4C542")); shade.position.set(0, .48, 0); l.add(shade); }
  const shelf = new THREE.Group(); shelf.position.set(1.35, 1.75, WALL + .16); group.add(shelf);
  box(shelf, 1.3, .06, .28, "#B07A4F", 0, 0, 0);
  ["#6C8FE6", "#E25C6E", "#F4C542", "#4FB27A", "#9B6BE0"].forEach((c, i) => box(shelf, .09, .3 - (i % 2) * .05, .2, c, -.5 + i * .11, .18 - (i % 2) * .025, 0, .006));
  { const pot = new THREE.Mesh(new THREE.CylinderGeometry(.09, .07, .14, 16), toon("#E9823A")); pot.position.set(.42, .1, 0); shelf.add(pot);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(.14, 16, 12), toon("#4FB27A")); leaf.position.set(.42, .27, 0); shelf.add(leaf); }
  group.updateMatrixWorld(true);
  mergeRigid(group, mats);

  // the sky in the window (a small canvas, redrawn when the time changes)
  const skyCv = document.createElement("canvas"); skyCv.width = 64; skyCv.height = 64;
  const skyTex = new THREE.CanvasTexture(skyCv); skyTex.colorSpace = THREE.SRGBColorSpace;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 1.04), new THREE.MeshBasicMaterial({ map: skyTex })); glass.position.set(-1.75, 1.15, WALL + .056); group.add(glass);
  // fairy lights along the top of the wall: little bulbs in one mesh, coloured per bulb
  const bulbs = [], cols = ["#FFE27A", "#F2A2C4", "#8FD8CC", "#C9A6FF"];
  for (let i = 0; i < 26; i++) { const t = i / 25, x = -3.2 + t * 6.4, y = FLOOR + 3.05 - Math.sin(t * Math.PI * 3) ** 2 * .22; const g = new THREE.SphereGeometry(.035, 8, 6); g.translate(x, y, WALL + .09);
    const c = new THREE.Color(cols[i % 4]), n = g.attributes.position.count, C = new Float32Array(n * 3); for (let k = 0; k < n; k++) { C[k * 3] = c.r; C[k * 3 + 1] = c.g; C[k * 3 + 2] = c.b; } g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.deleteAttribute("uv"); g.deleteAttribute("normal"); bulbs.push(g); }
  const fairyMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, toneMapped: false });
  const fairy = new THREE.Mesh(mergeBulbs(bulbs), fairyMat); group.add(fairy);
  // a soft glow under the lamp
  const glowCv = document.createElement("canvas"); glowCv.width = glowCv.height = 64;
  { const g = glowCv.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, "rgba(255,214,140,.9)"); r.addColorStop(1, "rgba(255,214,140,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const glowTex = new THREE.CanvasTexture(glowCv); glowTex.colorSpace = THREE.SRGBColorSpace;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.position.copy(lampAt).add(desk.position); glow.scale.setScalar(1.3); group.add(glow);
  // lights of its own: the lamp, and a faint pink from the fairy lights (always there, so turning them on and off never recompiles)
  const lamp = new THREE.PointLight("#FFC27A", 0, 4.5, 1.6); lamp.position.copy(glow.position); group.add(lamp);
  const fairyLight = new THREE.PointLight("#FFB8E6", 0, 6, 1.4); fairyLight.position.set(0, FLOOR + 2.6, WALL + .8); group.add(fairyLight);
  // pictures from the desk on the wall
  const frames = [];
  let mood = null;

  function drawSky(m) {
    const g = skyCv.getContext("2d"), gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, m.sky[0]); gr.addColorStop(1, m.sky[1]);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    if (m.time === "night") { let s = 3; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647; g.fillStyle = "#FFF8E1"; for (let i = 0; i < 22; i++) g.fillRect(rnd() * 64, rnd() * 64, 1.2, 1.2); g.beginPath(); g.arc(46, 16, 7, 0, Math.PI * 2); g.fill(); g.fillStyle = m.sky[0]; g.beginPath(); g.arc(49, 14, 6, 0, Math.PI * 2); g.fill(); }
    else if (m.time !== "evening") { g.fillStyle = "rgba(255,255,255,.9)"; for (const [x, y, r] of [[18, 22, 7], [26, 20, 9], [34, 23, 6]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); } }
    skyTex.needsUpdate = true;
  }
  return {
    group,
    /** Sets the time and Low power; returns the mood, for the stage's own lights. */
    update(hour, lowPower) {
      mood = roomMood(hour, lowPower);
      drawSky(mood);
      lamp.intensity = mood.lamp * 1.4; glow.visible = mood.lamp > 0;
      fairy.visible = mood.fairy > 0; fairyMat.opacity = .5 + .5 * mood.fairy; fairyLight.intensity = mood.fairy * .6;
      return mood;
    },
    get mood() { return mood; },
    /** Pictures (images that have loaded) to hang on the wall, at most two. */
    setPictures(imgs) {
      for (const f of frames.splice(0)) { group.remove(f); f.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } }); }
      imgs.slice(0, 2).forEach((img, i) => {
        const w = .9, h = w * (img.height / img.width || .66), f = new THREE.Group(); f.position.set(i ? -.62 : .3, FLOOR + 1.95 + (i ? .08 : 0), WALL + .07); f.rotation.z = i ? .03 : -.02;
        const tex = new THREE.Texture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
        const back = new THREE.Mesh(new THREE.PlaneGeometry(w + .08, h + .08), new THREE.MeshBasicMaterial({ color: "#2A1C27" })); f.add(back);
        const pic = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); pic.position.z = .005; f.add(pic);
        group.add(f); frames.push(f);
      });
    },
    dispose() {
      this.setPictures([]);
      group.traverse((o) => { o.geometry?.dispose(); for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) { if (m.map) m.map.dispose(); m.dispose(); } });
      for (const m of mats.keep) m.dispose();
      OLM.dispose(); ramp.dispose(); skyTex.dispose(); glowTex.dispose();
    },
  };
}

function mergeBulbs(geos) {
  const n = geos.reduce((s, g) => s + g.attributes.position.count, 0), P = new Float32Array(n * 3), C = new Float32Array(n * 3), idx = [];
  let o = 0;
  for (const g of geos) {
    P.set(g.attributes.position.array, o * 3); C.set(g.attributes.color.array, o * 3);
    for (const i of g.index.array) idx.push(i + o);
    o += g.attributes.position.count; g.dispose();
  }
  const out = new THREE.BufferGeometry(); out.setAttribute("position", new THREE.BufferAttribute(P, 3)); out.setAttribute("color", new THREE.BufferAttribute(C, 3)); out.setIndex(idx);
  return out;
}
