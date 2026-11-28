// Drawing a decal (decalData.ts has its shape and caps): stickers, lines and words on a square canvas.

import { type Decal, type StickerKind } from "./decalData";
export * from "./decalData";

/** One sticker's shape, drawn centred on 0,0 with radius 1. */
function stickerPath(g: CanvasRenderingContext2D, k: StickerKind) {
  g.beginPath();
  if (k === "star") { for (let i = 0; i < 10; i++) { const r = i % 2 ? .45 : 1, a = i * Math.PI / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); }
  else if (k === "moon") { g.arc(0, 0, 1, Math.PI * .35, Math.PI * 1.65); g.arc(.45, -.1, .78, Math.PI * 1.55, Math.PI * .45, true); g.closePath(); }
  else if (k === "flower") { for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5; g.moveTo(Math.cos(a) * .55 + .42, Math.sin(a) * .55); g.arc(Math.cos(a) * .55, Math.sin(a) * .55, .42, 0, Math.PI * 2); } }
  else if (k === "paw") { g.ellipse(0, .35, .55, .45, 0, 0, Math.PI * 2); for (const [x, y] of [[-.62, -.25], [-.22, -.72], [.22, -.72], [.62, -.25]]) { g.moveTo(x + .22, y); g.arc(x, y, .22, 0, Math.PI * 2); } }
  else if (k === "bolt") { g.moveTo(.2, -1); g.lineTo(-.55, .12); g.lineTo(-.05, .12); g.lineTo(-.25, 1); g.lineTo(.55, -.2); g.lineTo(.05, -.2); g.closePath(); }
  else if (k === "note") { g.ellipse(-.35, .6, .38, .28, -.4, 0, Math.PI * 2); g.rect(-.05, -.95, .16, 1.55); g.moveTo(.11, -.95); g.quadraticCurveTo(.7, -.75, .6, -.2); g.quadraticCurveTo(.5, -.55, .11, -.55); g.closePath(); }
  else if (k === "smile") { g.arc(0, 0, 1, 0, Math.PI * 2); }
  else { g.arc(-.45, .1, .45, 0, Math.PI * 2); g.moveTo(.4, -.15); g.arc(0, -.15, .55, 0, Math.PI * 2); g.moveTo(1, .15); g.arc(.5, .15, .5, 0, Math.PI * 2); }
}

/** Draws a decal on a square canvas of `size` (see-through where there's nothing). */
export function drawDecal(g: CanvasRenderingContext2D, d: Decal | null | undefined, size: number) {
  g.clearRect(0, 0, size, size);
  if (!d) return;
  g.lineCap = "round"; g.lineJoin = "round";
  for (const s of d.strokes) {
    g.strokeStyle = s.c; g.lineWidth = s.w * size / 256; g.beginPath();
    for (let i = 0; i < s.p.length; i += 2) g[i ? "lineTo" : "moveTo"](s.p[i] * size, s.p[i + 1] * size);
    if (s.p.length === 2) g.lineTo(s.p[0] * size + .1, s.p[1] * size);
    g.stroke();
  }
  for (const s of d.stickers) {
    g.save(); g.translate(s.x * size, s.y * size); g.rotate(s.r); g.scale(s.s * size / 2, s.s * size / 2);
    stickerPath(g, s.k); g.fillStyle = s.c; g.fill("nonzero");
    g.lineWidth = .12; g.strokeStyle = s.c === "#2A1C27" ? "#FFFFFF" : "#2A1C27"; g.stroke();
    if (s.k === "smile") { g.fillStyle = g.strokeStyle; for (const x of [-.35, .35]) { g.beginPath(); g.arc(x, -.25, .12, 0, Math.PI * 2); g.fill(); } g.beginPath(); g.arc(0, .05, .5, .2 * Math.PI, .8 * Math.PI); g.lineWidth = .14; g.stroke(); }
    g.restore();
  }
  for (const t of d.texts) {
    g.font = `900 ${Math.round(t.s * size)}px 'Nunito Variable', Nunito, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = t.s * size * .16; g.strokeStyle = t.c === "#2A1C27" ? "#FFFFFF" : "#2A1C27"; g.strokeText(t.t, t.x * size, t.y * size, size * .95);
    g.fillStyle = t.c; g.fillText(t.t, t.x * size, t.y * size, size * .95);
  }
}

