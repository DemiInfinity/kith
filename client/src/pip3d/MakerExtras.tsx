// The maker's extra controls, loaded when the Look panel first shows them (so they stay out of the
// main bundle): a free colour wheel and the shape sliders. The sticker painter is DecalPainter.tsx.

import { useState } from "react";
import { hexHsl, hslHex, TUNE, tuneOf, type Look, type Tune } from "./look";

/**
 * Any colour: a wheel (hue round it, saturation out from the middle) and a lightness slider, with
 * the same three as sliders for the keyboard. Saved as #RRGGBB (the server checks it is one).
 */
export function ColourWheel({ label, value, onPick }: { label: string; value?: string; onPick: (hex: string | undefined) => void }) {
  const [open, setOpen] = useState(!!value);
  const [h, s, l] = value ? hexHsl(value) : [300, 0.6, 0.6];
  const pick = (nh: number, ns: number, nl: number) => onPick(hslHex(nh, ns, nl));
  const fromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    pick(((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360, Math.min(1, Math.hypot(x, y) / (r.width / 2)), l);
  };
  if (!open) return <button className="chip" onClick={() => setOpen(true)}>{label}…</button>;
  return (
    <div className="mk-row" role="group" aria-label={label} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div onPointerDown={fromPointer} onPointerMove={fromPointer} aria-hidden="true"
        style={{ width: 96, height: 96, borderRadius: "50%", cursor: "crosshair", touchAction: "none", position: "relative", flex: "none",
          background: `radial-gradient(circle, hsl(0 0% ${l * 100}%) 0%, transparent 70%), conic-gradient(from 0deg, ${[0, 60, 120, 180, 240, 300, 360].map((d) => `hsl(${d} 100% ${l * 100}%)`).join(", ")})` }}>
        <span style={{ position: "absolute", width: 12, height: 12, borderRadius: "50%", border: "2px solid #fff", boxShadow: "0 0 0 1px #000",
          left: `calc(50% + ${Math.sin((h * Math.PI) / 180) * s * 48}px - 6px)`, top: `calc(50% - ${Math.cos((h * Math.PI) / 180) * s * 48}px - 6px)` }} />
      </div>
      <div style={{ display: "grid", gap: 4, minWidth: 140, flex: 1 }}>
        <label className="small">Colour <input type="range" min={0} max={359} value={Math.round(h)} onChange={(e) => pick(Number(e.target.value), s, l)} aria-label={`${label}: hue`} /></label>
        <label className="small">Strength <input type="range" min={0} max={100} value={Math.round(s * 100)} onChange={(e) => pick(h, Number(e.target.value) / 100, l)} aria-label={`${label}: saturation`} /></label>
        <label className="small">Lightness <input type="range" min={10} max={92} value={Math.round(l * 100)} onChange={(e) => pick(h, s, Number(e.target.value) / 100)} aria-label={`${label}: lightness`} /></label>
        <span className="small"><span style={{ display: "inline-block", width: 14, height: 14, borderRadius: 4, verticalAlign: "middle", background: value ?? "transparent", border: "1px solid #888" }} /> {value ?? "none yet"}
          {value && <button className="btn ghost small" style={{ marginLeft: 8 }} onClick={() => { onPick(undefined); setOpen(false); }}>Use the list</button>}</span>
      </div>
    </div>
  );
}

/** The shape sliders, each clamped. No body-shape sliders: chibi proportions stay as they are. */
export function TuneSliders({ look, set, chibi }: { look: Look; set: (p: Partial<Look>) => void; chibi: boolean }) {
  const t = tuneOf(look);
  const keys = (chibi ? ["head", "eyes", "eyeShape", "hair", "ears"] : ["head", "eyes", "eyeShape", "ears"]) as (keyof Tune)[];
  return (
    <div className="mk-row" role="group" aria-label="Shape">
      <span className="mk-lbl">SHAPE</span>
      <div style={{ display: "grid", gap: 6 }}>
        {keys.map((k) => (
          <label key={k} className="small" style={{ display: "grid", gridTemplateColumns: "minmax(120px, auto) 1fr", gap: 8, alignItems: "center" }}>{TUNE[k].label}
            <input type="range" min={TUNE[k].min} max={TUNE[k].max} step={0.01} value={t[k]} onChange={(e) => set({ tune: { ...t, [k]: Number(e.target.value) } })} />
          </label>
        ))}
        <button className="btn ghost small" style={{ justifySelf: "start" }} onClick={() => set({ tune: undefined })}>Reset shape</button>
      </div>
    </div>
  );
}
