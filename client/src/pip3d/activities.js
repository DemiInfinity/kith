// Things Pip does (catalogue.json activities): small procedural props and a looping pose for each,
// beyond version 1's study, art, writing, cocoa and bed (engine.js keeps those). Props are toon
// meshes built in the body's space (facing her), merged per material with the body; the few that
// move on their own (a page, a ball, a skipping rope, a whisk in the hand) sit in their own small
// node or in a hand. poseFor() gives the arm targets and head turn for a moment of the loop; the
// engine eases towards them, so a gesture or talking can interrupt cleanly.

import * as THREE from "three";
import { taperTube } from "./geo";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** Activities this module draws (the others are engine.js's own). */
/** The blob has no hands: version 1's chibi-only activities borrow the nearest prop set for it. */
export const BLOB_ACTIVITY = { study: "reading", writing: "notebook", art: "sketchpad", cocoa: "cocoa", sleepy: "napping" };
export const NEW_ACTIVITIES = new Set(["reading", "laptop", "tablet", "sketchpad", "notebook", "flashcards", "handheld", "music", "guitar", "ukulele", "keyboard", "singing", "dancing", "baking", "gardening", "yoga", "skipping", "football", "blocks", "knitting", "stargazing", "napping", "waking", "idea", "potion", "spell", "map", "packing"]);

/**
 * Builds an activity's props. ctx: { add, toon, lighten, darken, M, body, head, arms }. Returns the
 * moving parts the pose needs: { page, ball, rope, card, tool, fx: "notes" | "sparkles" | "bulb" | "zzz" | null }.
 */
export function buildActivity(ctx, act) {
  const { add, toon, lighten, darken, M, body, head, arms } = ctx;
  const P = { fx: null };
  // The props live in their own nodes (marked actProps), so they're never merged away into the body
  // and can be checked; held ones sit on the hand pivots and move with the hands.
  const node = (parent, scale = 1) => { const g = new THREE.Group(); g.userData.anim = true; g.userData.actProps = true; g.scale.setScalar(scale); parent.add(g); return g; };
  const root = node(body, ctx.propScale ?? 1.3);
  const anim = (parent = root) => { const g = new THREE.Group(); g.userData.anim = true; parent.add(g); return g; };
  const R = node(arms[1].hand, ctx.handScale ?? 1.35), L = node(arms[0].hand, ctx.handScale ?? 1.35);
  const wood = toon("#B07A4F"), white = M.white, ink = toon("#3A2434");
  const openBook = (c, at = V(0, -.11, .23)) => { const g = new THREE.Group(); g.position.copy(at); g.rotation.x = -.75; root.add(g);
    for (const sx of [-1, 1]) { add(g, new THREE.BoxGeometry(.13, .012, .18), toon(c), [sx * .066, -.006, 0], [0, 0, sx * .14], [1, 1, 1], "thin"); add(g, new THREE.BoxGeometry(.118, .02, .165), white, [sx * .062, .01, 0], [0, 0, sx * .14], [1, 1, 1], null); }
    return g; };
  switch (act) {
    case "reading": { const b = openBook("#8E6CC9"); P.page = anim(b); P.page.position.set(0, .022, 0); add(P.page, new THREE.BoxGeometry(.11, .004, .16), white, [.055, 0, 0], [0, 0, 0], [1, 1, 1], null); break; }
    case "laptop": add(root, new THREE.BoxGeometry(.26, .018, .17), toon("#8A8FA0"), [0, -.2, .24], [0, 0, 0], [1, 1, 1], "thin");
      add(root, new THREE.BoxGeometry(.26, .17, .014), toon("#8A8FA0"), [0, -.12, .16], [-.25, 0, 0], [1, 1, 1], "thin");
      add(root, new THREE.BoxGeometry(.23, .14, .004), toon("#BFD9FF"), [0, -.12, .168], [-.25, 0, 0], [1, 1, 1], null); break;
    case "tablet": add(L, new THREE.BoxGeometry(.2, .14, .012), ink, [.08, .04, .06], [-.4, -.3, 0], [1, 1, 1], "thin"); add(L, new THREE.BoxGeometry(.18, .12, .004), toon("#BFD9FF"), [.08, .045, .068], [-.4, -.3, 0], [1, 1, 1], null); break;
    case "sketchpad": add(L, new THREE.BoxGeometry(.18, .22, .012), toon("#FFF6EE"), [.06, .04, .05], [-.5, -.4, 0], [1, 1, 1], "thin");
      add(R, new THREE.CylinderGeometry(.01, .01, .16, 8), toon("#F4C542"), [0, .07, .02], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "notebook": openBook("#F2A2C4", V(0, -.13, .22)); add(R, new THREE.CylinderGeometry(.008, .008, .14, 8), toon("#6C8FE6"), [0, .06, .02], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "flashcards": add(L, new THREE.BoxGeometry(.13, .09, .02), white, [.05, .03, .05], [-.4, 0, 0], [1, 1, 1], "thin");
      P.card = anim(R); add(P.card, new THREE.BoxGeometry(.13, .09, .006), toon("#FFE27A"), [0, .04, .03], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "handheld": add(R, new THREE.BoxGeometry(.18, .09, .03), toon("#E25C6E"), [-.08, .02, .06], [-.3, 0, 0], [1, 1, 1], "thin"); add(R, new THREE.BoxGeometry(.08, .055, .004), toon("#7FD0C9"), [-.08, .025, .077], [-.3, 0, 0], [1, 1, 1], null); break;
    case "music": { const hp = node(head, 1); for (const sx of [-1, 1]) add(hp, new THREE.CylinderGeometry(.3, .3, .2, 24), toon("#F7A055"), [sx * 1.3, .02, -.05], [0, 0, Math.PI / 2], [1, 1, 1], "thin");
      add(hp, new THREE.TorusGeometry(1.3, .08, 10, 48, Math.PI), ink, [0, .02, -.05], [-.12, 0, 0], [1.04, 1.02, 1], "thin"); P.fx = "notes"; break; }
    case "guitar": case "ukulele": { const k = act === "ukulele" ? .7 : 1, c = act === "ukulele" ? "#E9C46A" : "#C2603A"; const g = new THREE.Group(); g.position.set(0, -.15, .2); g.rotation.set(0, 0, .55); root.add(g);
      add(g, new THREE.SphereGeometry(.12 * k, 18, 12), toon(c), [0, -.05 * k, 0], [0, 0, 0], [1, 1, .35], "thin"); add(g, new THREE.SphereGeometry(.09 * k, 18, 12), toon(c), [0, .08 * k, 0], [0, 0, 0], [1, 1, .35], "thin");
      add(g, new THREE.CircleGeometry(.03 * k, 16), ink, [0, .03 * k, .045 * k], [0, 0, 0], [1, 1, 1], null); add(g, new THREE.BoxGeometry(.035, .32 * k, .02), wood, [0, .3 * k, 0], [0, 0, 0], [1, 1, 1], "thin"); P.fx = "notes"; break; }
    case "keyboard": add(root, new THREE.BoxGeometry(.42, .04, .12), ink, [0, -.17, .26], [0, 0, 0], [1, 1, 1], "thin"); add(root, new THREE.BoxGeometry(.38, .01, .05), white, [0, -.145, .29], [0, 0, 0], [1, 1, 1], null);
      for (const sx of [-1, 1]) add(root, new THREE.CylinderGeometry(.012, .012, .32, 6), ink, [sx * .17, -.35, .26], [0, 0, sx * .2], [1, 1, 1], null); P.fx = "notes"; break;
    case "singing": add(R, new THREE.CylinderGeometry(.018, .012, .12, 10), ink, [0, .04, .03], [0, 0, 0], [1, 1, 1], "thin"); add(R, new THREE.SphereGeometry(.035, 12, 10), toon("#D9D6E6"), [0, .12, .03], [0, 0, 0], [1, 1, 1], "thin"); P.fx = "notes"; break;
    case "dancing": { const hp = node(head, 1); for (const sx of [-1, 1]) add(hp, new THREE.CylinderGeometry(.3, .3, .2, 24), toon("#F7A055"), [sx * 1.3, .02, -.05], [0, 0, Math.PI / 2], [1, 1, 1], "thin");
      add(hp, new THREE.TorusGeometry(1.3, .08, 10, 48, Math.PI), ink, [0, .02, -.05], [-.12, 0, 0], [1.04, 1.02, 1], "thin"); P.fx = "notes"; break; }
    case "baking": add(L, new THREE.SphereGeometry(.09, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), toon("#8FD8CC"), [.06, .04, .07], [0, 0, 0], [1, .8, 1], "thin");
      add(L, new THREE.CircleGeometry(.08, 18), toon("#F4E9D8"), [.06, .035, .07], [-Math.PI / 2, 0, 0], [1, 1, 1], null);
      add(R, new THREE.CylinderGeometry(.008, .008, .12, 6), toon("#D9D6E6"), [0, .05, .02], [0, 0, 0], [1, 1, 1], null); add(R, new THREE.SphereGeometry(.03, 10, 8), toon("#D9D6E6"), [0, .12, .02], [0, 0, 0], [.7, 1.3, .7], null); break;
    case "gardening": add(R, new THREE.CylinderGeometry(.06, .07, .1, 16), toon("#6C8FE6"), [.04, .0, .06], [0, 0, 0], [1, 1, 1], "thin"); add(R, taperTube([V(.08, 0, .06), V(.16, .04, .1), V(.22, .06, .14)], .012, .01, 8, 6), toon("#6C8FE6"), [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin");
      add(root, new THREE.CylinderGeometry(.07, .05, .1, 14), toon("#C2603A"), [.3, -.45, .25], [0, 0, 0], [1, 1, 1], "thin"); for (let k = 0; k < 4; k++) add(root, new THREE.SphereGeometry(.05, 10, 8), toon("#4FB27A"), [.3 + Math.cos(k * 1.6) * .04, -.36 + k * .02, .25 + Math.sin(k * 1.6) * .04], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "yoga": add(root, new THREE.BoxGeometry(.6, .015, .3), toon("#B6A2F0"), [0, -.545, .02], [0, 0, 0], [1, 1, 1], null); break;
    case "skipping": P.rope = anim(); P.rope.position.set(0, -.15, 0); add(P.rope, new THREE.TorusGeometry(.32, .008, 6, 32, Math.PI * 1.4), toon("#E25C6E"), [0, 0, 0], [0, Math.PI / 2, -Math.PI * .2], [1, 1.2, 1], null); break;
    case "football": P.ball = anim(); add(P.ball, new THREE.SphereGeometry(.08, 16, 12), white, [0, 0, 0], [0, 0, 0], [1, 1, 1], "thin"); for (const [x, y, z] of [[0, .08, 0], [.07, 0, .04], [-.05, .02, .06]]) add(P.ball, new THREE.SphereGeometry(.025, 8, 6), ink, [x * .95, y * .95, z * .95], [0, 0, 0], [1, 1, .4], null); break;
    case "blocks": add(root, new THREE.BoxGeometry(.42, .02, .18), wood, [0, -.265, .3], [0, 0, 0], [1, 1, 1], "thin"); // a little tray
      ["#E25C6E", "#F4C542", "#6C8FE6", "#4FB27A", "#F7A055"].forEach((c, k) => add(root, new THREE.BoxGeometry(.1, .06, .06), toon(c), [-.12 + (k % 3) * .11, -.22 + Math.floor(k / 3) * .065, .3], [0, k * .2, 0], [1, 1, 1], "thin")); break;
    case "knitting": add(L, new THREE.SphereGeometry(.06, 14, 10), toon("#F2A2C4"), [.04, -.04, .08], [0, 0, 0], [1, 1, 1], "thin");
      for (const h of [R, L]) add(h, new THREE.CylinderGeometry(.006, .006, .2, 6), toon("#D9D6E6"), [0, .07, .03], [.3, 0, h === R ? -.6 : .6], [1, 1, 1], null);
      add(L, new THREE.BoxGeometry(.1, .06, .02), toon("#F2A2C4"), [-.02, .0, .05], [0, 0, 0], [1, 1, 1], "thin"); break;
    case "stargazing": { const g = new THREE.Group(); g.position.set(.42, -.55, .1); root.add(g);
      for (const a of [0, 2.1, 4.2]) add(g, new THREE.CylinderGeometry(.01, .012, .4, 6), wood, [Math.sin(a) * .06, .18, Math.cos(a) * .06], [Math.cos(a) * .15, 0, -Math.sin(a) * .15], [1, 1, 1], null);
      add(g, new THREE.CylinderGeometry(.04, .03, .34, 14), toon("#3E4A7A"), [-.05, .45, .02], [0, 0, .9], [1, 1, 1], "thin"); add(g, new THREE.TorusGeometry(.04, .01, 6, 14), toon("#F4C542"), [.09, .54, .02], [0, Math.PI / 2, .9], [1, 1, 1], null); break; }
    case "napping": add(root, new THREE.SphereGeometry(.18, 16, 12), toon("#F4E9D8"), [.16, .02, -.18], [0, 0, 0], [1, .55, .8], "thin"); P.fx = "zzz"; break;
    case "waking": add(root, new THREE.SphereGeometry(.18, 16, 12), toon("#F4E9D8"), [.16, .02, -.18], [0, 0, 0], [1, .55, .8], "thin"); break;
    case "cocoa": add(R, new THREE.CylinderGeometry(.06, .054, .1, 20), toon("#F7B288"), [-.05, .02, .06], [0, 0, 0], [1, 1, 1], "thin"); add(R, new THREE.TorusGeometry(.028, .01, 8, 16), toon("#F7B288"), [.016, .02, .06], [0, 0, 0], [1, 1, 1], "thin");
      add(R, new THREE.CylinderGeometry(.054, .054, .006, 20), toon("#6B4430"), [-.05, .066, .06], [0, 0, 0], [1, 1, 1], null); break;
    case "idea": add(R, new THREE.CylinderGeometry(.008, .008, .14, 8), toon("#F4C542"), [0, .06, .02], [0, 0, 0], [1, 1, 1], "thin"); P.fx = "bulb"; break;
    case "potion": { const g = new THREE.Group(); g.position.set(0, -.42, .3); root.add(g);
      add(g, new THREE.SphereGeometry(.16, 18, 12, 0, Math.PI * 2, Math.PI * .35, Math.PI * .65), ink, [0, 0, 0], [0, 0, 0], [1, .9, 1], "thin"); add(g, new THREE.CircleGeometry(.14, 20), toon("#7CC48E"), [0, .07, 0], [-Math.PI / 2, 0, 0], [1, 1, 1], null);
      add(R, new THREE.CylinderGeometry(.01, .01, .22, 6), wood, [0, -.05, .03], [0, 0, 0], [1, 1, 1], "thin"); P.fx = "sparkles"; break; }
    case "spell": add(R, new THREE.CylinderGeometry(.008, .01, .2, 6), ink, [0, .08, .02], [0, 0, 0], [1, 1, 1], null); add(R, new THREE.SphereGeometry(.025, 10, 8), toon("#FFE27A"), [0, .19, .02], [0, 0, 0], [1, 1, 1], "thin"); P.fx = "sparkles"; break;
    case "map": add(root, new THREE.BoxGeometry(.34, .22, .006), toon("#F4E9D8"), [0, -.06, .26], [-.3, 0, 0], [1, 1, 1], "thin"); add(root, new THREE.BoxGeometry(.2, .01, .008), toon("#C2473F"), [-.02, -.05, .265], [-.3, 0, .4], [1, 1, 1], null); break;
    case "packing": add(root, new THREE.SphereGeometry(.14, 18, 12), toon("#F7A055"), [0, -.42, .3], [0, 0, 0], [1.1, .9, .7], "thin");
      P.card = anim(R); add(P.card, new THREE.BoxGeometry(.11, .14, .025), toon("#6C8FE6"), [0, .03, .04], [0, 0, 0], [1, 1, 1], "thin"); break;
    default: break;
  }
  void lighten; void darken;
  return P;
}

/**
 * The pose at time t (seconds): arm targets (body space) and head turns, plus a bob (hop) and
 * sway for the body. T builds a Vector3. Moving props are posed here too.
 */
export function poseFor(act, t, P, T, still) {
  const s = (k) => (still ? 0 : Math.sin(t * k)), a = (k) => (still ? 0 : Math.abs(Math.sin(t * k)));
  const o = { tl: null, tr: null, hx: 0, hy: 0, hz: 0, bob: 0, sway: 0, mouth: null };
  switch (act) {
    case "reading": o.tl = T(-.13, -.15, .24); o.tr = T(.13, -.15, .24); o.hx = .22; if (P.page) P.page.rotation.z = still ? 0 : -Math.max(0, Math.sin(t * .8)) * Math.PI * .95; break;
    case "laptop": o.tl = T(-.08 + s(13) * .01, -.18, .26); o.tr = T(.08 - s(11) * .01, -.18 + a(12) * .01, .26); o.hx = .18; break;
    case "tablet": o.tl = T(-.06, -.02, .22); o.tr = T(.06, -.06 + s(3) * .02, .24); o.hx = .1; break;
    case "sketchpad": o.tl = T(-.08, -.05, .22); o.tr = T(.06 + s(4) * .03, -.06 + s(5) * .02, .25); o.hx = .14; o.hy = -.05; break;
    case "notebook": o.tl = T(-.13, -.15, .24); o.tr = T(.04 + s(11) * .012, -.08, .27); o.hx = .22; break;
    case "flashcards": o.tl = T(-.1, -.02, .22); o.tr = T(.1, -.02, .22); o.hx = .08; if (P.card) P.card.rotation.y = still ? 0 : Math.max(0, Math.sin(t * 1.2)) * Math.PI; break;
    case "handheld": o.tl = T(-.06, -.08, .24); o.tr = T(.06, -.08, .24); o.hx = .2; o.hz = s(2) * .04; break;
    case "music": o.hx = Math.max(0, s(6.4)) * .07; o.hz = s(3.2) * .05; o.bob = Math.max(0, s(6.4)) * .15; o.sway = s(3.2) * .04; break;
    case "guitar": case "ukulele": o.tl = T(-.2, .06, .2); o.tr = T(.05, -.2 + s(10) * .04, .24); o.hz = s(2) * .06; o.bob = Math.max(0, s(5)) * .1; break;
    case "keyboard": o.tl = T(-.12 + s(5) * .03, -.16, .28); o.tr = T(.12 + s(6) * .03, -.16, .28); o.hx = .12; o.sway = s(2) * .03; break;
    case "singing": o.tr = T(.06, .2, .24); o.tl = T(-.3, .1 + s(2) * .1, .1); o.hx = -.08; o.sway = s(2) * .05; o.mouth = Math.floor(t * 3) % 2 ? "O" : "A"; break;
    case "dancing": o.tl = T(-.3, .2 + s(6) * .2, .1); o.tr = T(.3, .2 - s(6) * .2, .1); o.bob = a(6) * 1.1; o.sway = s(3) * .12; break;
    case "baking": o.tl = T(-.06, -.12, .22); o.tr = T(.04 + s(14) * .03, -.08, .24 + s(14) * .015); o.hx = .2; break;
    case "gardening": o.tr = T(.26, -.15, .22); o.tl = T(-.2, -.25, .1); o.hx = .18; o.hy = .25; break;
    case "yoga": o.tl = T(-.2, .5, -.02); o.tr = T(.2, .5, -.02); o.sway = s(.8) * .12; o.hx = -.05; break;
    case "skipping": o.tl = T(-.26, -.12, .05); o.tr = T(.26, -.12, .05); o.bob = a(5) * 1.4; if (P.rope) P.rope.rotation.x = still ? 0 : t * 10; break;
    case "football": o.tl = T(-.3, -.1, .05); o.tr = T(.3, -.1, .05); o.sway = s(2.5) * .05; o.bob = a(2.5) * .3; o.hx = .1; if (P.ball) P.ball.position.set(.05, -.47 + a(2.5) * .25, .3 + Math.max(0, s(2.5)) * .12); break;
    case "blocks": o.tl = T(-.12, -.14, .26); o.tr = T(.12 + s(2) * .04, -.12 + a(2) * .05, .28); o.hx = .22; break;
    case "knitting": o.tl = T(-.06, -.1, .23); o.tr = T(.06 + s(8) * .015, -.1 + s(8) * .01, .23); o.hx = .2; break;
    case "stargazing": o.tr = T(.26, .05, .1); o.tl = T(-.2, -.25, .06); o.hx = -.35; o.hy = .3; break;
    case "napping": o.tl = T(-.06, -.2, .2); o.tr = T(.06, -.2, .2); o.hx = .3; o.hz = .25; break;
    case "waking": { const y = still ? 0 : Math.max(0, Math.sin(t * .7)); o.tl = T(-.16, -.25 + y * .75, -.02); o.tr = T(.16, -.25 + y * .75, -.02); o.hx = -.15 * y; o.mouth = y > .5 ? "O" : null; break; }
    case "idea": o.tr = T(.04, .14, .17); o.hz = .12; o.hx = -.05; break;
    case "potion": o.tr = T(.04 + s(3) * .06, -.25, .3 + s(3 + 1.5) * .04); o.tl = T(-.2, -.2, .1); o.hx = .25; break;
    case "spell": o.tr = T(.22 + s(3) * .05, .3 + s(4) * .05, .26); o.tl = T(-.2, -.1, .1); o.hy = .2; o.hx = -.05; break;
    case "map": o.tl = T(-.16, -.06, .24); o.tr = T(.16, -.06, .24); o.hx = .15; o.hz = s(.9) * .06; break;
    case "packing": o.tl = T(-.12, -.3, .26); o.tr = T(.06, -.15 - a(1.3) * .15, .28); o.hx = .25; break;
    default: break;
  }
  return o;
}
