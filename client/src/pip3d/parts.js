// The builder's parts for the anime chibi, drawn from catalogue.json's `draw` parameters: clothes in
// five slots (top, bottom, outer, shoes, socks), arms and sleeves, hats, accessories, ears and
// tails. engine.js calls these from buildChibi with a context (its materials and helpers). Each
// part is plain meshes with toon materials, so merge.js folds the rigid ones into one mesh per
// toon ramp; patterns ride in vertex attributes (userData.pat) and tails wag in the shader, so a
// full outfit and nine kitsune tails stay within the draw budget.
//
// The version 1 outfits (hoodie, dress, dungarees, tracksuit, pyjamas), extras, ears and tails are
// drawn exactly as before: resolveLook (look.ts) maps them to these parts, and the builders below
// keep the old shapes for them. Plain JavaScript; docs/pip-builder.md says what each part is.

import * as THREE from "three";
import { part, patternCode } from "./catalogue";
import { hairLockGeo, sph, taperTube } from "./geo";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const FITTED = [[0, -.36], [.17, -.355], [.215, -.31], [.225, -.2], [.215, -.08], [.19, .01], [.15, .065], [.1, .095], [.06, .11], [0, .112]];
const PROFILES = {
  fitted: FITTED,
  boxy: FITTED,
  onesie: FITTED,
  flare: [[0, -.37], [.25, -.365], [.275, -.335], [.24, -.2], [.2, -.09], [.19, .01], [.15, .065], [.1, .095], [.06, .11], [0, .112]],
  robe: [[0, -.47], [.29, -.465], [.305, -.44], [.27, -.3], [.22, -.13], [.19, .01], [.15, .065], [.1, .095], [.06, .11], [0, .112]],
  tunic: [[0, -.42], [.235, -.415], [.25, -.385], [.228, -.22], [.215, -.08], [.19, .01], [.15, .065], [.1, .095], [.06, .11], [0, .112]],
};
const SCALE = { fitted: [1, 1, .84], boxy: [1.1, 1, .95], onesie: [1.04, 1, .88], flare: [1, 1, .9], robe: [1, 1, .9], tunic: [1, 1, .86] };
/** The radius of a lathe profile at height y. */
const radiusAt = (pts, y) => { for (let i = 1; i < pts.length; i++) if (y <= pts[i][1]) { const [r0, y0] = pts[i - 1], [r1, y1] = pts[i]; return r0 + (r1 - r0) * (y - y0) / (y1 - y0); } return 0; };
const starShapeGeo = (r, depth = .35) => { const st = new THREE.Shape(); for (let i = 0; i < 10; i++) { const rr = i % 2 ? r * .45 : r, an = i * Math.PI / 5 + Math.PI / 2; st[i ? "lineTo" : "moveTo"](Math.cos(an) * rr, Math.sin(an) * rr); } return new THREE.ExtrudeGeometry(st, { depth: r * depth, bevelEnabled: true, bevelSize: r * .12, bevelThickness: r * .12, bevelSegments: 2 }); };
const extrude = (shape, depth, bevel = .4) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: depth * bevel, bevelThickness: depth * bevel, bevelSegments: 3, curveSegments: 18 }); g.translate(0, 0, -depth / 2); return g; };

/**
 * The body's clothes, legs and arms. Returns the arms ({ pivot, hand, sx }) for the animation.
 * ctx: { add, toon, skinToon, lighten, darken, M, R, state, body, decalPatch }
 */
