// The sticker and drawing painter for a chibi's hoodie or the blob's tummy: fixed stickers, a
// brush and short words, drawn on a small square that shows on the 3D look as you go. Kept as
// vector data on the look (decal.ts), capped in size; the words are checked when the look is saved.

import { useEffect, useRef, useState } from "react";
import { DECAL_CAPS, DECAL_COLOURS, type Decal, decalBytes, drawDecal, EMPTY_DECAL, normaliseDecal, STICKER_NAMES, STICKERS, type StickerKind } from "./decal";

type Tool = "sticker" | "brush" | "words";
const SIZE = 256;

export function DecalPainter({ decal, onChange, where }: { decal?: Decal; onChange: (d: Decal | undefined) => void; where: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>("sticker");
  const [kind, setKind] = useState<StickerKind>("star");
  const [colour, setColour] = useState<string>(DECAL_COLOURS[2]);
  const [size, setSize] = useState(0.18);
  const [width, setWidth] = useState(5);
  const [words, setWords] = useState("");
  const [history, setHistory] = useState<Decal[]>([]);
  const stroke = useRef<number[] | null>(null);
  const d = decal ?? EMPTY_DECAL;

  const paint = (x: Decal, extra?: number[]) => {
    const g = cv.current?.getContext("2d");
    if (!g) return;
    drawDecal(g, extra ? { ...x, strokes: [...x.strokes, { c: colour, w: width, p: extra }] } : x, SIZE);
    // a faint guide of where the edge of the patch is
    g.strokeStyle = "rgba(255,255,255,.25)"; g.setLineDash([6, 6]); g.lineWidth = 2; g.strokeRect(2, 2, SIZE - 4, SIZE - 4); g.setLineDash([]);
  };
  useEffect(() => { paint(d); });

  const commit = (next: Decal) => {
    const n = normaliseDecal(next);
    if (n && decalBytes(n) > DECAL_CAPS.bytes) return; // full: nothing more fits
    setHistory((h) => [...h.slice(-19), d]);
    onChange(n ?? undefined);
  };
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))] as const;
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    if (tool === "sticker" && d.stickers.length < DECAL_CAPS.stickers) commit({ ...d, stickers: [...d.stickers, { k: kind, x, y, s: size, r: 0, c: colour }] });
    if (tool === "words" && words.trim() && d.texts.length < DECAL_CAPS.texts) { commit({ ...d, texts: [...d.texts, { t: words.trim().slice(0, DECAL_CAPS.text), x, y, s: Math.min(0.3, Math.max(0.06, size * 0.7)), c: colour }] }); setWords(""); }
    if (tool === "brush" && d.strokes.length < DECAL_CAPS.strokes) { stroke.current = [x, y]; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine */ } }
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = stroke.current;
    if (!s || s.length >= DECAL_CAPS.points * 2) return;
    const [x, y] = at(e);
    if (Math.hypot(x - s[s.length - 2], y - s[s.length - 1]) < 0.012) return;
    s.push(x, y);
    paint(d, s);
  };
  const up = () => { const s = stroke.current; stroke.current = null; if (s) commit({ ...d, strokes: [...d.strokes, { c: colour, w: width, p: s }] }); };

  const full = Math.round((decalBytes(decal) / DECAL_CAPS.bytes) * 100);
  return (
    <div className="mk-row" role="group" aria-label={`Stickers and drawing on ${where}`}>
      <span className="mk-lbl">STICKERS AND DRAWING ({where.toUpperCase()})</span>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
        <canvas ref={cv} width={SIZE} height={SIZE} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          role="img" aria-label={`The patch on ${where}: ${d.stickers.length} stickers, ${d.strokes.length} lines, ${d.texts.map((t) => `“${t.t}”`).join(", ") || "no words"}`}
          style={{ width: 200, height: 200, borderRadius: 12, background: "repeating-conic-gradient(#3a2a37 0 25%, #2a1c27 0 50%) 0 0 / 20px 20px", touchAction: "none", cursor: "crosshair", flex: "none" }} />
        <div style={{ display: "grid", gap: 8, minWidth: 180, flex: 1 }}>
          <div className="chips">
            {(["sticker", "brush", "words"] as Tool[]).map((t) => <button key={t} className={`chip ${tool === t ? "on" : ""}`} aria-pressed={tool === t} onClick={() => setTool(t)}>{t === "sticker" ? "Stickers" : t === "brush" ? "Brush" : "Words"}</button>)}
          </div>
          {tool === "sticker" && <div className="chips">{STICKERS.map((k) => <button key={k} className={`chip ${kind === k ? "on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{STICKER_NAMES[k]}</button>)}</div>}
          {tool === "words" && <input className="input" maxLength={DECAL_CAPS.text} value={words} placeholder="Type, then tap the patch" onChange={(e) => setWords(e.target.value)} aria-label="Words for a sticker" />}
          <div className="mk-swatches" role="group" aria-label="Colour">
            {DECAL_COLOURS.map((c) => <button key={c} className="mk-swatch" aria-pressed={colour === c} aria-label={`colour ${c}`} style={{ background: c }} onClick={() => setColour(c)} />)}
          </div>
          {tool === "brush"
            ? <label className="small">Brush size <input type="range" min={1} max={12} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
            : <label className="small">Size <input type="range" min={0.06} max={0.4} step={0.01} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="btn ghost small" disabled={!history.length} onClick={() => { const prev = history[history.length - 1]; setHistory((h) => h.slice(0, -1)); onChange(normaliseDecal(prev) ?? undefined); }}>Undo</button>
            <button className="btn ghost small" disabled={!decal} onClick={() => { setHistory((h) => [...h.slice(-19), d]); onChange(undefined); }}>Clear</button>
          </div>
          <span className="small">{full}% full. Words are checked when you save, the same as chat. It all stays on your home server.</span>
        </div>
      </div>
    </div>
  );
}
