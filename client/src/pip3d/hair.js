// The chibi's hair, from catalogue.json's hair styles. The eight version 1 styles (short, long,
// twin, bob, ponytail, buns, curly, braids) keep their exact old shapes (`draw.legacy`); every other
// style is put together from parts named in its `draw`: a crown, a fringe, side locks, the back, tails
// (ponytails, twin tails, buns, braids, puffs, drills), wraps (crown and halo braids) and tips (flame,
// stars, crystals, feathers, flowers). Locks sway in a few groups (front, back, each tail), so each
// group merges into one mesh; stiff hair (spikes, buns, coils) merges with the head. Options per look
// (hairOpts): fringe on or off, the parting side, and a second colour as a streak, tips or ombre.
// docs/pip-builder.md describes every parameter for the desktop app.

import * as THREE from "three";
import { hairLockGeo, shapeHead, shapePoint, sph } from "./geo";

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * Builds the hair on `head`. ctx: { head, style (catalogue part), opts (resolved hairOpts), hairHex,
 * toon, toonMat, toonRamp, darken, lighten, withOutline, hairOutline, ahoge }. Returns { hair, locks }.
 */
export function buildHair(ctx) {
  const { head, style: S, opts, hairHex, toon, toonMat, toonRamp, darken, lighten, withOutline, hairOutline } = ctx;
  const d = S?.draw ?? { legacy: "short" };
  const id = d.legacy ?? S.id;
  const hair = new THREE.Group(); head.add(hair);
  const hsph = (theta, a, r = 1) => shapePoint(sph(theta, a, 1)).multiplyScalar(1 + (r - 1) * .5);
  const O = V(0, .05, 0);
  let hs = 11 + id.length; const rnd = () => (hs = (hs * 16807) % 2147483647) / 2147483647; const jit = (k) => (rnd() - .5) * k;
  // A second colour (streak, tips or ombre) or a fantasy gradient rides in the vertex colours, over white.
  const hl = opts.hl ? new THREE.Color(opts.hl) : d.gradient ? new THREE.Color(d.gradient[1]) : null;
  const base = new THREE.Color(d.gradient ? d.gradient[0] : hairHex);
  const mode = opts.hl ? opts.hlMode : d.gradient ? "ombre" : null;
  const colourFn = hl ? (streak) => (t) => { const f = mode === "ombre" ? Math.min(1, t * 1.15) : mode === "tips" ? Math.max(0, Math.min(1, (t - .6) / .3)) : streak ? 1 : 0; const c = base.clone().lerp(hl, f); return [c.r, c.g, c.b]; } : null;
  const hairToon = toonMat({ color: hl ? "#ffffff" : hairHex, gradientMap: toonRamp, vertexColors: true });
  const innerToon = toonMat({ color: darken(hairHex, .3), gradientMap: toonRamp, vertexColors: true });
  const locks = [], groups = {};
  const stiffAll = !!d.stiff;
  const lockGroup = (name, at, amp) => { if (groups[name]) return groups[name].pivot;
    const pivot = new THREE.Group(); pivot.position.copy(at); hair.add(pivot);
    const g = { pivot, amp, phase: rnd() * 6.28, side: Math.sign(at.x) || 1, name };
    if (name !== "still") { pivot.userData.anim = true; locks.push(g); }
    groups[name] = g; return pivot; };
  const GROUP_AT = { still: [V(0, 0, 0), 0], front: [V(0, .85, .2), .55], back: [V(0, .6, -.35), 1], float: [V(0, .6, -.35), 1] };
  let nLock = 0;
  const H = (pts, r, flat = .5, o = {}) => {
    const P = pts.map((p) => p.isVector3 ? p.clone() : V(...p));
    const rootP = P[0].clone();
    const streak = !!colourFn && mode === "streak" && (nLock++ % 4 === 1);
    const geo = hairLockGeo(P.map((p) => p.clone().sub(rootP)), r, flat, O.clone().sub(rootP), rootP, o.ring ?? true, 30, 10, colourFn ? colourFn(streak) : null);
    const gname = stiffAll && !o.group ? "still" : o.group ?? (o.stiff ? "still" : rootP.z < -.2 ? (d.float ? "float" : "back") : "front");
    const [gat, gamp] = o.at ? [o.at, 1] : GROUP_AT[gname] ?? GROUP_AT.back;
    const gp = lockGroup(gname, gat, gamp);
    const pivot = new THREE.Group(); pivot.position.copy(rootP).sub(gp.position); gp.add(pivot);
    const m = new THREE.Mesh(geo, o.inner ? innerToon : hairToon); withOutline(m, o.thin ? "thin" : "mid", hairOutline); pivot.add(m);
    const len = P[0].distanceTo(P[P.length - 1]);
    if (o.split && len > .7) for (const s of [-1, 1]) { // split tips peeling off near the end of longer locks
      const n = P.length, a = P[n - 2], b = P[n - 1], dir = b.clone().sub(a);
      const side = new THREE.Vector3().crossVectors(dir, b.clone().sub(O)).normalize().multiplyScalar(s * r * .7);
      const tip = [a.clone().lerp(b, .35).add(side.clone().multiplyScalar(.3)), b.clone().add(side).add(dir.clone().multiplyScalar(-.05 + rnd() * .2))];
      const g2 = hairLockGeo([tip[0].clone().sub(rootP), a.clone().lerp(b, .7).add(side.clone().multiplyScalar(.8)).sub(rootP), tip[1].clone().sub(rootP)], r * .42, flat, O.clone().sub(rootP), rootP, false, 30, 10, colourFn ? colourFn(streak) : null);
      const m2 = new THREE.Mesh(g2, hairToon); withOutline(m2, "thin", hairOutline); pivot.add(m2);
    }
    return m;
  };
  const tie = (pos, c = "#F2A2C4", r = .11) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, .045, 10, 20), toon(c)); m.position.copy(pos); withOutline(m, "thin"); hair.add(m); return m; };
  const deco = (geo, c, pos, ol = "thin") => { const m = new THREE.Mesh(geo, toon(c)); m.position.copy(pos); if (ol) withOutline(m, ol); hair.add(m); return m; };
  const coil = (c, r, turns = 2.2, len = .25, group, thick = .11) => { const pts = []; for (let k = 0; k <= 10; k++) { const a = k / 10 * turns * Math.PI * 2; pts.push(c.clone().add(V(Math.cos(a) * r, -k * len / 10, Math.sin(a) * r))); } H(pts, thick, .8, { thin: true, stiff: !group, group, ring: false }); };
  // scalp shell under everything, so no skin shows between locks (shorter for buzz cuts and undercuts)
  const scalpTh = d.crown === "buzz" || d.crown === "undercut" ? .4 : .36;
  const scalp = new THREE.Mesh(shapeHead(new THREE.SphereGeometry(1.03, 48, 24, 0, Math.PI * 2, 0, Math.PI * scalpTh)), toon(darken(hairHex, .12))); scalp.position.y = .015; hair.add(scalp);
  const back = new THREE.Mesh(shapeHead(new THREE.SphereGeometry(1.035, 48, 24, Math.PI / 2 + .8, Math.PI * 2 - 1.6, 0, Math.PI * (d.crown === "buzz" ? .55 : .64))), toon(darken(hairHex, .2))); back.position.y = .005; withOutline(back, "mid", hairOutline); hair.add(back);
  const crownLocks = (lift = 1.16, n = 12, skipFront = .55, rad = .28) => { for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + .2; if (Math.cos(a) > skipFront) continue;
    H([hsph(.05, a, 1.0), hsph(Math.PI * .2, a + .1, lift + jit(.04)), hsph(Math.PI * .36, a + .18, lift - .04), hsph(Math.PI * .44, a + .22, 1.04)], rad + jit(.04), .3, { stiff: true }); } };
  const fringeOn = opts.fringe ?? d.fringe !== "none";
  const partDir = opts.part === "left" ? -1 : opts.part === "right" ? 1 : (d.part ?? 1);

  if (d.legacy) {
    // ── the version 1 styles, exactly as they were ──
    const style = d.legacy;
    crownLocks();
    if (style !== "curly" && fringeOn) {
      for (let i = -3; i <= 3; i++) { const a = i * .26 + jit(.04), tip = .42 + (i % 2 ? -.03 : .02) + jit(.025) - Math.abs(i) * .01;
        const curl = i === 0 ? 0 : -Math.sign(i) * .08;
        H([hsph(Math.PI * .08, a * .5, 1.0), hsph(Math.PI * .24, a * .95, 1.15), hsph(Math.PI * (tip - .07), a * 1.08 + curl * .5, 1.12), hsph(Math.PI * tip, a * 1.12 + curl, 1.06)], .25 - Math.abs(i) * .012 + jit(.02), .38); }
      for (let i = -2; i <= 2; i++) { if (!i) continue; const a = i * .26 + .13 * Math.sign(i);
        H([hsph(Math.PI * .15, a * .6, 1.05), hsph(Math.PI * .3, a, 1.14), hsph(Math.PI * (.45 + jit(.03)), a * 1.05, 1.07)], .1, .45, { thin: true, ring: false }); }
    } else if (style !== "curly") { for (let i = -3; i <= 3; i++) jit(.04), jit(.025), jit(.02); for (let i = -2; i <= 2; i++) if (i) jit(.03); }
    const sideLen = { short: .55, bob: .72, long: .8, twin: .62, ponytail: .64, buns: .6, curly: 0, braids: .6 }[style];
    if (sideLen) sides(sideLen);
    const backLock = (a, end, r, out = .95, extra = 0) => { const wob = jit(.12);
      H([hsph(Math.PI * .28, a, 1.05), hsph(Math.PI * .5, a + wob * .3, 1.17), V(Math.sin(a + wob) * out * .9, -.55 - extra * .3, Math.cos(a + wob) * out * .9 - .12),
         V(Math.sin(a + wob * 1.5) * out * .78, -end * .72, Math.cos(a + wob) * out * .78 - .22), V(Math.sin(a - wob) * out * .66, -end, Math.cos(a) * out * .66 - .28)], r, .42, { split: true }); };
    if (style === "long") { for (let k = -5; k <= 5; k++) backLock(Math.PI + k * .3, 1.75 + jit(.3) - Math.abs(k) * .04, .3 + jit(.05));
      for (let k = -4; k <= 4; k++) H([hsph(Math.PI * .4, Math.PI + k * .34, 1.0), V(Math.sin(Math.PI + k * .34) * .9, -.6, Math.cos(Math.PI + k * .34) * .9 - .05), V(Math.sin(Math.PI + k * .34) * .75, -1.5, Math.cos(Math.PI + k * .34) * .75 - .15)], .3, .45, { inner: true, ring: false }); }
    if (["short", "buns", "ponytail", "twin", "braids"].includes(style)) shortBack();
    if (style === "bob") bobBack(.73);
    if (style === "twin") twinTails(.45, "normal");
    if (style === "ponytail") ponytail(V(0, .58, -1.04), .9, "normal");
    if (style === "buns") for (const sx of [-1, 1]) bun(V(sx * .62, .9, -.12));
    if (style === "braids") for (const sx of [-1, 1]) braid(sx, 7, .42);
    if (style === "curly") { for (let k = 0; k < 64; k++) { const th = Math.acos(1 - rnd() * 1.6), a = rnd() * Math.PI * 2; if (Math.cos(a) > .5 && th > Math.PI * .28) continue; coil(hsph(th, a, 1.16 + rnd() * .2), .1 + rnd() * .05); }
      for (let i = -3; i <= 3; i++) coil(hsph(Math.PI * .28, i * .24, 1.12), .08); }
  } else {
    // ── the builder's styles, from parts ──
    crown(d.crown ?? "locks");
    if (fringeOn) fringe(d.fringe ?? "full");
    if (d.sides) sides(d.sides);
    if (d.back) backPart(d.back, d.backLen ?? 1);
    for (const t of d.tails ?? []) tailPart(t);
    for (const w of d.wraps ?? []) wrapPart(w);
    if (d.tips) tipsPart(d.tips);
  }
  if (ctx.ahoge || d.ahoge) H([V(0, 1.0, 0), V(.02, 1.35, .05), V(.16, 1.5, .3), V(.1, 1.36, .44)], .07, .5, { thin: true, ring: false });
  return { hair, locks };

  // ── parts ──
  function sides(len) { for (const sx of [-1, 1]) for (const [da, dl, r] of [[0, 0, .15], [.24, -.06, .13], [-.16, -.1, .11]])
    H([hsph(Math.PI * .2, sx * (1.0 + da), 1.05), hsph(Math.PI * .42, sx * (1.14 + da), 1.1), hsph(Math.PI * (len + dl), sx * (1.2 + da * .8), 1.07), hsph(Math.PI * (len + dl + .06), sx * (1.12 + da * .6), 1.0)], r, .62); }
  function shortBack(end = .68, n = 4, spread = .36) { for (let k = -n; k <= n; k++) { const a = Math.PI + k * spread + jit(.06);
    H([hsph(Math.PI * .3, a, 1.05), hsph(Math.PI * .55, a, 1.14), hsph(Math.PI * (end + jit(.04)), a + jit(.1), 1.0)], .27 + jit(.04), .45); } }
  function bobBack(end) { for (let k = -6; k <= 6; k++) { const a = Math.PI + k * .38 + jit(.05); if (Math.cos(a) > .3) continue;
    H([hsph(Math.PI * .3, a, 1.05), hsph(Math.PI * .56, a, 1.16), hsph(Math.PI * end, a + jit(.08), 1.07), hsph(Math.PI * (end + .03), a + jit(.1), .93)], .3, .42); } }
  /** Long hair down the back: `end` how far down, `wave` how wavy, `layer` a shorter layer on top. */
  function longBack(end, { wave = 0, n = 5, r = .3, straight = false, curls = 0 } = {}) {
    for (let k = -n; k <= n; k++) { const a = Math.PI + k * (1.5 / n) * 1.0, wob = straight ? 0 : jit(.12), out = .95;
      const pts = [hsph(Math.PI * .28, a, 1.05), hsph(Math.PI * .5, a + wob * .3, 1.17)];
      for (const [f, y] of [[.9, -.55], [.78, -end * .72], [.66, -end]]) pts.push(V(Math.sin(a + wob) * out * f + (wave ? Math.sin(y * 6 + k) * wave : 0), y, Math.cos(a + wob) * out * f - .12 - (1 - f) * .6));
      if (curls) { const e = pts[pts.length - 1]; pts.pop(); coil(e.clone().add(V(0, .25, 0)), .07, 1.6, .35, "back", .12); }
      H(pts, r + jit(.05), .42, { split: !straight });
    }
    for (let k = -4; k <= 4; k++) H([hsph(Math.PI * .4, Math.PI + k * .34, 1.0), V(Math.sin(Math.PI + k * .34) * .9, -.6, Math.cos(Math.PI + k * .34) * .9 - .05), V(Math.sin(Math.PI + k * .34) * .75, -Math.min(1.5, end * .85), Math.cos(Math.PI + k * .34) * .75 - .15)], .3, .45, { inner: true, ring: false });
  }
  function crown(kind) {
    if (kind === "locks") crownLocks();
    if (kind === "fluffy") crownLocks(1.24, 16, .6, .3);
    if (kind === "slick") crownLocks(1.08, 12, .9, .26);
    if (kind === "undercut") crownLocks(1.18, 8, .7, .26);
    if (kind === "spiky") { crownLocks(1.1, 10); for (let k = 0; k < 9; k++) { const a = k / 9 * Math.PI * 2 + .3, th = Math.PI * (.12 + (k % 3) * .05);
      H([hsph(th, a, 1.02), hsph(th + .12, a + .05, 1.5), hsph(th + .3, a + .1, 2.1 + jit(.2))], .22, .45, { stiff: true }); } }
    if (kind === "quiff") { crownLocks(1.12); for (let i = -2; i <= 2; i++) H([hsph(Math.PI * .22, i * .2, 1.02), hsph(Math.PI * .12, i * .22, 1.7), hsph(Math.PI * .06, i * .2 + .05, 1.85), hsph(Math.PI * .12, i * .18, 1.55)], .22, .4, { stiff: true }); }
    if (kind === "afro" || kind === "twistout") { const R = kind === "afro" ? 1.5 : 1.35; for (let k = 0; k < 90; k++) { const th = Math.acos(1 - rnd() * 1.7), a = rnd() * Math.PI * 2; if (Math.cos(a) > .55 && th > Math.PI * .3) continue; coil(hsph(th, a, R + rnd() * .2), .1 + rnd() * .05, 2, .22, null, .13); } }
    if (kind === "coils" || kind === "twists") for (let k = 0; k < 40; k++) { const th = Math.acos(1 - rnd() * 1.5), a = rnd() * Math.PI * 2; if (Math.cos(a) > .5 && th > Math.PI * .3) continue;
      const p0 = hsph(th, a, 1.02), out = p0.clone().sub(O).normalize(); H([p0, p0.clone().add(out.clone().multiplyScalar(.14)), p0.clone().add(out.clone().multiplyScalar(.26)).add(V(jit(.05), .04, jit(.05)))], .07, .9, { thin: true, stiff: true, ring: false }); }
    if (kind === "cornrows") for (let i = -3; i <= 3; i++) { const a = i * .3; H([hsph(Math.PI * .26, a, 1.04), hsph(Math.PI * .1, a * .6, 1.05), hsph(Math.PI * .3, Math.PI - a * .7, 1.05), hsph(Math.PI * .55, Math.PI - a * .8, 1.04)], .09, .5, { thin: true, stiff: true, ring: false }); }
    if (kind === "buzz") { /* the scalp shell is the haircut */ }
  }
  function fringe(kind) {
    const pd = partDir;
    if (kind === "full" || kind === "short" || kind === "blunt") { const len = kind === "short" ? .34 : kind === "blunt" ? .44 : .42;
      for (let i = -3; i <= 3; i++) { const a = i * .26 + jit(.04), tip = len + (kind === "blunt" ? 0 : (i % 2 ? -.03 : .02) + jit(.025) - Math.abs(i) * .01), curl = kind === "blunt" ? 0 : i === 0 ? 0 : -Math.sign(i) * .08;
        H([hsph(Math.PI * .08, a * .5, 1.0), hsph(Math.PI * .24, a * .95, 1.15), hsph(Math.PI * (tip - .07), a * 1.08 + curl * .5, 1.12), hsph(Math.PI * tip, a * 1.12 + curl, 1.06)], .25 - Math.abs(i) * .012, .38); } }
    if (kind === "side" || kind === "emo") { for (let i = -3; i <= 3; i++) { const a = i * .24, tip = (kind === "emo" ? .4 : .36) + (i * pd > 0 ? .06 : 0);
      H([hsph(Math.PI * .06, -pd * .5 + a * .3, 1.0), hsph(Math.PI * .2, a * .6 + pd * .15, 1.16), hsph(Math.PI * (tip - .08), a * .9 + pd * .35, 1.13), hsph(Math.PI * tip, a + pd * (kind === "emo" ? .55 : .45), 1.06)], .26, .38); } }
    if (kind === "curtain") for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const a = s * (.12 + i * .22);
      H([hsph(Math.PI * .08, s * .05, 1.0), hsph(Math.PI * .22, a * .8, 1.16), hsph(Math.PI * .36, a + s * .25, 1.12), hsph(Math.PI * (.44 + i * .03), a + s * .45, 1.05)], .24, .38); }
    if (kind === "spiky") for (let i = -3; i <= 3; i++) { const a = i * .27;
      H([hsph(Math.PI * .1, a * .5, 1.0), hsph(Math.PI * .26, a, 1.25), hsph(Math.PI * (.42 + jit(.04)), a * 1.15 + jit(.15), 1.3)], .27, .32, { stiff: d.stiff }); }
    if (kind === "curly") for (let i = -3; i <= 3; i++) coil(hsph(Math.PI * .28, i * .24, 1.12), .08);
  }
  function backPart(kind, L) {
    if (kind === "short") shortBack();
    if (kind === "nape") shortBack(.62, 3, .4);
    if (kind === "bob") bobBack(.73);
    if (kind === "lob") bobBack(.8 * L);
    if (kind === "shoulder") longBack(.95 * L, { n: 4 });
    if (kind === "long") longBack(1.75 * L);
    if (kind === "verylong") longBack(2.4 * L, { n: 6 });
    if (kind === "straight") longBack(2.1 * L, { straight: true, n: 6 });
    if (kind === "waves") longBack(1.8 * L, { wave: .08 });
    if (kind === "mediumwaves") longBack(1.1 * L, { wave: .07, n: 4 });
    if (kind === "layers") { longBack(1.7 * L); shortBack(.75, 4, .34); }
    if (kind === "curls") longBack(1.4 * L, { curls: 1, n: 4 });
    if (kind === "ringlets") longBack(1.5 * L, { curls: 1, n: 5, r: .2 });
    if (kind === "wolf") { shortBack(.7, 5, .3); for (let k = -3; k <= 3; k++) { const a = Math.PI + k * .4; H([hsph(Math.PI * .5, a, 1.1), hsph(Math.PI * .72, a, 1.1), hsph(Math.PI * .84, a + jit(.3), 1.25)], .2, .4); } }
    if (kind === "wolflong") { longBack(1.3 * L, { n: 4 }); shortBack(.72, 5, .3); }
    if (kind === "mullet") { shortBack(.64, 4, .36); for (let k = -2; k <= 2; k++) { const a = Math.PI + k * .3; H([hsph(Math.PI * .5, a, 1.08), V(Math.sin(a) * .85, -.5, Math.cos(a) * .85 - .1), V(Math.sin(a) * .75, -.85, Math.cos(a) * .7 - .2)], .2, .45); } }
    if (kind === "shag") { shortBack(.7, 5, .3); for (let k = -4; k <= 4; k++) { const a = Math.PI + k * .3 + jit(.1); H([hsph(Math.PI * .45, a, 1.12), hsph(Math.PI * (.75 + jit(.05)), a + jit(.2), 1.15)], .22, .4); } }
    if (kind === "locs" || kind === "boxbraids") { const n = kind === "locs" ? 16 : 20, end = (kind === "locs" ? 1.3 : 1.6) * L;
      for (let k = 0; k < n; k++) { const a = Math.PI + (k / (n - 1) - .5) * 3.6, out = .98;
        const pts = [hsph(Math.PI * .3, a, 1.05), V(Math.sin(a) * out, -.3, Math.cos(a) * out - .05), V(Math.sin(a) * out * .85, -end, Math.cos(a) * out * .8 - .2)];
        H(pts, kind === "locs" ? .09 : .07, .95, { thin: true, ring: false, split: false });
        if (d.beads && k % 2 === 0) deco(new THREE.SphereGeometry(.07, 10, 8), ["#F4C542", "#E25C6E", "#8FD8CC", "#FFF6EE"][k % 4], pts[2], "thin"); } }
    if (kind === "hime") { longBack(1.9 * L, { straight: true, n: 6 }); for (const sx of [-1, 1]) H([hsph(Math.PI * .25, sx * 1.1, 1.05), hsph(Math.PI * .5, sx * 1.2, 1.12), hsph(Math.PI * .62, sx * 1.22, 1.12)], .22, .55); }
  }
  /** Ponytails, twin tails, buns, braids, puffs: `t` = { kind, at, style, n }. */
  function tailPart(t) {
    const at = t.at ?? "high";
    if (t.kind === "pony") { const pos = at === "low" ? V(0, -.1, -1.05) : at === "side" ? V(partDir * .85, .2, -.55) : at === "top" ? V(0, 1.0, -.6) : V(0, .58, -1.04);
      ponytail(pos, at === "low" ? .2 : .9, t.style ?? "normal", at === "side"); }
    if (t.kind === "twin") twinTails(at === "low" ? -.25 : at === "top" ? .8 : .45, t.style ?? "normal");
    if (t.kind === "bun") { const ps = at === "space" ? [V(-.62, .9, -.12), V(.62, .9, -.12)] : at === "low" ? [V(0, -.05, -1.0)] : at === "top" ? [V(0, 1.15, -.35)] : [V(0, .75, -.85)];
      for (const p of ps) bun(p, t.style === "messy" ? 1.15 : t.style === "small" ? .7 : 1, t.style === "messy"); }
    if (t.kind === "bantu") for (const [th, a] of [[.12, 0], [.3, .9], [.3, -.9], [.35, 2.3], [.35, -2.3], [.2, Math.PI]]) bun(hsph(Math.PI * th, a, 1.25), .5);
    if (t.kind === "puffs") for (const sx of [-1, 1]) { const c = V(sx * .85, .85, -.2); for (let k = 0; k < 24; k++) { const th = Math.acos(1 - rnd() * 2), a = rnd() * Math.PI * 2; coil(c.clone().add(V(Math.sin(th) * Math.sin(a) * .32, Math.cos(th) * .32, Math.sin(th) * Math.cos(a) * .32)), .06, 2, .14, null, .1); } tie(c.clone().add(V(-sx * .25, -.15, 0)), "#F4C542", .1); }
    if (t.kind === "braid") { if (at === "twin") for (const sx of [-1, 1]) braid(sx, t.n ?? 7, .42, t.style); else if (at === "side") braid(partDir, t.n ?? 8, .42, t.style); else backBraid(t.n ?? 9, t.style); }
    if (t.kind === "dutch") for (const sx of [-1, 1]) { for (let k = 0; k < 6; k++) { const th = Math.PI * (.12 + k * .08); H([hsph(th, sx * .45, 1.08), hsph(th + .1, sx * .55, 1.12), hsph(th + .2, sx * .5, 1.08)], .12, .7, { thin: true, stiff: true, ring: false }); } braid(sx, 5, .1, t.style, V(sx * .75, -.3, -.6)); }
    if (t.kind === "halfup") { ponytail(V(0, .7, -.98), .7, "small"); }
  }
  function ponytail(base, tilt, style, side = false) {
    const sx = side ? Math.sign(base.x) : 0;
    tie(base, style === "scrunchie" ? "#E25C6E" : "#F2A2C4", style === "scrunchie" ? .16 : .11).rotation.set(tilt, side ? Math.PI / 2 : 0, 0);
    const scale = style === "small" ? .55 : 1;
    for (let k = -2; k <= 2; k++) { const dz = side ? 0 : 1, dx = side ? sx : 0;
      H([base, base.clone().add(V(k * .1 * dz + dx * .44, -.23 * scale, k * .06 * dx - .44 * dz)), base.clone().add(V(k * .16 * dz + jit(.08) + dx * .55, -.98 * scale, -.51 * dz + k * .08 * dx)), base.clone().add(V(k * .1 * dz + jit(.1) + dx * .4, -1.68 * scale, -.26 * dz)), base.clone().add(V(k * .05 * dz + dx * .25, -1.98 * scale, -.06 * dz))], .26 + jit(.04), .55, { split: true, group: side ? "side" : "pony", at: base }); }
    if (style === "bubble") for (const f of [.3, .55, .8]) tie(base.clone().add(V(side ? sx * .4 : 0, -1.98 * f, side ? 0 : -.45)), "#F2A2C4", .17);
  }
  function twinTails(y, style) { for (const sx of [-1, 1]) { const base = V(sx * .98, y, -.25);
    const tc = style === "ribbon" ? "#E25C6E" : "#F2A2C4";
    tie(base, tc).rotation.set(0, Math.PI / 2, .3 * sx);
    if (style === "ribbon") for (const s of [-1, 1]) deco(new THREE.ConeGeometry(.12, .22, 10), tc, base.clone().add(V(0, .08, s * .14))).rotation.set(s * Math.PI / 2, 0, 0);
    if (style === "drill") { for (let k = 0; k < 3; k++) coil(base.clone().add(V(sx * (.35 + k * .1), -.1, -.05 + k * .05)), .13, 3.2, 1.3, `twin${sx}`, .13); continue; }
    for (let k = -2; k <= 2; k++) H([base, V(sx * (1.5 + jit(.1)), y - .23 + k * .07, -.28 + k * .08), V(sx * (1.68 + jit(.1)), y - 1.0, -.25 + k * .1), V(sx * (1.45 + jit(.1)), y - 1.6, -.12 + k * .06), V(sx * (1.25 + jit(.15)), y - 1.9 - jit(.2), 0)], .24 + jit(.04), .55, { split: true, group: `twin${sx}`, at: base });
    if (style === "star") deco(starGeo(.16), "#FFE27A", V(sx * 1.25, y - 2.0, 0)); } }
  function bun(c, s = 1, messy = false) {
    for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2, j = messy ? jit(.12) : 0; H([c.clone().add(V(Math.cos(a) * .05 * s, -.15 * s, Math.sin(a) * .05 * s)), c.clone().add(V(Math.cos(a) * .3 * s + j, .05 * s, Math.sin(a) * .3 * s)), c.clone().add(V(Math.cos(a + 1) * .22 * s, .25 * s + j, Math.sin(a + 1) * .22 * s)), c.clone().add(V(Math.cos(a + 1.8) * .05 * s, .3 * s, Math.sin(a + 1.8) * .05 * s))], .16 * s, .55, { stiff: true, ring: false }); }
    if (messy) for (let k = 0; k < 3; k++) H([c.clone(), c.clone().add(V(jit(.5), .45, jit(.5)))], .05, .6, { stiff: true, thin: true, ring: false });
    tie(c.clone().add(V(0, -.14 * s, 0)), "#F2A2C4", .11 * s).rotation.x = Math.PI / 2; }
  function braid(sx, n, z0, style, start) {
    const st = start ?? V(sx * 1.0, -.25, z0);
    for (let k = 0; k < n; k++) { const y = st.y - k * .22, x = st.x - sx * k * .025, z = st.z - k * .02;
      H([V(x - sx * .06, y + .12, z), V(x + sx * .05, y, z + .04), V(x - sx * .02, y - .12, z)], .14 - k * .008, .7, { thin: true, stiff: true, ring: false });
      if (style === "fishtail") H([V(x + sx * .06, y + .1, z), V(x - sx * .04, y - .02, z + .03), V(x + sx * .02, y - .12, z)], .1 - k * .006, .7, { thin: true, stiff: true, ring: false });
      if (style === "flowers" && k % 2 === 0) flower(V(x, y, z + .1)); }
    const end = V(st.x - sx * .17, st.y - n * .22 - .04, st.z - n * .02);
    tie(end, "#F2A2C4").rotation.x = Math.PI / 2; H([end.clone().add(V(0, -.02, 0)), end.clone().add(V(sx * .02, -.22, .02)), end.clone().add(V(-sx * .01, -.35, .04))], .1, .6, { thin: true, ring: false }); }
  function backBraid(n, style) { const st = V(0, -.1, -1.02);
    for (let k = 0; k < n; k++) { const y = st.y - k * .2, z = st.z - .05 - k * .015;
      H([V(-.06, y + .11, z), V(.05, y, z - .04), V(-.02, y - .11, z)], .15 - k * .007, .7, { thin: true, group: "pony", at: st, ring: false });
      if (style === "fishtail") H([V(.06, y + .1, z), V(-.04, y - .02, z - .03), V(.02, y - .11, z)], .1, .7, { thin: true, group: "pony", at: st, ring: false });
      if (style === "flowers" && k % 2 === 0) flower(V(0, y, z - .12)); }
    tie(V(0, st.y - n * .2, st.z - .05 - n * .015), "#F2A2C4").rotation.x = Math.PI / 2; }
  function wrapPart(w) {
    if (w === "crownbraid" || w === "halo" || w === "flowers") { const th = w === "halo" ? .3 : .22, R = w === "halo" ? 1.12 : 1.09;
      for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2; H([hsph(Math.PI * th, a, R), hsph(Math.PI * (th + .03), a + .2, R + .05), hsph(Math.PI * th, a + .4, R)], .11, .7, { thin: true, stiff: true, ring: false }); if (w === "flowers" && k % 3 === 0) flower(hsph(Math.PI * th, a + .2, R + .14)); } }
    if (w === "elfbraids") for (const sx of [-1, 1]) braid(sx, 6, .2, "plain", V(sx * 1.05, .1, .1));
    if (w === "tufts") for (const sx of [-1, 1]) for (const k of [0, 1, 2]) H([hsph(Math.PI * (.42 + k * .06), sx * 1.4, 1.08), hsph(Math.PI * (.45 + k * .06), sx * 1.6, 1.4 + k * .05)], .1, .5, { stiff: true, thin: true, ring: false });
  }
  function flower(p) { for (let q = 0; q < 5; q++) { const b = q / 5 * Math.PI * 2; deco(new THREE.SphereGeometry(.05, 8, 6), ["#F2A2C4", "#FFF6EE", "#B6A2F0"][Math.floor(rnd() * 3)], p.clone().add(V(Math.cos(b) * .055, Math.sin(b) * .055, 0)), null); } deco(new THREE.SphereGeometry(.035, 8, 6), "#F4C542", p, null); }
  function starGeo(r) { const st = new THREE.Shape(); for (let i = 0; i < 10; i++) { const rr = i % 2 ? r * .45 : r, an = i * Math.PI / 5 + Math.PI / 2; st[i ? "lineTo" : "moveTo"](Math.cos(an) * rr, Math.sin(an) * rr); } return new THREE.ExtrudeGeometry(st, { depth: r * .35, bevelEnabled: true, bevelSize: r * .12, bevelThickness: r * .12, bevelSegments: 2 }); }
  function tipsPart(kind) {
    if (kind === "stars") for (let k = 0; k < 7; k++) { const a = Math.PI + (k - 3) * .4; deco(starGeo(.1), "#FFE27A", V(Math.sin(a) * .8, -1.1 - (k % 2) * .3, Math.cos(a) * .8 - .3)); }
    if (kind === "crystal") for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; const p = hsph(Math.PI * .18, a, 1.3); const m = deco(new THREE.OctahedronGeometry(.12), "#BFE8FF", p); m.scale.set(.6, 1.6, .6); m.lookAt(p.clone().multiplyScalar(2)); }
    if (kind === "feathers") for (let k = -2; k <= 2; k++) { const a = Math.PI + k * .45; const m = deco(new THREE.SphereGeometry(.14, 12, 8), k % 2 ? "#F7A055" : "#FFF6EE", V(Math.sin(a) * .85, -.95, Math.cos(a) * .85 - .25)); m.scale.set(.5, 1.6, .2); }
    if (kind === "flowers") for (let k = 0; k < 5; k++) flower(hsph(Math.PI * (.25 + (k % 2) * .1), 1.0 + k * .35, 1.17));
  }
}

/** Floating "magic" hair: the back lifts and drifts gently (called each frame for the `float` group). */
export function floatHair(group, t, still) { if (still) return; group.pivot.rotation.x = -.18 - Math.sin(t * .9) * .08; group.pivot.position.y = .6 + Math.sin(t * .9) * .03; }