export function buildClothes(ctx) {
  const { add, toon, lighten, darken, M, R, body } = ctx;
  const cl = R.clothes;
  const topP = part("top", cl.top.id), botP = part("bottom", cl.bottom.id), outP = part("outer", cl.outer.id), shoeP = part("shoes", cl.shoes.id), sockP = part("socks", cl.socks.id);
  const td = topP?.draw ?? {}, bd = botP?.draw ?? {}, od = outP?.draw ?? {};
  const mat = (c, p) => { const m = toon(c); m.userData.pat = patternCode(p); return m; };
  const T = { m: mat(cl.top.c, cl.top.p), cuff: toon(lighten(cl.top.c, .35)), c: cl.top.c };
  const B = { m: mat(cl.bottom.c, cl.bottom.p), cuff: toon(lighten(cl.bottom.c, .35)), c: cl.bottom.c };
  const O = { m: mat(cl.outer.c, cl.outer.p), cuff: toon(lighten(cl.outer.c, .35)), c: cl.outer.c };
  const gold = toon("#F4C542"), white = M.white, ink = toon("#3A2434");
  const bits = new Set(td.bits ?? []);
  const kind = td.body ?? "fitted", prof = PROFILES[kind] ?? FITTED, sc = SCALE[kind] ?? SCALE.fitted;
  const lathe = (pts, m, s = [1, 1, .84], ol = "mid", seg = 56) => add(body, new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), m, [0, 0, 0], [0, 0, 0], s, ol);
  const front = (y, k = 1) => .185 * k - Math.max(0, -y - .2) * .02; // z of the torso front at height y
  const onFront = (x, y, k = 1) => Math.sqrt(Math.max(0, (radiusAt(prof, y) * sc[0]) ** 2 - x * x)) * sc[2] / sc[0] * k + .004;

  // ── top ──
  lathe(prof, T.m, sc);
  if (td.decal && ctx.decalPatch) ctx.decalPatch(prof);
  const hemY = prof[0][1];
  if (bits.has("rib")) add(body, new THREE.TorusGeometry(.205 * sc[0], .03, 10, 40), T.cuff, [0, hemY + .03, 0], [Math.PI / 2, 0, 0], [1, sc[2] / sc[0], 1], "thin");
  if (bits.has("pocket")) add(body, new THREE.CylinderGeometry(.1, .12, .1, 24, 1, true, -Math.PI * .4, Math.PI * .8), T.cuff, [0, -.21, .02], [0, 0, 0], [1, 1, 1.7], null);
  if (bits.has("strings")) for (const sx of [-1, 1]) { add(body, new THREE.CapsuleGeometry(.008, .08, 4, 8), T.cuff, [sx * .035, .03, .165], [.12, 0, 0], [1, 1, 1], null); add(body, new THREE.SphereGeometry(.016, 8, 6), T.cuff, [sx * .035, -.02, .17], [0, 0, 0], [1, 1, 1], null); }
  if (bits.has("hemtrim")) {
    if (kind === "flare" || kind === "robe") add(body, new THREE.TorusGeometry(prof[1][0] + .012, .018, 8, 48), T.cuff, [0, prof[1][1] + .02, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null);
    else add(body, new THREE.TorusGeometry(.205, .022, 10, 40), T.cuff, [0, -.335, 0], [Math.PI / 2, 0, 0], [1, .84, 1], null);
  }
  if (bits.has("waist")) add(body, new THREE.TorusGeometry(.2, .014, 8, 48), T.cuff, [0, -.1, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null);
  if (bits.has("goldtrim")) { add(body, new THREE.TorusGeometry(prof[1][0] + .012, .02, 8, 48), gold, [0, prof[1][1] + .02, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null); add(body, new THREE.BoxGeometry(.025, .5, .012), gold, [0, -.15, front(-.15, 1.05) + .01], [-.05, 0, 0], [1, 1, 1], null); }
  if (bits.has("bow") || bits.has("bigbow")) { const big = bits.has("bigbow") ? 1.8 : 1, bc = toon(bits.has("bigbow") ? lighten(T.c, .5) : "#F2A2C4");
    const bow = new THREE.Group(); bow.position.set(0, bits.has("bigbow") ? .04 : .075, bits.has("bigbow") ? .185 : .16); body.add(bow);
    for (const sx of [-1, 1]) add(bow, new THREE.ConeGeometry(.03 * big, .055 * big, 10), bc, [sx * .028 * big, 0, 0], [0, 0, sx * Math.PI / 2], [1, 1, .6], "thin");
    add(bow, new THREE.SphereGeometry(.016 * big, 10, 8), bc, [0, 0, .006], [0, 0, 0], [1, 1, 1], null); }
  if (bits.has("zip")) { add(body, new THREE.BoxGeometry(.012, .42, .01), white, [0, -.12, .182], [-.03, 0, 0], [1, 1, 1], null); add(body, new THREE.BoxGeometry(.026, .04, .012), toon("#D9D6E6"), [0, .07, .186], [0, 0, 0], [1, 1, 1], null); }
  if (bits.has("buttons")) for (let k = 0; k < 3; k++) add(body, new THREE.SphereGeometry(.013, 10, 8), kind === "flare" || kind === "robe" ? T.cuff : white, [0, .02 - k * .1, front(.02 - k * .1) + .004], [0, 0, 0], [1, 1, .5], null);
  if (bits.has("stars")) for (const [x, y, a] of [[-.11, -.05, .35], [.12, -.18, -.3], [-.07, -.27, .1], [.1, .02, -.2]]) { const st = new THREE.Shape(); for (let i = 0; i < 10; i++) { const r = i % 2 ? .009 : .022, an = i * Math.PI / 5 + Math.PI / 2; st[i ? "lineTo" : "moveTo"](Math.cos(an) * r, Math.sin(an) * r); }
    const m = add(body, new THREE.ShapeGeometry(st), toon("#F4C542"), [x, y, 0], [0, 0, a * 0], [1, 1, 1], null); const zf = Math.sqrt(Math.max(0, (radiusAt(prof, y) * sc[0]) ** 2 - x * x)) * sc[2] / sc[0] + .003; m.position.z = kind === "fitted" ? Math.sqrt(Math.max(0, .215 * .215 - x * x)) * .84 + .003 : zf; m.rotation.y = Math.atan2(x, m.position.z) * .9; }
  if (bits.has("cable")) for (const x of [-.06, .06]) add(body, taperTube([V(x, .02, 0), V(x + .01, -.12, 0), V(x, -.28, 0)].map((p) => p.setZ(onFront(p.x, p.y))), .012, .012, 10, 6), T.cuff, [0, 0, 0], [0, 0, 0], [1, 1, 1], null);
  if (bits.has("tie")) { const tc = toon("#C2473F"); add(body, new THREE.BoxGeometry(.035, .03, .012), tc, [0, .075, front(.075) + .008], [0, 0, 0], [1, 1, 1], null); add(body, new THREE.ConeGeometry(.03, .2, 4), tc, [0, -.04, front(-.04) + .01], [Math.PI, Math.PI / 4, 0], [1, 1, .3], "thin"); }
  if (bits.has("chestband")) add(body, new THREE.CylinderGeometry(.212, .218, .05, 40, 1, true), toon(lighten(T.c, .55)), [0, -.05, 0], [0, 0, 0], [1.02, 1, .86], null);
  if (bits.has("sidepanel")) for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.02, .3, .1), white, [sx * .2, -.15, 0], [0, 0, 0], [1, 1, 1], null);
  if (bits.has("plates")) { const pm = toon(lighten(T.c, .25)); add(body, new THREE.SphereGeometry(.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), pm, [0, -.06, .03], [Math.PI / 2 - .2, 0, 0], [1.05, .6, .9], "thin");
    for (const sx of [-1, 1]) add(body, new THREE.SphereGeometry(.09, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), pm, [sx * .16, .05, 0], [0, 0, -sx * .7], [1, .7, 1], "thin"); }
  if (bits.has("belt")) { add(body, new THREE.TorusGeometry(.215 * sc[0], .02, 8, 40), toon(kind === "boxy" ? "#6A6F80" : "#6B4430"), [0, -.17, 0], [Math.PI / 2, 0, 0], [1, sc[2] / sc[0] * 1.02, 1], null); add(body, new THREE.BoxGeometry(.05, .04, .015), gold, [0, -.17, onFront(0, -.17, 1.02) + .01], [0, 0, 0], [1, 1, 1], null); }
  if (bits.has("rope")) { add(body, new THREE.TorusGeometry(.215, .014, 8, 40), gold, [0, -.14, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null); add(body, new THREE.CapsuleGeometry(.012, .12, 4, 8), gold, [.07, -.22, onFront(.07, -.22) + .01], [0, 0, .1], [1, 1, 1], null); }
  if (bits.has("emblem")) add(body, starShapeGeo(.04), gold, [0, -.06, onFront(0, -.06, 1.06) + .02], [0, 0, 0], [1, 1, 1], "thin");
  if (bits.has("sash")) add(body, new THREE.TorusGeometry(.22, .028, 8, 40), toon(kind === "robe" ? "#F4C542" : "#C2473F"), [0, -.08, 0], [Math.PI / 2 - .5, 0, .3], [1, .88, 1], null);
  if (bits.has("panel")) { add(body, new THREE.BoxGeometry(.12, .08, .02), toon("#3A3340"), [0, -.06, onFront(0, -.06, 1.08) + .01], [0, 0, 0], [1, 1, 1], "thin"); for (const [x, c] of [[-.03, "#E25C6E"], [0, "#F4C542"], [.03, "#7FD0C9"]]) add(body, new THREE.SphereGeometry(.01, 8, 6), toon(c), [x, -.06, onFront(0, -.06, 1.08) + .022], [0, 0, 0], [1, 1, 1], null); }
  if (bits.has("belly")) add(body, new THREE.SphereGeometry(.17, 24, 16), toon(lighten(T.c, .5)), [0, -.17, .07], [0, 0, 0], [.85, 1.1, .75], null);
  if (bits.has("spines")) for (let k = 0; k < 4; k++) add(body, new THREE.ConeGeometry(.03, .07, 8), toon(darken(T.c, .2)), [0, .05 - k * .1, -radiusAt(prof, .05 - k * .1) * sc[2] - .01], [-Math.PI / 2 - .3, 0, 0], [1, 1, .6], "thin");
  if (bits.has("petals")) for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2; add(body, new THREE.SphereGeometry(.07, 12, 8), toon(lighten(T.c, k % 2 ? .1 : .35)), [Math.sin(a) * .26, -.35, Math.cos(a) * .23], [0, a, 0], [1, .45, .5], null); }
  if (bits.has("wings")) for (const sx of [-1, 1]) { const w = new THREE.Shape(); w.moveTo(0, 0); w.bezierCurveTo(.1, .18, .24, .2, .22, .06); w.bezierCurveTo(.2, 0, .1, -.04, 0, -.02);
    add(body, extrude(w, .012), toon(lighten(T.c, .4)), [sx * .05, .0, -.17], [0, sx > 0 ? -.5 : Math.PI + .5, 0], [1, 1, 1], "thin"); }
  if (bits.has("brooch")) add(body, starShapeGeo(.03), gold, [0, .045, front(.045) + .02], [0, 0, 0], [1, 1, 1], "thin");
  if (bits.has("lace")) add(body, new THREE.TorusGeometry(prof[1][0] + .01, .02, 6, 40), white, [0, prof[1][1] + .015, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null);
  if (bits.has("apron")) add(body, new THREE.BoxGeometry(.24, .3, .02), white, [0, -.2, onFront(0, -.2, 1.02) + .008], [-.12, 0, 0], [1, 1, 1], "thin");
  if (bits.has("neon")) for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.012, .36, .012), toon("#7FD0C9"), [sx * .08, -.12, onFront(sx * .08, -.12) + .006], [-.03, 0, 0], [1, 1, 1], null);
  if (bits.has("gears")) for (const [x, y] of [[-.08, -.02], [.09, -.12]]) add(body, new THREE.TorusGeometry(.028, .01, 6, 8), gold, [x, y, onFront(x, y) + .01], [0, 0, 0], [1, 1, 1], null);
  if (bits.has("leaftrim")) for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; add(body, new THREE.ConeGeometry(.03, .07, 4), toon(darken(T.c, .2)), [Math.sin(a) * .245, -.42, Math.cos(a) * .21], [Math.PI, a, 0], [1, 1, .4], null); }

  // ── neck: the neckline the top asks for, and the skin neck in shade under the chin ──
  const neck = td.neck ?? "crew";
  if (neck === "hood") add(body, new THREE.SphereGeometry(.15, 24, 16, 0, Math.PI * 2, 0, Math.PI * .5), T.m, [0, .06, -.1], [-1.35, 0, 0], [1.1, .85, .7], "thin");
  if (neck === "round") for (const sx of [-1, 1]) add(body, new THREE.SphereGeometry(.06, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), white, [sx * .045, .1, .085], [.95, 0, sx * -.5], [1, .35, .8], "thin");
  if (neck === "collar") for (const sx of [-1, 1]) add(body, new THREE.SphereGeometry(.06, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), T.cuff, [sx * .045, .1, .085], [.95, 0, sx * -.5], [1, .35, .8], "thin");
  if (neck === "sailor") { add(body, new THREE.BoxGeometry(.3, .14, .02), white, [0, .07, -.15], [.35, 0, 0], [1, 1, 1], "thin"); for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.03, .14, .012), white, [sx * .06, .05, .16], [-.3, 0, sx * .5], [1, 1, 1], null); }
  if (neck === "high") add(body, new THREE.CylinderGeometry(.085, .095, .06, 24, 1, true), T.m, [0, .12, 0], [0, 0, 0], [1, 1, .9], "thin");
  if (neck === "ruff") add(body, new THREE.TorusGeometry(.08, .035, 8, 16), white, [0, .1, .02], [Math.PI / 2, 0, 0], [1, .9, 1], "thin");
  if (neck === "wrap") for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.03, .2, .012), T.cuff, [sx * .04, .0, front(0) + .006], [-.1, 0, sx * .45], [1, 1, 1], null);
  if (neck === "laced") for (let k = 0; k < 3; k++) add(body, new THREE.BoxGeometry(.04, .006, .006), toon("#6B4430"), [0, .06 - k * .035, front(.06 - k * .035) + .006], [0, 0, (k % 2 ? 1 : -1) * .4], [1, 1, 1], null);
  // the old outfits' ring at the neck: crew and high necks get one, a hood or collar its own
  if (neck === "crew" || neck === "high" || neck === "laced" || neck === "wrap" || neck === "ruff") add(body, new THREE.TorusGeometry(.075, .028, 10, 28), neck === "crew" ? toon(lighten(T.c, .2)) : T.cuff, [0, .1, 0], [Math.PI / 2, 0, 0], [1, .9, 1], "thin");
  add(body, new THREE.CylinderGeometry(.045, .055, .2, 20), ctx.skinShade, [0, .19, .0], [0, 0, 0], [1, 1, .9], "thin");
  if (neck === "hood" || neck === "collar") add(body, new THREE.TorusGeometry(.075, .03, 10, 28), T.cuff, [0, .1, 0], [Math.PI / 2, 0, 0], [1, .9, 1], "thin");

  // ── bottom ──
  const full = !!td.full;
  const legsKind = full ? (td.legs === "trousers" ? "trousers" : "skin") : (bd.legs ?? "skin");
  const L = full ? T : B, lbits = new Set(full ? [] : bd.bits ?? []);
  if (!full && bd.legs === "bib") { // dungarees: bib, straps, buttons and a front pocket over the shorts
    lathe([[0, -.375], [.2, -.37], [.232, -.33], [.236, -.2], [.226, -.13], [.0, -.13]], B.m, [1, 1, .86]);
    add(body, new THREE.BoxGeometry(.2, .16, .03), B.m, [0, -.06, .17], [-.12, 0, 0], [1, 1, 1], "thin");
    add(body, new THREE.BoxGeometry(.09, .05, .012), B.cuff, [0, -.075, .186], [-.12, 0, 0], [1, 1, 1], null);
    for (const sx of [-1, 1]) { add(body, new THREE.BoxGeometry(.035, .2, .02), B.m, [sx * .085, .04, .13], [-.55, 0, sx * .12], [1, 1, 1], "thin");
      add(body, new THREE.CylinderGeometry(.016, .016, .012, 12), toon("#F4C542"), [sx * .08, .0, .18], [Math.PI / 2 - .12, 0, 0], [1, 1, 1], null); }
  }
  if (!full && bd.legs === "shorts") lathe([[0, -.385], [.2, -.38], [.234, -.34], [.236, -.2], [.226, -.13], [.0, -.13]], B.m, [1, 1, .86]);
  if (!full && (bd.legs === "skirt" || bd.legs === "pleated")) {
    lathe([[0, -.4], [.27, -.395], [.288, -.37], [.248, -.24], [.23, -.13], [.0, -.13]], B.m, [1, 1, .88], "mid", bd.legs === "pleated" ? 14 : 56);
    if (bd.legs === "pleated") add(body, new THREE.TorusGeometry(.232, .012, 6, 40), B.cuff, [0, -.14, 0], [Math.PI / 2, 0, 0], [1, .88, 1], null);
  }
  const sockD = sockP?.draw ?? {}, sockM = toon(cl.socks.c);
  for (const sx of [-1, 1]) {
    if (legsKind === "trousers" || legsKind === "leggings") {
      const tight = legsKind === "leggings" || bd.legs === "leggings";
      add(body, taperTube([V(sx * .085, -.3, 0), V(sx * .088, -.39, .005), V(sx * .086, -.47, .01)], tight ? .068 : .074, tight ? .06 : .066), L.m, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
      if (!tight && (full || lbits.has("cuff") || lbits.has("roll") || lbits.size === 0)) add(body, new THREE.CylinderGeometry(.067, .067, lbits.has("roll") ? .045 : .03, 20), lbits.has("roll") ? toon(lighten(L.c, .3)) : L.cuff, [sx * .086, -.462, .01], [0, 0, 0], [1, 1, 1], "thin");
      if (lbits.has("stripe")) add(body, new THREE.BoxGeometry(.008, .16, .02), white, [sx * .158, -.38, .005], [0, 0, 0], [1, 1, 1], null);
      if (lbits.has("pockets")) add(body, new THREE.BoxGeometry(.012, .06, .05), L.cuff, [sx * .158, -.36, .01], [0, 0, 0], [1, 1, 1], null);
    } else {
      const tights = sockD.to === "tights";
      add(body, taperTube([V(sx * .085, -.3, 0), V(sx * .087, -.39, .005), V(sx * .085, -.45, .01)], tights ? .07 : .068, tights ? .06 : .058), tights ? sockM : M.skin, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
      if (!full && (bd.legs === "shorts" || bd.legs === "bib")) add(body, taperTube([V(sx * .086, -.32, 0), V(sx * .088, -.39, .004)], .078, .076), B.m, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
      if (sockD.to === "ankle" || sockD.to === "knee") {
        const knee = sockD.to === "knee";
        add(body, new THREE.CylinderGeometry(.062, .064, knee ? .1 : .06, 20), sockM, [sx * .085, knee ? -.43 : -.445, .01], [0, 0, 0], [1, 1, 1], "thin");
        if (sockD.stripes) for (const y of [-.405, -.445]) add(body, new THREE.CylinderGeometry(.0645, .0655, .014, 20), white, [sx * .085, y, .01], [0, 0, 0], [1, 1, 1], null);
      }
      if (sockD.to === "warmers") add(body, new THREE.CylinderGeometry(.072, .074, .08, 20), sockM, [sx * .085, -.425, .01], [0, 0, 0], [1, 1, 1], "thin");
    }
    // shoes: round two-tone trainers, or boots (a shaft up the leg), pointy or curly toes
    const sd = shoeP?.draw ?? {}, shoeM = toon(cl.shoes.c), soleM = toon(sd.sole ?? "#B79CB0"), sbits = new Set(sd.bits ?? []);
    const toeZ = sd.toe === "point" ? 1.62 : 1.42;
    add(body, new THREE.SphereGeometry(.08, 24, 16), shoeM, [sx * .085, -.5, .03], [0, 0, 0], [1.05, sd.thick ? .75 : .62, toeZ], "mid");
    add(body, new THREE.CylinderGeometry(.084, .084, sd.thick ? .04 : .022, 24), soleM, [sx * .085, sd.thick ? -.54 : -.535, .035], [0, 0, 0], [1.05, 1, toeZ], null);
    if (sd.h) add(body, new THREE.CylinderGeometry(.07, .072, sd.h, 20), shoeM, [sx * .085, -.48 + sd.h / 2, .01], [0, 0, 0], [1, 1, 1], "thin");
    if (sd.toe === "curl") add(body, taperTube([V(sx * .085, -.5, .13), V(sx * .085, -.47, .19), V(sx * .085, -.43, .17)], .03, .012, 10, 8), shoeM, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
    if (sbits.has("laces")) for (const y of [-.47, -.455]) add(body, new THREE.BoxGeometry(.05, .006, .01), white, [sx * .085, y + (sd.h ? sd.h * .6 : 0), .085], [-.4, 0, 0], [1, 1, 1], null);
    if (sbits.has("strap")) add(body, new THREE.BoxGeometry(.13, .012, .02), shoeM, [sx * .085, -.462, .055], [-.6, 0, 0], [1, 1, 1], null);
    if (sbits.has("straps")) add(body, new THREE.TorusGeometry(.07, .01, 6, 20), soleM, [sx * .085, -.47, .04], [Math.PI / 2, 0, 0], [1, 1.3, 1], null);
    if (sbits.has("bunny")) for (const ex of [-1, 1]) add(body, new THREE.CapsuleGeometry(.018, .06, 4, 8), shoeM, [sx * .085 + ex * .025, -.44, .1], [-.5, 0, ex * .3], [1, 1, .6], "thin");
    if (sbits.has("plates") || sbits.has("band")) add(body, new THREE.TorusGeometry(.072, .014, 6, 20), soleM, [sx * .085, -.45 + (sd.h ?? 0) * .6, .01], [Math.PI / 2, 0, 0], [1, 1, 1], null);
    if (sbits.has("buckle")) add(body, new THREE.BoxGeometry(.03, .025, .01), toon("#D9D6E6"), [sx * .085 + sx * .07, -.44, .02], [0, sx * Math.PI / 2, 0], [1, 1, 1], null);
  }

  // ── outer layer: an open coat over the top, or a cape on the back ──
  const coat = od.kind === "coat", cape = od.kind === "cape";
  if (coat) {
    const len = od.len ?? -.33, k = od.puffy ? 1.18 : 1.1;
    const pts = [[0, len], [.2, len + .005], [.24, len + .035], [.25, -.2], [.232, -.08], [.2, .015], [.155, .07], [.1, .1], [.06, .115], [0, .118]].filter(([, y], i) => i === 0 || y >= len);
    const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r * k, y)), 40, .42, Math.PI * 2 - .84);
    add(body, g, O.m, [0, 0, 0], [0, 0, 0], [1, 1, .86], "mid");
    const obits = new Set(od.bits ?? []);
    for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.035, .1 - len, .02), O.cuff, [sx * .09, (len + .1) / 2, .2 * k * .86 - .01], [-.05, 0, sx * .12], [1, 1, 1], null); // lapels
    if (obits.has("buttons") || obits.has("toggles")) for (let i = 0; i < 3; i++) add(body, obits.has("toggles") ? new THREE.CapsuleGeometry(.008, .03, 4, 6) : new THREE.SphereGeometry(.012, 8, 6), obits.has("goldtrim") ? gold : O.cuff, [.11, .0 - i * .09, .19 * k], [0, 0, Math.PI / 2], [1, 1, 1], null);
    if (obits.has("goldtrim")) add(body, new THREE.TorusGeometry(.26 * k, .014, 6, 40, Math.PI * 2 - .84), gold, [0, len + .02, 0], [Math.PI / 2, 0, Math.PI / 2 + .42], [1, .86, 1], null);
    if (obits.has("pockets")) for (const sx of [-1, 1]) add(body, new THREE.BoxGeometry(.07, .05, .012), O.cuff, [sx * .15, -.22, .2], [0, sx * .55, 0], [1, 1, 1], null);
    if (obits.has("badge")) add(body, starShapeGeo(.022), gold, [-.12, .0, .19 * k], [0, -.5, 0], [1, 1, 1], null);
    if (obits.has("quilt")) for (const y of [-.05, -.17]) add(body, new THREE.TorusGeometry(.25 * k, .008, 6, 40, Math.PI * 2 - .84), O.cuff, [0, y, 0], [Math.PI / 2, 0, Math.PI / 2 + .42], [1, .86, 1], null);
    if (obits.has("rib")) add(body, new THREE.TorusGeometry(.24 * k, .022, 8, 40, Math.PI * 2 - .84), O.cuff, [0, len + .02, 0], [Math.PI / 2, 0, Math.PI / 2 + .42], [1, .86, 1], null);
    if (obits.has("letter")) add(body, new THREE.BoxGeometry(.05, .06, .01), white, [-.12, -.05, .2], [0, -.55, 0], [1, 1, 1], null);
    if (obits.has("hood")) add(body, new THREE.SphereGeometry(.16, 24, 16, 0, Math.PI * 2, 0, Math.PI * .5), O.m, [0, .07, -.12], [-1.35, 0, 0], [1.1, .85, .7], "thin");
  }
  if (cape) {
    const len = od.len ?? -.5;
    const g = new THREE.CylinderGeometry(.16, .3, .14 - len, 32, 4, true, Math.PI * .55, Math.PI * .9);
    add(body, g, O.m, [0, (.11 + len) / 2, -.03], [0, 0, 0], [1, 1, .9], "mid");
    add(body, new THREE.SphereGeometry(.024, 10, 8), gold, [0, .09, .12], [0, 0, 0], [1, 1, 1], null);
    if ((od.bits ?? []).includes("hood")) add(body, new THREE.SphereGeometry(.16, 24, 16, 0, Math.PI * 2, 0, Math.PI * .5), O.m, [0, .07, -.12], [-1.35, 0, 0], [1.1, .85, .7], "thin");
  }

  // ── arms: sleeves from the shoulder (the coat's, if there's one), cuffs, and mitten hands ──
  const sleeves = coat ? "long" : (td.sleeves ?? "long");
  const sleeveM = coat ? O.m : T.m, sleeveCuff = coat ? O.cuff : T.cuff, sr = coat ? 1.12 : 1;
  const arms = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * .165, .03, 0); pivot.userData.anim = true; body.add(pivot);
    if (sleeves === "long" || sleeves === "wide") {
      add(pivot, taperTube([V(0, 0, 0), V(sx * .045, -.1, .005), V(sx * .075, -.2, .012)], .078 * sr, (sleeves === "wide" ? .1 : .058) * sr), sleeveM, [0, 0, 0], [0, 0, 0], [1, 1, 1], "mid");
      add(pivot, new THREE.TorusGeometry(sleeves === "wide" ? .085 : .055 * sr, .02, 8, 20), sleeves === "wide" ? gold : sleeveCuff, [sx * .078, -.205, .012], [Math.PI / 2, 0, sx * .3], [1, 1, 1], null);
      if (!coat && bits.has("stripe")) add(pivot, taperTube([V(sx * .07, -.01, 0), V(sx * .112, -.1, .004), V(sx * .14, -.18, .01)], .009, .008), white, [0, 0, 0], [0, 0, 0], [1, 1, 1], null);
    } else { // short or puffed sleeves: a sleeve at the shoulder, then a bare arm
      add(pivot, taperTube([V(sx * .015, -.02, 0), V(sx * .045, -.1, .005), V(sx * .075, -.21, .012)], .052, .046), M.skin, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
      add(pivot, new THREE.SphereGeometry(.082, 20, 14), sleeveM, [sx * .02, -.04, 0], [0, 0, sx * .3], [1, sleeves === "puff" ? 1.05 : .9, 1], "mid");
      add(pivot, new THREE.TorusGeometry(.062, .014, 8, 20), sleeves === "puff" ? white : sleeveCuff, [sx * .036, -.1, .003], [Math.PI / 2, 0, sx * .3], [1, 1, 1], null);
    }
    const hand = new THREE.Group(); hand.position.set(sx * .085, -.262, .016); hand.userData.anim = true; pivot.add(hand);
    add(hand, new THREE.SphereGeometry(.068, 22, 16), M.skin, [0, 0, 0], [0, 0, sx * .2], [.95, 1.12, .78], "thin");
    add(hand, new THREE.SphereGeometry(.03, 12, 10), M.skin, [-sx * .05, .02, .032], [0, 0, -sx * .5], [1, 1.35, 1], "thin");
    arms.push({ pivot, hand, sx });
  }
  return arms;
}

// ── hats (head space: the head is a unit sphere, scaled with the head) ───────────────────────────

export function buildHat(ctx) {
  const { add, toon, lighten, darken, R, head } = ctx;
  if (!R.hat) return null;
  const p = part("hat", R.hat.id), d = p?.draw ?? {}, c = R.hat.c, m = toon(c), dk = toon(darken(c, .15)), gold = toon("#F4C542");
  const g = new THREE.Group(); head.add(g);
  const dome = (th = .41, sc = [1.05, 1.12, 1.02]) => add(g, new THREE.SphereGeometry(1.27, 48, 24, 0, Math.PI * 2, 0, Math.PI * th), m, [0, 0, 0], [0, 0, 0], sc, "mid");
  switch (d.kind) {
    case "beanie": { // the version 1 beanie, exactly
      g.position.set(0, .06, -.04); g.rotation.x = -.22;
      const capR = 1.27, th = Math.PI * .41, edgeR = Math.sin(th) * capR, edgeY = Math.cos(th) * capR * 1.12;
      add(g, new THREE.SphereGeometry(capR, 48, 24, 0, Math.PI * 2, 0, th), m, [0, 0, 0], [0, 0, 0], [1.05, 1.12, 1.02], "mid");
      add(g, new THREE.CylinderGeometry(edgeR * 1.08, edgeR * 1.1, .26, 56, 1, true), dk, [0, edgeY + .02, 0], [0, 0, 0], [1.05, 1, 1.02], "mid");
      const rib = toon(darken(c, .22));
      for (let k = 0; k < 36; k++) { const a = k / 36 * Math.PI * 2; add(g, new THREE.BoxGeometry(.035, .24, .02), rib, [Math.sin(a) * edgeR * 1.095 * 1.05, edgeY + .02, Math.cos(a) * edgeR * 1.095 * 1.02], [0, a, 0], [1, 1, 1], null); }
      add(g, new THREE.SphereGeometry(.26, 18, 14), m, [0, capR * 1.12 + .14, 0], [0, 0, 0], [1, 1, 1], "thin");
      break;
    }
    case "cap": g.position.set(0, .1, -.02); g.rotation.x = -.15; dome(.36); add(g, new THREE.CylinderGeometry(.75, .75, .05, 32, 1, false, -Math.PI / 2, Math.PI), dk, [0, .62, .62], [-.15, 0, 0], [1, 1, 1.2], "thin"); add(g, new THREE.SphereGeometry(.09, 10, 8), dk, [0, 1.38, 0], [0, 0, 0], [1, .5, 1], null); break;
    case "bucket": g.position.set(0, .12, -.02); g.rotation.x = -.12; dome(.34, [1.02, .95, 1]); add(g, new THREE.CylinderGeometry(1.15, 1.55, .3, 40, 1, true), m, [0, .55, 0], [0, 0, 0], [1, 1, 1], "mid"); break;
    case "cone": { // witch and wizard hats: a wide brim and a tall, bent cone
      g.position.set(0, .55, -.05); g.rotation.x = -.18;
      add(g, new THREE.CylinderGeometry(d.brim ?? 1.6, d.brim ?? 1.6, .07, 40), m, [0, 0, 0], [0, 0, 0], [1, 1, 1], "mid");
      const tall = d.tall ?? 1.5, bend = d.bend ?? .2;
      add(g, taperTube([V(0, 0, 0), V(0, tall * .45, -bend * .2), V(bend * .3, tall * .8, -bend * .8), V(bend * 1.2, tall, -bend * 1.2)], 1.02, .04, 24, 28), m, [0, 0, 0], [0, 0, 0], [1, 1, 1], "mid");
      add(g, new THREE.TorusGeometry(.98, .07, 8, 40), toon(d.stars ? "#F4C542" : "#8E6CC9"), [0, .12, 0], [Math.PI / 2, 0, 0], [1, 1, 1], null);
      if (d.stars) for (const [x, y, z] of [[.4, .5, .55], [-.35, .9, .35], [.1, 1.2, .2]]) { const s = add(g, starShapeGeo(.12), gold, [x, y, z], [0, 0, 0], [1, 1, 1], null); s.lookAt(s.position.clone().multiplyScalar(3)); }
      break;
    }
    case "crown": { g.position.set(0, 1.0, -.05); g.rotation.x = -.15;
      add(g, new THREE.CylinderGeometry(.55, .5, .28, 32, 1, true), m, [0, 0, 0], [0, 0, 0], [1, 1, 1], "mid");
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; add(g, new THREE.ConeGeometry(.11, .3, 6), m, [Math.sin(a) * .53, .27, Math.cos(a) * .53], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.SphereGeometry(.05, 8, 6), toon(k % 2 ? "#E25C6E" : "#6C8FE6"), [Math.sin(a) * .56, 0, Math.cos(a) * .56], [0, 0, 0], [1, 1, .6], null); }
      break; }
    case "tiara": { g.position.set(0, .78, .1); g.rotation.x = -.35;
      add(g, new THREE.TorusGeometry(.86, .04, 8, 40, Math.PI), m, [0, 0, 0], [Math.PI / 2, 0, Math.PI], [1, 1, 1], "thin");
      add(g, new THREE.ConeGeometry(.1, .32, 6), m, [0, .14, .86], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.SphereGeometry(.07, 10, 8), toon("#8FD8CC"), [0, .1, .9], [0, 0, 0], [1, 1, 1], null);
      for (const sx of [-1, 1]) add(g, new THREE.ConeGeometry(.06, .18, 6), m, [sx * .45, .08, .74], [0, 0, 0], [1, 1, 1], "thin");
      break; }
    case "beret": g.position.set(-.1, .95, -.05); g.rotation.set(-.2, 0, .3); add(g, new THREE.SphereGeometry(1.0, 32, 16), m, [0, 0, 0], [0, 0, 0], [1.05, .28, 1.05], "mid"); add(g, new THREE.CylinderGeometry(.04, .025, .14, 8), m, [0, .32, 0], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "band": { g.position.set(0, .48, 0); g.rotation.x = -.35; add(g, new THREE.TorusGeometry(1.1, .07, 8, 48), m, [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1], "thin");
      if (d.tails) for (const sx of [-1, 1]) add(g, new THREE.BoxGeometry(.12, .5, .03), m, [sx * .12, -.2, -1.12], [.2, 0, sx * .35], [1, 1, 1], "thin");
      break; }
    case "flowers": { g.position.set(0, .62, 0); g.rotation.x = -.3; add(g, new THREE.TorusGeometry(1.08, .05, 6, 40), toon("#4FB27A"), [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1], null);
      ["#F2A2C4", "#FFF6EE", "#F4C542", "#B6A2F0", "#F7A055", "#FFF6EE", "#F2A2C4"].forEach((fc, k) => { const a = (k / 7 - .5) * Math.PI * 1.6, x = Math.sin(a) * 1.1, z = Math.cos(a) * 1.1;
        for (let q = 0; q < 5; q++) { const b = q / 5 * Math.PI * 2; add(g, new THREE.SphereGeometry(.09, 8, 6), toon(fc), [x + Math.cos(b) * .1, .05 + Math.sin(b) * .1, z], [0, 0, 0], [1, 1, .5], null); }
        add(g, new THREE.SphereGeometry(.06, 8, 6), gold, [x, .05, z + .03], [0, 0, 0], [1, 1, 1], null); });
      break; }
    case "halo": g.position.set(0, 1.55, -.1); g.rotation.x = -.25; add(g, new THREE.TorusGeometry(.62, .07, 10, 40), m, [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1], "thin"); break;
    case "tricorn": g.position.set(0, .12, -.02); g.rotation.x = -.18; dome(.34, [1, .92, 1]); add(g, new THREE.CylinderGeometry(1.75, 1.75, .12, 3), m, [0, .62, 0], [0, Math.PI, 0], [1, 1, 1], "mid"); add(g, starShapeGeo(.12), toon("#FFF6EE"), [0, .9, 1.0], [0, 0, 0], [1, 1, 1], null); break;
    case "sunhat": g.position.set(0, .12, -.02); g.rotation.x = -.15; dome(.34, [1.02, .92, 1]); add(g, new THREE.CylinderGeometry(2.0, 2.0, .05, 40), m, [0, .6, 0], [0, 0, 0], [1, 1, 1], "mid"); add(g, new THREE.CylinderGeometry(1.08, 1.12, .16, 40, 1, true), toon("#F2A2C4"), [0, .72, 0], [0, 0, 0], [1, 1, 1], null); break;
    case "tophat": { g.position.set(0, .95, -.08); g.rotation.set(-.15, 0, .12);
      add(g, new THREE.CylinderGeometry(.62, .62, .05, 32), m, [0, 0, 0], [0, 0, 0], [1.3, 1, 1.3], "mid"); add(g, new THREE.CylinderGeometry(.5, .52, .75, 32), m, [0, .38, 0], [0, 0, 0], [1, 1, 1], "mid");
      add(g, new THREE.CylinderGeometry(.53, .53, .12, 32, 1, true), toon("#B07A4F"), [0, .1, 0], [0, 0, 0], [1, 1, 1], null);
      for (const sx of [-1, 1]) { add(g, new THREE.CylinderGeometry(.13, .13, .1, 16), toon("#B07A4F"), [sx * .2, .14, .5], [Math.PI / 2, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.CylinderGeometry(.1, .1, .02, 16), toon("#8FD8CC"), [sx * .2, .14, .56], [Math.PI / 2, 0, 0], [1, 1, 1], null); }
      break; }
    case "bubble": { // a see-through space helmet (its own draw: it can't merge) and a collar ring
      const b = new THREE.Mesh(new THREE.SphereGeometry(1.75, 32, 20), new THREE.MeshPhysicalMaterial({ color: lighten(c, .4), transparent: true, opacity: .22, roughness: .05, depthWrite: false }));
      b.userData.noMerge = true; b.renderOrder = 3; b.position.y = .05; g.add(b);
      add(ctx.body, new THREE.TorusGeometry(.14, .04, 10, 32), toon("#D9D6E6"), [0, .13, 0], [Math.PI / 2, 0, 0], [1, .95, 1], "thin");
      break; }
    default: break;
  }
  return g;
}

// ── accessories ────────────────────────────────────────────────────────────────────────────────

/** Extras on the head, face, neck and back, and up to two things to hold (right hand first). */
export function buildAccessories(ctx, arms) {
  const { add, toon, lighten, darken, R, head, body, state } = ctx;
  let held = 0;
  for (const a of R.acc) {
    const p = part("acc", a.id); if (!p) continue;
    const d = p.draw ?? {};
    // the version 1 extras keep their old colours (the bow's turns blue on pink hair; the backpack's on a peach outfit)
    let c = a.c ?? p.c ?? "#F2A2C4";
    if (!a.c && a.id === "bow") c = state.hair === "pink" && !state.hairHex ? "#6C8FE6" : "#F2A2C4";
    if (!a.c && a.id === "backpack") c = state.outfit === "peach" ? "#6C8FE6" : "#F7A055";
    const m = toon(c);
    switch (d.kind) {
      case "bow": { const bw = new THREE.Group(); bw.position.copy(sph(Math.PI * .2, -.95, 1.12)); bw.rotation.set(-.2, -.6, .35); head.add(bw);
        for (const sx of [-1, 1]) add(bw, new THREE.ConeGeometry(.17, .3, 16), m, [sx * .16, 0, 0], [0, 0, sx * Math.PI / 2], [1, 1, .5], "thin");
        add(bw, new THREE.SphereGeometry(.08, 12, 10), toon(darken(c, .15)), [0, 0, .02], [0, 0, 0], [1, 1, .8], "thin"); break; }
      case "clip": add(head, new THREE.CapsuleGeometry(.035, .2, 4, 10), m, sph(Math.PI * .3, .62, 1.12).toArray(), [0, .62, .9], [1, 1, .7], "thin"); break;
      case "starclips": for (const [th, an] of [[.28, .72], [.36, .5]]) { const s = add(head, starShapeGeo(.09), m, sph(Math.PI * th, an, 1.13).toArray(), [0, 0, 0], [1, 1, 1], "thin"); s.lookAt(s.position.clone().multiplyScalar(2)); } break;
      case "flowerclip": { const at = sph(Math.PI * .27, -.7, 1.13); for (let q = 0; q < 5; q++) { const b = q / 5 * Math.PI * 2; add(head, new THREE.SphereGeometry(.07, 8, 6), m, at.clone().add(V(Math.cos(b) * .08, Math.sin(b) * .08, .02)).toArray(), [0, 0, 0], [1, 1, .5], "thin"); }
        add(head, new THREE.SphereGeometry(.05, 8, 6), toon("#F4C542"), at.clone().add(V(0, 0, .05)).toArray(), [0, 0, 0], [1, 1, 1], null); break; }
      case "butterfly": { const bf = new THREE.Group(); bf.position.copy(sph(Math.PI * .3, .7, 1.13)); bf.lookAt(bf.position.clone().multiplyScalar(2)); head.add(bf);
        for (const sx of [-1, 1]) { add(bf, new THREE.SphereGeometry(.1, 12, 8), m, [sx * .09, .04, 0], [0, 0, sx * .5], [1, .7, .2], "thin"); add(bf, new THREE.SphereGeometry(.07, 10, 8), toon(lighten(c, .3)), [sx * .07, -.06, 0], [0, 0, -sx * .4], [1, .7, .2], "thin"); } break; }
      case "glasses": { const gl = new THREE.Group(); gl.position.set(0, -.01, 1.03); head.add(gl);
        for (const x of [-.27, .27]) {
          if (d.star) { add(gl, starShapeGeo(.24, .15), m, [x, 0, 0], [0, 0, 0], [1, 1, .3], null); }
          else add(gl, new THREE.TorusGeometry(.2, .025, 10, 32), m, [x, 0, 0], [0, 0, 0], [1, 1, 1], null);
          if (d.dark) add(gl, new THREE.CircleGeometry(.19, 24), toon("#2A1C27"), [x, 0, .005], [0, 0, 0], [1, 1, 1], null);
        }
        add(gl, new THREE.TorusGeometry(.06, .02, 8, 12, Math.PI), m, [0, .03, 0], [0, 0, 0], [1, 1, 1], null); break; }
      case "monocle": add(head, new THREE.TorusGeometry(.21, .03, 10, 32), m, [.27, -.01, 1.03], [0, 0, 0], [1, 1, 1], null); add(head, taperTube([V(.46, -.06, 1.0), V(.62, -.4, .85), V(.7, -.7, .6)], .012, .012, 10, 6), m, [0, 0, 0], [0, 0, 0], [1, 1, 1], null); break;
      case "eyepatch": add(head, new THREE.SphereGeometry(.2, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), m, [-.27, -.02, .98], [Math.PI / 2 - .15, 0, 0], [1, .25, 1.15], "thin"); add(head, new THREE.TorusGeometry(1.03, .025, 6, 48), m, [0, .12, 0], [Math.PI / 2 - .25, 0, .25], [1.06, 1, 1], null); add(head, starShapeGeo(.06), toon("#F4C542"), [-.27, -.02, 1.04], [0, 0, 0], [1, 1, 1], null); break;
      case "goggles": { const gg = new THREE.Group(); gg.position.set(0, .55, .78); gg.rotation.x = -.6; head.add(gg);
        for (const sx of [-1, 1]) { add(gg, new THREE.CylinderGeometry(.18, .18, .12, 20), m, [sx * .24, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1], "thin"); add(gg, new THREE.CylinderGeometry(.14, .14, .02, 20), toon("#8FD8CC"), [sx * .24, 0, .07], [Math.PI / 2, 0, 0], [1, 1, 1], null); }
        add(head, new THREE.TorusGeometry(1.08, .04, 6, 48), toon("#3A2434"), [0, .5, 0], [Math.PI / 2 - .5, 0, 0], [1, 1, 1], null); break; }
      case "headphones": add(head, new THREE.TorusGeometry(1.3, .08, 10, 48, Math.PI), m, [0, .02, -.05], [-.12, 0, 0], [1.04, 1.02, 1], "thin");
        for (const sx of [-1, 1]) { add(head, new THREE.CylinderGeometry(.3, .3, .2, 28), toon(a.c ? lighten(c, .4) : "#F7A055"), [sx * 1.3, .02, -.05], [0, 0, Math.PI / 2], [1, 1, 1], "thin");
          add(head, new THREE.CylinderGeometry(.22, .22, .06, 24), m, [sx * 1.42, .02, -.05], [0, 0, Math.PI / 2], [1, 1, 1], null); } break;
      case "horns": for (const sx of [-1, 1]) add(head, taperTube([V(0, 0, 0), V(sx * .05, .16, 0), V(sx * .14, .27, -.02)], .09, .02, 12, 12), m, sph(Math.PI * .14, sx * .75, 1.1).toArray(), [0, 0, 0], [1, 1, 1], "thin"); break;
      case "antlers": for (const sx of [-1, 1]) { const at = sph(Math.PI * .16, sx * .7, 1.08);
        add(head, taperTube([V(0, 0, 0), V(sx * .08, .25, -.02), V(sx * .22, .5, -.05)], .05, .022, 12, 8), m, at.toArray(), [0, 0, 0], [1, 1, 1], "thin");
        add(head, taperTube([V(sx * .07, .22, -.02), V(sx * .0, .38, 0)], .03, .016, 6, 6), m, at.toArray(), [0, 0, 0], [1, 1, 1], "thin");
        add(head, taperTube([V(sx * .16, .4, -.04), V(sx * .3, .52, -.02)], .025, .014, 6, 6), m, at.toArray(), [0, 0, 0], [1, 1, 1], "thin"); } break;
      case "antennae": for (const sx of [-1, 1]) { const at = sph(Math.PI * .1, sx * .5, 1.1); add(head, taperTube([V(0, 0, 0), V(sx * .1, .3, .05), V(sx * .22, .5, .08)], .025, .018, 10, 6), toon("#3A2434"), at.toArray(), [0, 0, 0], [1, 1, 1], null);
        add(head, new THREE.SphereGeometry(.1, 12, 10), m, at.clone().add(V(sx * .22, .52, .08)).toArray(), [0, 0, 0], [1, 1, 1], "thin"); } break;
      case "scarf": add(body, new THREE.TorusGeometry(.17, .065, 12, 32), m, [0, .09, .01], [Math.PI / 2, 0, 0], [1, .9, 1], "thin"); break;
      case "pendant": add(body, new THREE.TorusGeometry(.1, .008, 6, 32), m, [0, .07, .03], [Math.PI / 2 - .5, 0, 0], [1, 1, 1], null); add(body, starShapeGeo(.025), m, [0, -.005, .19], [0, 0, 0], [1, 1, 1], "thin"); break;
      case "bowtie": for (const sx of [-1, 1]) add(body, new THREE.ConeGeometry(.03, .055, 8), m, [sx * .028, .085, .13], [0, 0, sx * Math.PI / 2], [1, 1, .6], "thin"); add(body, new THREE.SphereGeometry(.014, 8, 6), m, [0, .085, .135], [0, 0, 0], [1, 1, 1], null); break;
      case "bandana": add(body, new THREE.TorusGeometry(.085, .025, 8, 24), m, [0, .1, 0], [Math.PI / 2, 0, 0], [1, .9, 1], null); add(body, new THREE.ConeGeometry(.07, .1, 3), m, [0, .05, .15], [Math.PI, 0, 0], [1, 1, .3], "thin"); break;
      case "backpack": add(body, new THREE.SphereGeometry(.15, 20, 14), m, [0, -.08, -.22], [0, 0, 0], [1.05, 1.15, .6], "mid");
        add(body, new THREE.SphereGeometry(.07, 14, 10), toon(darken(c, .15)), [0, -.14, -.3], [0, 0, 0], [1.2, .8, .5], "thin");
        for (const sx of [-1, 1]) add(body, taperTube([V(sx * .09, .06, -.15), V(sx * .1, .1, 0), V(sx * .1, .02, .16)], .014, .014, 10, 8), toon(darken(c, .2)), [0, 0, 0], [0, 0, 0], [1, 1, 1], null); break;
      case "satchel": add(body, new THREE.BoxGeometry(.16, .12, .06), m, [.2, -.25, .05], [0, .6, 0], [1, 1, 1], "thin"); add(body, new THREE.TorusGeometry(.26, .012, 6, 40), toon(darken(c, .2)), [.02, -.05, 0], [Math.PI / 2 - .2, .6, .7], [1, .8, 1], null); break;
      case "wings": buildWings(ctx, d.style, c); break;
      default: { // things to hold: right hand, then left
        if (held >= 2 || !arms[1]) break;
        const hand = held === 0 ? arms[1].hand : arms[0].hand, sx = held === 0 ? 1 : -1; held++;
        buildHeld(ctx, hand, d.kind, c, sx);
      }
    }
  }
}

function buildWings(ctx, style, c) {
  const { add, toon, lighten, body } = ctx;
  const m = toon(c);
  for (const sx of [-1, 1]) {
    const rot = [0, sx > 0 ? -.5 : Math.PI + .5, 0], at = [sx * .06, .02, -.16];
    const w = new THREE.Shape();
    if (style === "little" || !style) { w.moveTo(0, 0); w.bezierCurveTo(.12, .14, .28, .2, .32, .1); w.bezierCurveTo(.3, .02, .22, -.02, .2, -.04); w.bezierCurveTo(.2, -.12, .1, -.14, 0, -.04);
      add(body, new THREE.ExtrudeGeometry(w, { depth: .02, bevelEnabled: true, bevelSize: .012, bevelThickness: .012, bevelSegments: 2 }), toon("#F3E8FF" === c ? "#F3E8FF" : c), at, rot, [1, 1, 1], "thin"); continue; }
    if (style === "fairy" || style === "butterfly") {
      const up = new THREE.Shape(); up.moveTo(0, 0); up.bezierCurveTo(.06, .3, .34, .38, .36, .2); up.bezierCurveTo(.36, .08, .2, .02, 0, 0);
      const lo = new THREE.Shape(); lo.moveTo(0, 0); lo.bezierCurveTo(.2, -.04, .3, -.2, .2, -.26); lo.bezierCurveTo(.12, -.3, .02, -.14, 0, 0);
      add(body, extrude(up, .012), style === "fairy" ? toon(lighten(c, .3)) : m, at, rot, [1, 1, 1], "thin");
      add(body, extrude(lo, .012), style === "fairy" ? m : toon(lighten(c, .35)), at, rot, [1, 1, 1], "thin");
      continue;
    }
    if (style === "feather") { for (let k = 0; k < 4; k++) add(body, new THREE.SphereGeometry(.12 + k * .02, 12, 8), toon(lighten(c, k * .05)), [at[0] + sx * (.08 + k * .07), at[1] + .08 - k * .03, at[2] - .02 * k], [0, rot[1], sx * (.9 - k * .2)], [1.6, .45, .12], "thin"); continue; }
    // bat and dragon wings: a scalloped membrane on a bone
    w.moveTo(0, 0); w.lineTo(.34, .22); w.quadraticCurveTo(.3, .1, .36, .02); w.quadraticCurveTo(.26, .0, .26, -.08); w.quadraticCurveTo(.16, -.06, .12, -.16); w.quadraticCurveTo(.06, -.06, 0, -.04); w.lineTo(0, 0);
    add(body, extrude(w, .012), m, at, rot, [1, 1, 1], "thin");
    if (style === "dragon") add(body, taperTube([V(0, 0, 0), V(.17, .12, 0), V(.34, .22, 0)], .016, .01, 8, 6), toon(lighten(c, .3)), at, rot, [1, 1, 1], null);
  }
}

/** A prop in the hand's space (the hand's palm faces in; up is +y). */
function buildHeld(ctx, hand, kind, c, sx) {
  const { add, toon, lighten, darken } = ctx;
  const m = toon(c), gold = toon("#F4C542"), wood = toon("#B07A4F");
  const g = new THREE.Group(); g.position.set(0, 0, .03); hand.add(g);
  switch (kind) {
    case "staff": add(g, new THREE.CylinderGeometry(.016, .02, .8, 8), m, [0, .12, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.TorusGeometry(.05, .014, 6, 16), m, [0, .55, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.SphereGeometry(.04, 12, 10), toon("#8FD8CC"), [0, .55, 0], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "wand": add(g, new THREE.CylinderGeometry(.008, .01, .2, 6), toon("#3A2434"), [0, .08, 0], [0, 0, 0], [1, 1, 1], null); { const s = add(g, starShapeGeo(.045), m, [0, .2, 0], [0, 0, 0], [1, 1, 1], "thin"); s.rotation.y = Math.PI / 2 * sx; } break;
    case "woodsword": add(g, new THREE.BoxGeometry(.035, .32, .012), m, [0, .22, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.BoxGeometry(.1, .02, .03), toon(darken(c, .25)), [0, .06, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.CylinderGeometry(.012, .012, .06, 6), toon(darken(c, .35)), [0, .02, 0], [0, 0, 0], [1, 1, 1], null); break;
    case "shield": add(g, new THREE.CylinderGeometry(.13, .13, .025, 24), m, [sx * -.02, .02, .05], [Math.PI / 2, 0, 0], [1, 1, 1.1], "thin"); add(g, new THREE.TorusGeometry(.13, .012, 6, 24), toon("#D9D6E6"), [sx * -.02, .02, .065], [0, 0, 0], [1, 1.1, 1], null); add(g, starShapeGeo(.05), gold, [sx * -.02, .02, .07], [0, 0, 0], [1, 1, 1], null); break;
    case "book": add(g, new THREE.BoxGeometry(.13, .17, .035), m, [0, .05, .03], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.BoxGeometry(.12, .16, .03), toon("#FFF6EE"), [.006, .05, .03], [0, 0, 0], [1, 1, 1], null); break;
    case "lantern": add(g, new THREE.TorusGeometry(.03, .006, 6, 12, Math.PI), toon("#3A2434"), [0, .02, 0], [0, 0, 0], [1, 1, 1], null); add(g, new THREE.CylinderGeometry(.045, .05, .1, 12), toon("#FFE9A8"), [0, -.06, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.ConeGeometry(.06, .04, 12), m, [0, .005, 0], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "umbrella": add(g, new THREE.CylinderGeometry(.008, .008, .5, 6), toon("#3A2434"), [0, .25, 0], [0, 0, 0], [1, 1, 1], null); add(g, new THREE.SphereGeometry(.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m, [0, .45, 0], [0, 0, 0], [1, .5, 1], "mid"); break;
    case "brush": add(g, new THREE.CylinderGeometry(.011, .009, .2, 8), m, [0, .06, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.ConeGeometry(.016, .05, 10), toon("#6C8FE6"), [0, .18, 0], [0, 0, 0], [1, 1, 1], null); break;
    case "teddy": add(g, new THREE.SphereGeometry(.07, 14, 10), m, [0, .0, .05], [0, 0, 0], [1, 1.1, .9], "thin"); add(g, new THREE.SphereGeometry(.055, 14, 10), m, [0, .1, .05], [0, 0, 0], [1, 1, 1], "thin"); for (const ex of [-1, 1]) add(g, new THREE.SphereGeometry(.02, 8, 6), m, [ex * .04, .15, .05], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.SphereGeometry(.02, 8, 6), toon(lighten(c, .4)), [0, .09, .1], [0, 0, 0], [1, 1, 1], null); break;
    case "controller": add(g, new THREE.CapsuleGeometry(.035, .1, 6, 10), m, [sx * -.04, -.0, .06], [0, 0, Math.PI / 2], [1, 1, .55], "thin"); for (const [x, bc] of [[.03, "#E25C6E"], [.05, "#7FD0C9"]]) add(g, new THREE.SphereGeometry(.009, 6, 6), toon(bc), [sx * -.04 + x, .01, .08], [0, 0, 0], [1, 1, 1], null); break;
    case "magnifier": add(g, new THREE.CylinderGeometry(.012, .012, .12, 8), wood, [0, .04, 0], [0, 0, 0], [1, 1, 1], "thin"); add(g, new THREE.TorusGeometry(.055, .012, 8, 20), m, [0, .16, 0], [0, Math.PI / 2, 0], [1, 1, 1], "thin"); break;
    default: break;
  }
  return g;
}

// ── ears ───────────────────────────────────────────────────────────────────────────────────────

/** Animal and fantasy ears from their `draw` parameters (the version 1 ears keep their old shapes). */
export function buildEars(ctx) {
  const { toon, toonV, lighten, darken, R, head, hairHex, skinHex, hairOutline, M, withOutline } = ctx;
  const ears = new THREE.Group(); head.add(ears);
  const e = R.ear; if (!e) return ears;
  const p = part("ear", e.id), d = p?.draw ?? {};
  if (d.place === "none") return ears;
  const base = e.c ?? p.c ?? (d.skin ? skinHex : hairHex);
  const outer = d.skin ? ctx.skinToon(base) : e.c || p.c ? toon(base) : M.hair;
  const olc = d.skin ? darken(skinHex, .55).getStyle() : base === hairHex ? hairOutline : darken(base, .6).getStyle();
  const innerC = e.inner ?? d.inner ?? "#F7C9DD";
  const tipC = e.tip ?? (d.tip === "dark" ? darken(base, .35) : d.tip ?? null);
  const earShape = (w, h, tipX = 0, round = 0) => { const sh = new THREE.Shape(); sh.moveTo(-w, 0);
    sh.bezierCurveTo(-w * 1.05, h * .45, tipX - w * .35 - round, h * .9, tipX - round * .5, h); if (round) sh.quadraticCurveTo(tipX, h + round * .6, tipX + round * .5, h);
    sh.bezierCurveTo(tipX + w * .35 + round, h * .9, w * 1.05, h * .45, w, 0); sh.quadraticCurveTo(0, -w * .25, -w, 0); return sh; };
  const earMesh = (shape, depth, mat, ol = "mid", oc) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: depth * .45, bevelThickness: depth * .45, bevelSegments: 4, curveSegments: 24 }); g.translate(0, 0, -depth / 2); const m = new THREE.Mesh(g, mat); if (ol) withOutline(m, ol, oc); return m; };
  const furInner = toonV(d.furC ?? lighten(hairHex, .55));
  const [w, h, tipX0, round, dep] = [d.w ?? .3, d.h ?? .6, d.tipX ?? 0, d.round ?? 0, d.d ?? .12];
  for (const sx of [-1, 1]) {
    const ear = new THREE.Group(); ears.add(ear); ear.userData.sx = sx; ear.userData.anim = true; ear.userData.floppy = !!d.floppy;
    const tipX = tipX0 * sx;
    if (d.shape === "fin") { // a webbed fin with three spines
      const sh = new THREE.Shape(); sh.moveTo(-w * .4, 0); sh.quadraticCurveTo(-w * .6, h * .6, -w * .2, h); sh.quadraticCurveTo(-w * .05, h * .7, w * .1, h * .85); sh.quadraticCurveTo(w * .2, h * .55, w * .45, h * .6); sh.quadraticCurveTo(w * .4, h * .2, w * .3, 0); sh.lineTo(-w * .4, 0);
      ear.add(earMesh(sh, dep, outer, "mid", olc));
      for (const [x, y] of [[-w * .2, h], [w * .1, h * .85], [w * .45, h * .6]]) { const s = new THREE.Mesh(taperTube([V(0, 0, 0), V(x * .6, y * .6, 0), V(x, y, 0)], .022, .01, 8, 6), toon(innerC)); s.position.z = dep * .55; ear.add(s); }
    } else if (d.shape === "feather") {
      for (const [k, s] of [[0, 1], [1, .8], [2, .6]]) { const m = earMesh(earShape(w * s, h * s, 0, round), dep, k ? toon(lighten(base, k * .1)) : outer, "thin", olc); m.position.set(0, -k * .05, k * .03); m.rotation.z = -k * .3; ear.add(m); }
    } else if (d.shape === "antenna") {
      const metal = toon(base), glow = toon(tipC ?? "#7FD0C9");
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(w * .9, w, dep, 20), metal); cup.rotation.x = Math.PI / 2; withOutline(cup, "thin"); ear.add(cup);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(w * .6, .03, 6, 20), glow); ring.position.z = dep * .55; ear.add(ring);
      const rod = new THREE.Mesh(taperTube([V(0, 0, 0), V(0, h * .7, 0), V(0, h, 0)], .03, .02, 8, 6), metal); withOutline(rod, "thin"); ear.add(rod);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(.07, 12, 10), glow); ball.position.y = h; withOutline(ball, "thin"); ear.add(ball);
    } else { // pointed, round, floppy, leaf and elf ears share the soft anime silhouette
      ear.add(earMesh(earShape(w, h, tipX, round), dep, outer, "mid", olc));
      if (d.shape !== "elf") { const inner = earMesh(earShape(w * .6, h * .72, tipX * .6, round * .6), dep * .35, toon(innerC), null); inner.position.set(0, h * .07, dep * .55); ear.add(inner); }
      if (tipC) { const tip = earMesh(earShape(w * .42, h * .32, 0, 0), dep * 1.05, toon(tipC), null); tip.position.set(0, h * .68, 0); ear.add(tip); }
      if (d.fur) for (const k of (d.tufts ?? 3) > 3 ? [-1.4, -.7, 0, .7, 1.4] : [-1, 0, 1]) { // fluffy inner fur
        const f = new THREE.Mesh(hairLockGeo([V(k * w * .3, .02, dep * .7), V(k * w * .35, h * .2, dep * .8), V(k * w * .2 - k * .02, h * (.36 + .08 * (1 - Math.min(1, Math.abs(k)))), dep * .7)], w * .22, .6, V(0, 0, -1), V(0, 0, 0), false, 16, 8), furInner); withOutline(f, "thin", hairOutline); ear.add(f); }
      if (d.place === "top") for (const k of [-1, 1]) { // tufts where the ear meets the hair
        const f = new THREE.Mesh(hairLockGeo([V(k * w * .6, .05, 0), V(k * w * .95, -.06, .05), V(k * w * 1.15, -.14, .08)], .09, .55, V(0, .5, -1), V(0, 0, 0), false, 12, 8), M.hair); withOutline(f, "thin", hairOutline); ear.add(f); }
    }
    const [th, an] = d.pos ?? [.2, 1.2];
    ear.position.copy(sph(Math.PI * th, sx * an, d.place === "side" ? (d.floppy ? 1.1 : 1.0) : .97));
    const droop = (d.droop ?? 0) + e.droop;
    const tilt = (d.tilt ?? .4) + e.angle + droop * 2.2;
    ear.rotation.set(-.12, sx * (d.place === "side" ? -.15 : -.35), -sx * tilt);
    ear.userData.baseRot = ear.rotation.clone();
    ear.scale.setScalar(e.size);
  }
  return ears;
}

// ── tails ──────────────────────────────────────────────────────────────────────────────────────

/** The spine a tail grows along: back from the root, rising, and curling forward at the end. */
export function tailSpine(len, rise, curl, n = 7) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, back = .58 * len * t, a = curl * Math.PI * 1.2 * t * t;
    pts.push(V(.06 * t * len, rise * len * (t * t * .75 + t * .2) - .03 * Math.sin(Math.PI * t) + Math.sin(a) * .12 * len * t, -back * Math.cos(a * .6) - .02));
  }
  return pts;
}

/**
 * Any tail from its `draw` parameters: fur bundles (fluffier with `fluff`: more locks, card tufts
 * and a jagged silhouette, lighter at the tip), thin tails with a tuft or a star, poms and stubs,
 * horse strands, scaled tails with a spade, fin or fluke, feather plumes, frills, ribbons, clouds.
 * Kitsune tails fan out (one to nine). Every part goes in `group`; each tail's parts carry its
 * phase, so engine.js merges them into one mesh that wags in the shader (mergeWag).
 */
export function buildTail(ctx, group) {
  const { toonV, lighten, darken, R, hairHex, withOutline, hairOutline } = ctx;
  const t = R.tail; if (!t) return 1;
  const p = part("tail", t.id), d = p?.draw ?? {};
  const earBase = R.ear ? (R.ear.c ?? part("ear", R.ear.id)?.c ?? null) : null;
  const base = t.c ?? p.c ?? earBase ?? hairHex;
  const tipC = t.tip ?? (p.tip === "dark" ? darken(base, .3) : p.tip ?? null);
  const fluff = t.fluff ?? d.fluff ?? .5, len = (d.len ?? 1) * t.len, thick = (d.thick ?? .1) * t.thick, curl = t.curl >= 0 ? t.curl : (d.curl ?? .3), rise = d.rise ?? .4;
  const olc = base === hairHex ? hairOutline : darken(base, .6).getStyle();
  const mat = toonV(base), tipMat = tipC ? toonV(tipC) : null, ringMat = d.ringC ? toonV(d.ringC) : null, stripeMat = d.stripeC ? toonV(d.stripeC) : null;
  const n = Math.max(1, Math.min(9, t.n || 1)), spread = Math.min(2.2, .32 * (n - 1));
  let rnd = 7; const R01 = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  const lock = (tail, pts, r, m, flat = .75, phase = 0, ol = "thin") => { const mesh = new THREE.Mesh(hairLockGeo(pts, r, flat, V(0, .1, .1), V(0, 0, 0), false, 22, 10), m); withOutline(mesh, ol, olc); mesh.userData.phase = phase; tail.add(mesh); return mesh; };
  const tube = (tail, pts, r0, r1, m, phase) => { const mesh = new THREE.Mesh(taperTube(pts, r0, r1, 18, 12), m); withOutline(mesh, "thin", olc); mesh.userData.phase = phase; tail.add(mesh); return mesh; };
  for (let i = 0; i < n; i++) {
    const tail = new THREE.Group(); group.add(tail);
    const fan = n > 1 ? -spread / 2 + spread * i / (n - 1) : 0, phase = i * .9;
    tail.rotation.set(n > 1 ? -Math.abs(fan) * .15 : 0, (t.angle ?? 0) + fan * .35, fan);
    const spine = tailSpine(len, rise, curl);
    const along = (k) => spine[Math.min(spine.length - 1, Math.round(k * (spine.length - 1)))];
    const kind = d.kind ?? "fur";
    if (kind === "fur" || kind === "strands" || kind === "plume") {
      const locks = (d.locks ?? 3) + Math.round(fluff * 2), r = thick * (1 + fluff * .4) * (n > 1 ? .72 : 1);
      for (let k = 0; k < locks; k++) {
        const a = k / locks * Math.PI * 2, off = kind === "strands" ? .02 : r * .35 * (.5 + R01() * .5);
        const pts = spine.map((q, j) => { const tt = j / (spine.length - 1), w = Math.sin(Math.PI * Math.min(1, tt * 1.2)) * off; return q.clone().add(V(Math.cos(a) * w, Math.sin(a) * w + (kind === "strands" ? -tt * tt * .25 * len : 0), 0)); });
        lock(tail, pts, kind === "strands" ? r * .5 : kind === "plume" ? r * .9 : r * (.75 + R01() * .3), d.rainbow ? toonV(["#F2A2C4", "#F7A055", "#F4C542", "#8FD8CC", "#6C8FE6", "#B6A2F0"][k % 6]) : mat, kind === "plume" ? .25 : .75, phase);
      }
      // card tufts: little locks peeling off the sides, for a jagged, fluffy silhouette
      const tufts = Math.round(fluff * (n > 1 ? 3 : 5));
      for (let k = 0; k < tufts; k++) { const tt = .25 + .6 * k / Math.max(1, tufts), q = along(tt), q2 = along(Math.min(1, tt + .12)), a = R01() * Math.PI * 2;
        lock(tail, [q, q.clone().lerp(q2, .5).add(V(Math.cos(a) * r * .9, Math.sin(a) * r * .9, 0)), q2.clone().add(V(Math.cos(a) * r * 1.3, Math.sin(a) * r * 1.3, 0))], r * .35, mat, .7, phase); }
      if (ringMat) for (let k = 1; k <= (d.rings ?? 3); k++) { const tt = k / ((d.rings ?? 3) + 1), q = along(tt), q2 = along(Math.min(1, tt + .07)); lock(tail, [q, q.clone().lerp(q2, .5), q2], r * 1.12 * Math.sin(Math.PI * Math.min(1, tt * 1.2) * .9 + .3), ringMat, .9, phase); }
      if (stripeMat) lock(tail, spine.map((q) => q.clone().add(V(0, r * .2, -r * .3))), r * .45, stripeMat, .3, phase);
      if (tipMat) { const s = spine.slice(-3); lock(tail, [s[0].clone().lerp(s[1], .4), s[1], s[2].clone().add(s[2].clone().sub(s[1]).multiplyScalar(.25))], r * (kind === "plume" ? .8 : .95), tipMat, .8, phase); }
    } else if (kind === "thin" || kind === "scaled" || kind === "frill" || kind === "ribbon") {
      const r0 = kind === "scaled" ? thick * 1.4 : thick, r1 = kind === "scaled" ? thick * .3 : thick * .55;
      if (kind === "ribbon") lock(tail, spine.map((q, j) => q.clone().add(V(Math.sin(j * 1.3) * .03, 0, 0))), thick * 1.5, mat, .12, phase);
      else tube(tail, spine, r0, r1, mat, phase);
      if (ringMat) for (let k = 1; k <= (d.rings ?? 4); k++) { const tt = k / ((d.rings ?? 4) + 1), q = along(tt); const ring = new THREE.Mesh(new THREE.TorusGeometry(r0 + (r1 - r0) * tt + .004, .012, 6, 14), ringMat); ring.position.copy(q); const nx = along(Math.min(1, tt + .1)).clone().sub(q).normalize(); ring.quaternion.setFromUnitVectors(V(0, 0, 1), nx); ring.userData.phase = phase; tail.add(ring); }
      if (d.spines) for (let k = 1; k < 6; k++) { const q = along(k / 7); const c = new THREE.Mesh(new THREE.ConeGeometry(.025, .06, 6), toonV(lighten(base, .3))); c.position.copy(q).add(V(0, r0 * (1 - k / 7) + .02, 0)); c.userData.phase = phase; withOutline(c, "thin", olc); tail.add(c); }
      if (kind === "frill") lock(tail, spine.slice(1).map((q) => q.clone().add(V(0, thick * 1.2, 0))), thick * 1.3, toonV(lighten(base, .3)), .15, phase);
      const end = spine[spine.length - 1], dir = end.clone().sub(spine[spine.length - 2]).normalize();
      const endPiece = (geo, m, scale = 1) => { const e = new THREE.Mesh(geo, m); e.position.copy(end); e.quaternion.setFromUnitVectors(V(0, 1, 0), dir); e.scale.setScalar(scale); withOutline(e, "thin", olc); e.userData.phase = phase; tail.add(e); return e; };
      const shp = (fn) => { const s = new THREE.Shape(); fn(s); return extrude(s, .03); };
      if (d.end === "tuft") for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; lock(tail, [end, end.clone().add(dir.clone().multiplyScalar(.05)).add(V(Math.cos(a) * .03, Math.sin(a) * .03, 0)), end.clone().add(dir.clone().multiplyScalar(.12)).add(V(Math.cos(a) * .05, Math.sin(a) * .05, 0))], .04 + fluff * .02, tipMat ?? mat, .8, phase); }
      if (d.end === "star") endPiece(starShapeGeo(.08), tipMat ?? toonV("#FFE27A"));
      if (d.end === "spade") endPiece(shp((s) => { s.moveTo(0, 0); s.quadraticCurveTo(-.1, .02, -.08, .08); s.quadraticCurveTo(-.04, .14, 0, .2); s.quadraticCurveTo(.04, .14, .08, .08); s.quadraticCurveTo(.1, .02, 0, 0); }), tipMat ?? mat);
      if (d.end === "fin") endPiece(shp((s) => { s.moveTo(0, 0); s.lineTo(-.04, .18); s.quadraticCurveTo(.02, .1, .1, .12); s.lineTo(0, 0); }), tipMat ?? toonV(lighten(base, .3)));
      if (d.end === "fluke" || d.end === "shark") { const e = endPiece(shp((s) => { s.moveTo(0, 0); s.quadraticCurveTo(-.08, .08, -.16, .14); s.quadraticCurveTo(-.06, .12, 0, .05); s.quadraticCurveTo(.06, .12, .16, d.end === "shark" ? .2 : .14); s.quadraticCurveTo(.08, .08, 0, 0); }), tipMat ?? toonV(lighten(base, .25))); e.rotateY(Math.PI / 2); }
    } else if (kind === "pom") {
      const locks = 4 + Math.round(fluff * 6), r = thick * (1 + fluff * .5);
      for (let k = 0; k < locks; k++) { const a = k / locks * Math.PI * 2; lock(tail, [V(0, 0, 0), V(Math.cos(a) * r, Math.sin(a) * r, -r * .9), V(Math.cos(a + .6) * r * .5, Math.sin(a + .6) * r * .5, -r * 1.7)], r * .9, tipMat ?? mat, .9, phase); }
    } else if (kind === "stub") {
      const m = new THREE.Mesh(new THREE.SphereGeometry(thick * (1 + fluff * .4), 14, 10), mat); m.position.z = -.04; withOutline(m, "thin", olc); m.userData.phase = phase; tail.add(m);
      if (tipMat) { const tp = new THREE.Mesh(new THREE.SphereGeometry(thick * .6, 12, 8), tipMat); tp.position.set(0, .02, -.08); tp.userData.phase = phase; tail.add(tp); }
    } else if (kind === "cloud") {
      for (let k = 0; k < 6; k++) { const q = along(k / 5), r = thick * (1.3 - k * .13) * (1 + fluff * .3); const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat); m.position.copy(q); withOutline(m, "thin", olc); m.userData.phase = phase; tail.add(m); }
    }
  }
  return len;
}
