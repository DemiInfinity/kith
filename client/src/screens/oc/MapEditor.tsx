// A world's maps: a background style, terrain painted with a brush (a small grid, never an
// uploaded picture), named regions, roads, rivers and routes, labels, a compass, scale and title,
// and a pin for every place. Zoom and pan (pinch on phones), undo and redo, a snap grid, several
// maps per world, and PNG or SVG downloads with the "made in Kith" mark. Every word goes through
// the same checks as the rest of her OC writing on the home server; a place can never be real.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, apiKeepalive, MAP_LIMITS, MAP_STYLES, PIN_ICONS, type Character, type MapDoc, type MapPoint, type MapStyle, type OcMap, type PinIcon, type TerrainLetter, type WorldEntry } from "../../api";
import { Icon, IL } from "../../components/Icons";
import { action } from "../../lib/action";
import {
  AREA_COLOURS, blankTerrain, centre, docBytes, fullDoc, MAP_H, MAP_W, newId, outline, paintStroke, painted, PIN_COLOURS, PIN_GLYPHS, PIN_NAMES, PIN_SIZE, pinLook,
  seeded, snap, STYLES, sx, sy, TERRAIN_NAMES, TERRAIN_ORDER, terrainRuns,
} from "../../lib/ocmap";
import { saveBlob, fileName } from "../../pip3d/Maker";
import { EntryEditor, type Draft } from "./World";
import "./oc.css";
import { reportRemark } from "../../lib/remarks";

type Place = WorldEntry & { kind: "place" };
type View = { x: number; y: number; w: number };
const FULL: View = { x: 0, y: 0, w: MAP_W };

// ── The picture (on screen, printed and downloaded) ──────────────────────────────────────────

function Backdrop({ style, uid }: { style: MapStyle; uid: string }) {
  const look = STYLES[style];
  const dots = (seed: number, n: number, draw: (x: number, y: number, r: number, i: number) => ReactNode) => {
    const rnd = seeded(seed);
    return Array.from({ length: n }, (_, i) => draw(rnd() * MAP_W, rnd() * MAP_H, rnd(), i));
  };
  return (
    <g className="ocm-bg" aria-hidden>
      <rect x={-MAP_W} y={-MAP_H} width={MAP_W * 3} height={MAP_H * 3} fill={look.edge} />
      <rect width={MAP_W} height={MAP_H} fill={look.bg} />
      {style === "parchment" && <rect width={MAP_W} height={MAP_H} fill={`url(#${uid}-vig)`} />}
      {style === "island" && (
        <g>
          <path fill="#3B5A45" stroke="#6D8F6A" strokeWidth="4" d="M80 140 C140 42 340 28 440 84 C540 21 740 42 820 112 C950 154 960 280 860 350 C800 441 600 462 480 420 C360 469 160 448 100 364 C20 308 30 210 80 140 Z" />
          <path fill="#4D6E4E" d="M300 210 C360 168 480 182 500 231 C530 280 440 322 360 308 C290 294 260 252 300 210 Z" />
        </g>
      )}
      {style === "space" && dots(7, 120, (x, y, r, i) => <circle key={i} cx={x} cy={y} r={0.8 + r * 2.2} fill="#fff" opacity={0.25 + r * 0.6} />)}
      {style === "city" && Array.from({ length: 21 }, (_, i) => <g key={i} stroke="#C8C4BA" strokeWidth="3"><line x1={i * 50} y1="0" x2={i * 50} y2={MAP_H} /><line x1="0" y1={i * 50} x2={MAP_W} y2={i * 50} /></g>)}
      {style === "forest" && dots(11, 140, (x, y, r, i) => <circle key={i} cx={x} cy={y} r={5 + r * 9} fill="#2A4430" opacity={0.6} />)}
      {style === "snow" && dots(13, 90, (x, y, r, i) => <circle key={i} cx={x} cy={y} r={1.5 + r * 2.5} fill="#C9D7E6" />)}
      {style === "desert" && Array.from({ length: 9 }, (_, i) => <path key={i} d={`M-20 ${70 + i * 75} q 120 -40 250 0 t 250 0 t 250 0 t 300 0`} fill="none" stroke="#D2AF72" strokeWidth="4" opacity="0.7" />)}
      {style === "sky" && dots(17, 14, (x, y, r, i) => <ellipse key={i} cx={x} cy={y} rx={40 + r * 60} ry={14 + r * 16} fill="#fff" opacity={0.55} />)}
      {style === "underground" && dots(19, 160, (x, y, r, i) => <circle key={i} cx={x} cy={y} r={1.5 + r * 4} fill="#3E322A" />)}
      {style === "grid" && Array.from({ length: 41 }, (_, i) => <g key={i} stroke={i % 4 ? "#E6E2D7" : "#D3CEC0"} strokeWidth={i % 4 ? 1 : 2}><line x1={i * 25} y1="0" x2={i * 25} y2={MAP_H} /><line x1="0" y1={i * 25} x2={MAP_W} y2={i * 25} /></g>)}
    </g>
  );
}

function Compass({ ink }: { ink: string }) {
  return (
    <g transform={`translate(${MAP_W - 78} 82)`} aria-hidden>
      <circle r="46" fill="none" stroke={ink} strokeWidth="2" opacity="0.6" />
      <path d="M0 -44 L9 0 L0 44 L-9 0 Z" fill={ink} opacity="0.85" />
      <path d="M-44 0 L0 -7 L44 0 L0 7 Z" fill={ink} opacity="0.45" />
      <text y="-52" textAnchor="middle" fontSize="18" fontWeight="800" fill={ink} fontFamily="Georgia, serif">N</text>
    </g>
  );
}

export function MapArt({ doc, name, places, uid, view = FULL, svgRef, selected, overlay, onPointerDown, onPointerMove, onPointerUp, onWheel, label }: {
  doc: MapDoc; name: string; places: Place[]; uid: string; view?: View; svgRef?: React.Ref<SVGSVGElement>; selected?: string | null; overlay?: ReactNode; label?: string;
  onPointerDown?: (e: React.PointerEvent<SVGSVGElement>) => void; onPointerMove?: (e: React.PointerEvent<SVGSVGElement>) => void; onPointerUp?: (e: React.PointerEvent<SVGSVGElement>) => void;
  onWheel?: (e: React.WheelEvent<SVGSVGElement>) => void;
}) {
  const look = STYLES[doc.style];
  const L = doc.layers;
  const t = doc.terrain;
  const title = doc.decor.title || name;
  return (
    <svg ref={svgRef} className="ocm-svg" xmlns="http://www.w3.org/2000/svg" viewBox={`${view.x} ${view.y} ${view.w} ${view.w * 0.7}`} role="img"
      aria-label={label ?? `${title}: ${places.map((p) => p.name).join(", ") || "no places yet"}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}>
      <defs>
        <radialGradient id={`${uid}-vig`} cx="50%" cy="50%" r="70%"><stop offset="60%" stopColor="#000" stopOpacity="0" /><stop offset="100%" stopColor="#6B4A22" stopOpacity="0.35" /></radialGradient>
        <filter id={`${uid}-goo`} x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="11" /><feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 30 -14" /></filter>
      </defs>
      <Backdrop style={doc.style} uid={uid} />
      {L.terrain && t && painted(t) && (
        <g className="ocm-terrain">
          {TERRAIN_ORDER.map((k) => {
            const runs = terrainRuns(t, k);
            if (!runs.length) return null;
            return (
              <g key={k} fill={look.terrain[k]} filter={doc.smooth ? `url(#${uid}-goo)` : undefined}>
                {runs.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w + 0.6} height={r.h + 0.6} />)}
              </g>
            );
          })}
        </g>
      )}
      {L.regions && doc.regions.map((r) => {
        const [cx, cy] = centre(r.points);
        return (
          <g key={r.id} data-kind="region" data-id={r.id} className={`ocm-region ${selected === r.id ? "sel" : ""}`}>
            <path d={outline(r.points, true, doc.smooth)} fill={r.color} fillOpacity="0.32" stroke={r.color} strokeWidth="4" strokeDasharray="14 8" />
            {r.name && <text x={sx(cx)} y={sy(cy)} textAnchor="middle" fontSize="26" fontWeight="800" letterSpacing="4" fill={look.ink} opacity="0.75" fontFamily="Georgia, serif" style={{ textTransform: "uppercase" }}>{r.name.toUpperCase()}</text>}
          </g>
        );
      })}
      {L.paths && doc.paths.map((p) => {
        const w = p.kind === "river" ? p.width * 4 : p.width * 2.5;
        return (
          <g key={p.id} data-kind="path" data-id={p.id} className={`ocm-path ${selected === p.id ? "sel" : ""}`}>
            <path d={outline(p.points, false, doc.smooth || p.kind === "river")} fill="none" stroke="transparent" strokeWidth={Math.max(w, 24)} />
            <path d={outline(p.points, false, doc.smooth || p.kind === "river")} fill="none" stroke={p.color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round"
              strokeDasharray={p.style === "dashed" ? `${w * 2.2} ${w * 1.6}` : undefined} />
          </g>
        );
      })}
      {L.labels && doc.labels.map((l) => (
        <text key={l.id} data-kind="label" data-id={l.id} className={`ocm-label ${selected === l.id ? "sel" : ""}`} x={sx(l.x)} y={sy(l.y)} textAnchor="middle" fontSize={12 + l.size * 8}
          fontWeight="800" fill={l.color} stroke={look.bg} strokeWidth="5" paintOrder="stroke" fontFamily="Georgia, serif">{l.text}</text>
      ))}
      {L.pins && places.map((p) => {
        const pl = pinLook(p);
        const s = PIN_SIZE[pl.size];
        const x = sx(p.x ?? 50), y = sy(p.y ?? 50);
        return (
          <g key={p.id} data-kind="pin" data-id={String(p.id)} className={`ocm-pin ${selected === `pin-${p.id}` ? "sel" : ""}`} transform={`translate(${x} ${y})`}>
            <path d={`M0 0 C ${-s * 0.35} ${-s * 0.55} ${-s * 0.75} ${-s * 0.9} ${-s * 0.75} ${-s * 1.3} A ${s * 0.75} ${s * 0.75} 0 1 1 ${s * 0.75} ${-s * 1.3} C ${s * 0.75} ${-s * 0.9} ${s * 0.35} ${-s * 0.55} 0 0 Z`}
              fill={pl.color} stroke="#2A170C" strokeWidth="2" />
            <path d={PIN_GLYPHS[pl.icon]} fill="#fff" transform={`translate(${-s * 0.45} ${-s * 1.75}) scale(${(s * 0.9) / 24})`} />
            <text y={s * 0.62 + 4} textAnchor="middle" fontSize={13 + pl.size * 2} fontWeight="800" fill={look.ink} stroke={look.bg} strokeWidth="4" paintOrder="stroke" fontFamily="system-ui, sans-serif">{p.name}</text>
          </g>
        );
      })}
      {doc.decor.compass && <Compass ink={look.ink} />}
      {doc.decor.scale && (
        <g transform={`translate(40 ${MAP_H - 46})`} aria-hidden>
          <rect width="160" height="10" fill="none" stroke={look.ink} strokeWidth="2" />
          <rect width="40" height="10" fill={look.ink} /><rect x="80" width="40" height="10" fill={look.ink} />
          <text y="-8" fontSize="15" fontWeight="800" fill={look.ink} fontFamily="system-ui, sans-serif">{doc.decor.scaleText || "a day's walk"}</text>
        </g>
      )}
      {doc.decor.cartouche && title && (
        <g transform="translate(30 26)">
          <rect width={Math.min(420, 60 + title.length * 15)} height="56" rx="10" fill={look.bg} stroke={look.ink} strokeWidth="2.5" opacity="0.94" />
          <text x={Math.min(420, 60 + title.length * 15) / 2} y="37" textAnchor="middle" fontSize="26" fontWeight="600" fill={look.ink} fontFamily="Georgia, serif">{title}</text>
        </g>
      )}
      <text x={MAP_W - 14} y={MAP_H - 12} textAnchor="end" fontSize="13" fontWeight="800" fill={look.ink} opacity="0.55" fontFamily="system-ui, sans-serif">made in Kith</text>
      {overlay}
    </svg>
  );
}

/** The SVG of a map on its own (the whole map, without the editor's marks), ready to download. */
export function mapSvgText(svg: SVGSVGElement): string {
  const c = svg.cloneNode(true) as SVGSVGElement;
  c.setAttribute("viewBox", `0 0 ${MAP_W} ${MAP_H}`);
  c.setAttribute("width", String(MAP_W));
  c.setAttribute("height", String(MAP_H));
  for (const el of c.querySelectorAll("[data-ed]")) el.remove();
  for (const el of c.querySelectorAll(".sel")) el.classList.remove("sel");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(c)}`;
}
async function mapPng(svg: SVGSVGElement): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([mapSvgText(svg)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("no picture")); img.src = url; });
    const cv = document.createElement("canvas");
    cv.width = MAP_W * 2; cv.height = MAP_H * 2;
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, "image/png"));
    if (!blob) throw new Error("no picture");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

/** A world's first map, for printing with a character sheet. */
export function PrintMap({ worldId }: { worldId: number }) {
  const [d, setD] = useState<{ maps: OcMap[]; entries: WorldEntry[] } | null>(null);
  useEffect(() => { void api<{ maps: OcMap[]; entries: WorldEntry[] }>(`/api/oc/worlds/${worldId}`).then(setD).catch(() => undefined); }, [worldId]);
  const m = d?.maps[0];
  if (!d || !m) return null;
  const places = d.entries.filter((e) => e.kind === "place" && (!e.mapId || !d.maps.some((x) => x.id === e.mapId) || e.mapId === m.id)) as Place[];
  return <MapArt doc={fullDoc(m.doc)} name={m.name} places={places} uid={`print${m.id}`} />;
}

// ── The editor ───────────────────────────────────────────────────────────────────────────────

type Tool = "move" | "paint" | "region" | "path" | "pin" | "label";
const TOOLS: [Tool, string, Parameters<typeof Icon>[0]["name"]][] = [
  ["move", "Move", "arrow"], ["paint", "Paint", "brush"], ["region", "Region", "landmark"], ["path", "Path", "map"], ["pin", "Place", "pin"], ["label", "Label", "pencil"],
];
type Step = { kind: "doc"; before: MapDoc; after: MapDoc } | { kind: "pin"; id: number; before: MapPoint; after: MapPoint };

/** One sheet of options at the bottom (phones) or the side (wider screens). */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="ocm-sheet" role="group" aria-label={title}>
      <div className="spread"><b>{title}</b><button className="x" aria-label="Close" onClick={onClose}><Icon name="close" size={16} /></button></div>
      {children}
    </div>
  );
}
function Swatches({ colours, value, onPick, label }: { colours: string[]; value: string; onPick: (c: string) => void; label: string }) {
  return (
    <div className="ocm-swatches" role="radiogroup" aria-label={label}>
      {colours.map((c) => <button key={c} role="radio" aria-checked={value.toLowerCase() === c.toLowerCase()} aria-label={c} className="ocm-sw" style={{ background: c }} onClick={() => onPick(c)} />)}
      <input type="color" aria-label={`${label}: any colour`} value={value} onChange={(e) => onPick(e.target.value.toUpperCase())} />
    </div>
  );
}

export function MapEditor({ worldId, maps, places, events, characters, onChanged, openCharacter }: {
  worldId: number; maps: OcMap[]; places: WorldEntry[]; events: WorldEntry[]; characters: Character[]; onChanged: () => void; openCharacter: (id: number) => void;
}) {
  const [mapId, setMapId] = useState<number | null>(maps[0]?.id ?? null);
  const map = maps.find((m) => m.id === mapId) ?? maps[0];
  useEffect(() => { if (!maps.some((m) => m.id === mapId)) setMapId(maps[0]?.id ?? null); }, [maps, mapId]);
  const [doc, setDocRaw] = useState<MapDoc>(() => fullDoc(map?.doc));
  const [name, setName] = useState(map?.name ?? "");
  const [past, setPast] = useState<Step[]>([]);
  const [future, setFuture] = useState<Step[]>([]);
  const [tool, setTool] = useState<Tool>("move");
  const [brush, setBrush] = useState<{ letter: TerrainLetter; size: number }>({ letter: "l", size: 2 });
  const [view, setView] = useState<View>(FULL);
  const [draft, setDraft] = useState<MapPoint[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<"tools" | "style" | "layers" | "map" | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [moved, setMoved] = useState<Record<number, MapPoint>>({});
  const svg = useRef<SVGSVGElement>(null);
  const savedDoc = useRef<string>(JSON.stringify(fullDoc(map?.doc)));

  // Another map picked (or this one reloaded from the server): start from what's saved.
  useEffect(() => {
    const d = fullDoc(map?.doc);
    setDocRaw(d); setName(map?.name ?? ""); setPast([]); setFuture([]); setDraft([]); setSelected(null); setView(FULL);
    savedDoc.current = JSON.stringify(d);
  }, [map?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The places on this map: those pinned to it, and (on the first map) those not pinned to any.
  const first = maps[0]?.id;
  const shown = useMemo(() => places
    .filter((p) => (p.mapId && maps.some((m) => m.id === p.mapId) ? p.mapId : first) === map?.id)
    .map((p) => (moved[p.id] ? { ...p, x: moved[p.id][0], y: moved[p.id][1] } : p)) as Place[], [places, map?.id, first, maps, moved]);

  // Saving: a moment after the last change, the whole map (the server checks every word). It's
  // also saved straight away with the Save button, when she leaves the map or the page, switches
  // map, or the app goes into the background, so nothing she drew is ever left behind.
  const docRef = useRef(doc); docRef.current = doc;
  const mapRef = useRef(map); mapRef.current = map;
  const dirty = JSON.stringify(doc) !== savedDoc.current;
  const saveNow = useCallback(async () => {
    const m = mapRef.current, d = docRef.current, now = JSON.stringify(d);
    if (!m || now === savedDoc.current) return;
    if (docBytes(d) > MAP_LIMITS.bytes) { setErr("This map is too full to save: take something away (Undo helps)."); return; }
    setStatus("Saving…");
    try {
      await api(`/api/oc/maps/${m.id}`, { method: "PUT", body: { doc: d } });
      // New regions or paths since the last save: for the companion's little comments (counts only).
      const was = JSON.parse(savedDoc.current) as MapDoc;
      if (d.regions.length > was.regions.length) reportRemark("map", { kind: "map.region", worldId, mapId: m.id });
      if (d.paths.length > was.paths.length) reportRemark("map", { kind: "map.path", worldId, mapId: m.id });
      savedDoc.current = now; setStatus("Saved"); setErr("");
    } catch (e) { setStatus(""); setErr(`Not saved: ${(e as Error).message}`); }
  }, [worldId]);
  // Leaving in a hurry (closing the map or the tab, the phone locking): send it anyway.
  // `mapId`: the map this drawing belongs to (when switching maps, the one being left).
  const flush = useCallback((mapId?: number) => {
    const id = mapId ?? mapRef.current?.id, d = docRef.current, now = JSON.stringify(d);
    if (!id || now === savedDoc.current || docBytes(d) > MAP_LIMITS.bytes) return;
    apiKeepalive(`/api/oc/maps/${id}`, "PUT", { doc: d });
    savedDoc.current = now;
  }, []);
  useEffect(() => {
    if (!map) return;
    if (JSON.stringify(doc) === savedDoc.current) return;
    if (docBytes(doc) > MAP_LIMITS.bytes) { setErr("This map is too full to save: take something away (Undo helps)."); return; }
    setStatus("Not saved yet");
    const t = setTimeout(() => { void saveNow(); }, 600);
    return () => clearTimeout(t);
  }, [doc, map, saveNow]);
  useEffect(() => {
    const id = map?.id;
    const hidden = () => { if (document.visibilityState === "hidden") flush(id); };
    const gone = () => flush(id);
    const warn = (e: BeforeUnloadEvent) => { if (JSON.stringify(docRef.current) !== savedDoc.current) { flush(id); e.preventDefault(); } };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", gone);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", gone);
      window.removeEventListener("beforeunload", warn);
      flush(id); // the map is closing (another tab of the world, back to the worlds, another screen)
    };
  }, [flush, map?.id]);

  const commit = useCallback((next: MapDoc, before: MapDoc = doc) => {
    if (JSON.stringify(next) === JSON.stringify(before)) { setDocRaw(next); return; }
    setPast((p) => [...p.slice(-60), { kind: "doc", before, after: next }]); setFuture([]); setDocRaw(next);
  }, [doc]);
  const movePin = async (id: number, to: MapPoint) => {
    try { await api(`/api/oc/world/${id}`, { method: "PUT", body: { x: to[0], y: to[1] } }); onChanged(); }
    catch (e) { setErr((e as Error).message); }
  };
  const apply = (s: Step, dir: "undo" | "redo") => {
    if (s.kind === "doc") setDocRaw(dir === "undo" ? s.before : s.after);
    else { const at = dir === "undo" ? s.before : s.after; setMoved((m) => ({ ...m, [s.id]: at })); void movePin(s.id, at); }
  };
  const undo = () => { const s = past.at(-1); if (!s) return; setPast(past.slice(0, -1)); setFuture([s, ...future]); apply(s, "undo"); };
  const redo = () => { const s = future[0]; if (!s) return; setFuture(future.slice(1)); setPast([...past, s]); apply(s, "redo"); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || (e.target as HTMLElement)?.closest("input, textarea")) return;
      if (e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  // ── Pointers: one finger draws, moves or pans (by tool); two pinch to zoom ─────────────────
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: "pan"; start: { x: number; y: number }; view: View; moved: boolean; target: Element | null }
    | { kind: "pinch"; dist: number; mid: { x: number; y: number }; view: View }
    | { kind: "paint"; before: MapDoc; last: MapPoint }
    | { kind: "pin"; id: number; from: MapPoint; start: { x: number; y: number }; moved: boolean }
    | { kind: "tap"; start: { x: number; y: number } }
    | null
  >(null);
  const toMap = (cx: number, cy: number, v = view): MapPoint => {
    const b = svg.current!.getBoundingClientRect();
    const x = v.x + ((cx - b.left) / b.width) * v.w, y = v.y + ((cy - b.top) / b.height) * v.w * 0.7;
    return [Math.min(100, Math.max(0, (x / MAP_W) * 100)), Math.min(100, Math.max(0, (y / MAP_H) * 100))];
  };
  const clampView = (v: View): View => {
    const w = Math.min(MAP_W, Math.max(220, v.w));
    return { w, x: Math.min(MAP_W - w * 0.5, Math.max(-w * 0.5, v.x)), y: Math.min(MAP_H - w * 0.35, Math.max(-w * 0.35, v.y)) };
  };
  const zoomAt = (cx: number, cy: number, f: number, v = view) => {
    const [mx, my] = toMap(cx, cy, v);
    const w = Math.min(MAP_W, Math.max(220, v.w / f));
    const px = (mx / 100) * MAP_W, py = (my / 100) * MAP_H;
    return clampView({ w, x: px - ((px - v.x) / v.w) * w, y: py - ((py - v.y) / (v.w * 0.7)) * w * 0.7 });
  };
  const doPaint = (from: MapPoint, to: MapPoint) => {
    setDocRaw((d) => {
      const t = d.terrain ?? blankTerrain();
      const next = paintStroke(t, from, to, brush.size, brush.letter);
      return next === d.terrain ? d : { ...d, terrain: next };
    });
  };
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // A second finger: whatever the first was doing stops, and the map zooms.
      if (gesture.current?.kind === "paint") commit(doc, gesture.current.before);
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view };
      return;
    }
    if (pointers.current.size > 2) return;
    const target = (e.target as Element).closest("[data-kind]");
    const start = { x: e.clientX, y: e.clientY };
    if (tool === "move") {
      if (target?.getAttribute("data-kind") === "pin") {
        const id = Number(target.getAttribute("data-id"));
        const p = shown.find((x) => x.id === id);
        gesture.current = { kind: "pin", id, from: [p?.x ?? 50, p?.y ?? 50], start, moved: false };
      } else gesture.current = { kind: "pan", start, view, moved: false, target };
    } else if (tool === "paint") {
      const at = toMap(e.clientX, e.clientY);
      gesture.current = { kind: "paint", before: doc, last: at };
      doPaint(at, at);
    } else gesture.current = { kind: "tap", start };
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = zoomAt(g.mid.x, g.mid.y, dist / Math.max(1, g.dist), g.view);
      const bx = svg.current!.getBoundingClientRect();
      setView(clampView({ ...z, x: z.x - ((mid.x - g.mid.x) / bx.width) * z.w, y: z.y - ((mid.y - g.mid.y) / bx.height) * z.w * 0.7 }));
    } else if (g.kind === "pan") {
      const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
      if (Math.hypot(dx, dy) > 6) g.moved = true;
      if (g.moved && g.view.w < MAP_W) {
        const b = svg.current!.getBoundingClientRect();
        setView(clampView({ ...g.view, x: g.view.x - (dx / b.width) * g.view.w, y: g.view.y - (dy / b.height) * g.view.w * 0.7 }));
      }
    } else if (g.kind === "paint") {
      const at = toMap(e.clientX, e.clientY);
      doPaint(g.last, at);
      g.last = at;
    } else if (g.kind === "pin") {
      if (Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) > 6) g.moved = true;
      if (g.moved) { const [x, y] = toMap(e.clientX, e.clientY); setMoved((m) => ({ ...m, [g.id]: [snap(x, doc.snap), snap(y, doc.snap)] })); }
    }
  };
  const up = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) { if (g?.kind === "pinch") gesture.current = null; return; }
    gesture.current = null;
    if (!g || e.type === "pointercancel") return;
    if (g.kind === "paint") { commit(doc, g.before); return; }
    if (g.kind === "pin") {
      if (!g.moved) { setSelected(`pin-${g.id}`); return; }
      const to = moved[g.id];
      if (to) { setPast((p) => [...p, { kind: "pin", id: g.id, before: g.from, after: to }]); setFuture([]); void movePin(g.id, to); }
      return;
    }
    if (g.kind === "pan") {
      if (g.moved) return;
      const kind = g.target?.getAttribute("data-kind");
      setSelected(kind && kind !== "pin" ? g.target!.getAttribute("data-id") : null);
      return;
    }
    if (g.kind !== "tap" || Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) > 10) return;
    const [x, y] = toMap(e.clientX, e.clientY).map((v) => snap(v, doc.snap)) as MapPoint;
    if (tool === "region" || tool === "path") {
      // A path tapped onto a place starts or ends exactly at its pin.
      const near = tool === "path" ? shown.find((p) => Math.hypot((p.x ?? 0) - x, ((p.y ?? 0) - y) * 0.7) < 3) : undefined;
      if (draft.length < MAP_LIMITS.points) setDraft([...draft, near ? [near.x ?? x, near.y ?? y] : [x, y]]);
    } else if (tool === "pin") {
      setEdit({ kind: "place", name: "", note: "", when: "", x, y, mapId: map?.id === first ? undefined : map?.id });
    } else if (tool === "label") {
      if (doc.labels.length >= MAP_LIMITS.labels) { setErr(`A map can have up to ${MAP_LIMITS.labels} labels.`); return; }
      const id = newId();
      commit({ ...doc, labels: [...doc.labels, { id, text: "New label", x, y, size: 2, color: STYLES[doc.style].ink }] });
      setSelected(id);
    }
  };
  const wheel = (e: React.WheelEvent<SVGSVGElement>) => { if (e.ctrlKey || Math.abs(e.deltaY) > 0) setView(zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15)); };

  // A region or path she was drawing is kept (finished) when she picks another tool, rather than lost.
  const finishDraft = (as: Tool = tool) => {
    if (as === "region" && draft.length >= 3) {
      if (doc.regions.length >= MAP_LIMITS.regions) { setErr(`A map can have up to ${MAP_LIMITS.regions} regions.`); return; }
      const id = newId();
      commit({ ...doc, regions: [...doc.regions, { id, name: "", color: AREA_COLOURS[doc.regions.length % AREA_COLOURS.length], points: draft }] });
      setSelected(id); if (as === tool) setTool("move");
    }
    if (as === "path" && draft.length >= 2) {
      if (doc.paths.length >= MAP_LIMITS.paths) { setErr(`A map can have up to ${MAP_LIMITS.paths} paths.`); return; }
      const id = newId();
      const at = (pt: MapPoint) => shown.find((p) => p.x === pt[0] && p.y === pt[1])?.id;
      commit({ ...doc, paths: [...doc.paths, { id, name: "", kind: "road", style: "solid", color: "#8A6A4F", width: 2, points: draft, from: at(draft[0]), to: at(draft.at(-1)!) }] });
      setSelected(id); if (as === tool) setTool("move");
    }
    setDraft([]);
  };
  const lastTool = useRef(tool);
  useEffect(() => {
    const was = lastTool.current; lastTool.current = tool;
    if (was !== tool && draft.length) finishDraft(was);
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── What's selected ────────────────────────────────────────────────────────────────────
  const region = doc.regions.find((r) => r.id === selected);
  const path = doc.paths.find((p) => p.id === selected);
  const lbl = doc.labels.find((l) => l.id === selected);
  const pinId = selected?.startsWith("pin-") ? Number(selected.slice(4)) : null;
  const place = pinId ? places.find((p) => p.id === pinId) : undefined;
  const change = <K extends "regions" | "paths" | "labels">(k: K, id: string, patch: Partial<MapDoc[K][number]>) =>
    commit({ ...doc, [k]: (doc[k] as { id: string }[]).map((x) => (x.id === id ? { ...x, ...patch } : x)) } as MapDoc);
  const remove = (k: "regions" | "paths" | "labels", id: string) => { commit({ ...doc, [k]: (doc[k] as { id: string }[]).filter((x) => x.id !== id) } as MapDoc); setSelected(null); };
  const setPin = action(async (patch: Partial<NonNullable<WorldEntry["pin"]>> & { mapId?: number | null }) => {
    if (!place) return;
    const { mapId: m, ...look } = patch;
    await api(`/api/oc/world/${place.id}`, { method: "PUT", body: { ...(Object.keys(look).length ? { pin: { ...pinLook(place), ...look } } : {}), ...(m !== undefined ? { mapId: m } : {}) } });
    onChanged();
  }, "change that pin");

  // ── Maps: new, rename, delete; downloads ──────────────────────────────────────────────────
  const newMap = action(async () => {
    const n = prompt("What's this map called? (The kingdom, The school, Underground…)")?.trim();
    if (!n) return;
    const m = await api<OcMap>(`/api/oc/worlds/${worldId}/maps`, { body: { name: n.slice(0, 40), doc: { style: doc.style } } });
    onChanged(); setMapId(m.id);
  }, "make that map");
  const rename = action(async () => {
    if (!map) return;
    await api(`/api/oc/maps/${map.id}`, { method: "PUT", body: { name: name.trim() } });
    onChanged(); setStatus("Saved");
    if (name.trim() !== map.name) reportRemark("map", { kind: "map.renamed", worldId, mapId: map.id });
  }, "rename the map");
  const delMap = action(async () => {
    if (!map || !confirm(`Delete the map “${map.name}”? Its places stay in the world (they move to the first map).`)) return;
    await api(`/api/oc/maps/${map.id}`, { method: "DELETE" });
    onChanged();
  }, "delete the map");
  const download = async (kind: "png" | "svg") => {
    if (!svg.current) return;
    try {
      const file = fileName(doc.decor.title || name, "map", "map", kind);
      if (kind === "svg") saveBlob(new Blob([mapSvgText(svg.current)], { type: "image/svg+xml" }), file);
      else saveBlob(await mapPng(svg.current), file);
    } catch { setErr("Couldn’t make the picture here."); }
  };

  if (!map) return <span className="small">This world has no map yet.</span>;
  const look = STYLES[doc.style];
  const linkedEvents = place ? events.filter((e) => e.placeId === place.id) : [];
  const linkedChars = place ? (place.characterIds ?? []).map((id) => characters.find((c) => c.id === id)).filter((c): c is Character => !!c) : [];
  const overlay = (
    <g data-ed pointerEvents="none">
      {doc.snap && view.w < MAP_W + 1 && <g opacity="0.25">{Array.from({ length: 41 }, (_, i) => <g key={i} stroke={look.ink} strokeWidth="0.8"><line x1={i * 25} y1="0" x2={i * 25} y2={MAP_H} /><line x1="0" y1={(i * 17.5)} x2={MAP_W} y2={i * 17.5} /></g>)}</g>}
      {draft.length > 0 && <path d={outline(draft, tool === "region" && draft.length > 2, false)} fill={tool === "region" ? "rgba(231,180,238,0.25)" : "none"} stroke="#E7B4EE" strokeWidth="4" strokeDasharray="10 6" />}
      {draft.map(([x, y], i) => <circle key={i} cx={sx(x)} cy={sy(y)} r={7} fill="#fff" stroke="#9C6ADE" strokeWidth="3" />)}
    </g>
  );

  return (
    <div className="ocm">
      <div className="ocm-maps" role="tablist" aria-label="This world's maps">
        {maps.map((m) => <button key={m.id} role="tab" aria-selected={m.id === map.id} className={`chip ${m.id === map.id ? "on" : ""}`} onClick={() => setMapId(m.id)}>{m.name}</button>)}
        {maps.length < MAP_LIMITS.maps && <button className="chip" onClick={newMap}><IL i="plus">New map</IL></button>}
      </div>
      <div className="ocm-layout">
        <div className={`ocm-stage tool-${tool}`}>
          <MapArt doc={doc} name={name} places={shown} uid={`m${map.id}`} view={view} svgRef={svg} selected={selected} overlay={overlay}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onWheel={wheel} />
          <div className="ocm-float">
            <button className="ocm-fab" aria-label="Zoom in" onClick={() => setView((v) => clampView({ w: v.w / 1.3, x: v.x + v.w * 0.115, y: v.y + v.w * 0.7 * 0.115 }))}>+</button>
            <button className="ocm-fab" aria-label="Zoom out" onClick={() => setView((v) => clampView({ w: v.w * 1.3, x: v.x - v.w * 0.15, y: v.y - v.w * 0.7 * 0.15 }))}>−</button>
            {view.w < MAP_W && <button className="ocm-fab" aria-label="Show the whole map" onClick={() => setView(FULL)}><Icon name="expand" size={16} /></button>}
          </div>
          <div className="ocm-save" role="status">
            {err && err.startsWith("Not saved")
              ? <><span className="ocm-save-bad">Couldn’t save</span><button className="btn small" onClick={() => void saveNow()}>Try again</button></>
              : dirty
                ? <><span>{status || "Not saved yet"}</span><button className="btn small" onClick={() => void saveNow()}>Save</button></>
                : <span className="ocm-save-ok"><Icon name="check" size={14} /> {status === "Saved" ? "Saved" : "All saved"}</span>}
          </div>
        </div>

        <aside className="ocm-palette" aria-label="Map tools">
          <div className="ocm-toolrow" role="toolbar" aria-label="Tools">
            {TOOLS.map(([k, l, ic]) => (
              <button key={k} className={`ocm-tool ${tool === k ? "on" : ""}`} aria-pressed={tool === k} onClick={() => { setTool(k); setPanel(k === "paint" ? "tools" : panel === "tools" ? null : panel); }}>
                <Icon name={ic} size={18} /><span>{l}</span>
              </button>
            ))}
            <span className="ocm-sep" aria-hidden />
            <button className="ocm-tool" aria-label="Undo" disabled={!past.length} onClick={undo}><Icon name="back" size={18} /><span>Undo</span></button>
            <button className="ocm-tool" aria-label="Redo" disabled={!future.length} onClick={redo}><span className="ocm-flip"><Icon name="back" size={18} /></span><span>Redo</span></button>
          </div>
          <div className="ocm-toolrow small-row">
            <button className={`chip ${panel === "style" ? "on" : ""}`} onClick={() => setPanel(panel === "style" ? null : "style")}>Style</button>
            <button className={`chip ${panel === "layers" ? "on" : ""}`} onClick={() => setPanel(panel === "layers" ? null : "layers")}>Layers</button>
            <button className={`chip ${panel === "map" ? "on" : ""}`} onClick={() => setPanel(panel === "map" ? null : "map")}>Map & download</button>
            <label className="mk-toggle"><input type="checkbox" checked={doc.snap} onChange={(e) => commit({ ...doc, snap: e.target.checked })} /> Snap</label>
          </div>

          {(tool === "region" || tool === "path") && (
            <div className="ocm-hint">
              <span className="small">{tool === "region" ? "Tap round the edge of the area, then Finish." : "Tap along the way (tap a place to start or end there), then Finish."} {draft.length ? `${draft.length} points.` : ""}</span>
              <div className="row"><button className="btn primary small" disabled={draft.length < (tool === "region" ? 3 : 2)} onClick={() => finishDraft()}>Finish</button>{draft.length > 0 && <button className="btn ghost small" onClick={() => setDraft(draft.slice(0, -1))}>Back one</button>}</div>
            </div>
          )}
          {tool === "pin" && <span className="small ocm-hint">Tap the map to put a new place there.</span>}
          {tool === "label" && <span className="small ocm-hint">Tap the map to add a label, then write it.</span>}
          {tool === "move" && !selected && <span className="small ocm-hint">Drag a pin to move it; tap anything to change it. Pinch or scroll to zoom.</span>}

          {tool === "paint" && panel === "tools" && (
            <Sheet title="Paint terrain" onClose={() => setPanel(null)}>
              <div className="ocm-terrains" role="radiogroup" aria-label="Terrain">
                {(Object.keys(TERRAIN_NAMES) as Exclude<TerrainLetter, ".">[]).map((k) => (
                  <button key={k} role="radio" aria-checked={brush.letter === k} className={`ocm-terr ${brush.letter === k ? "on" : ""}`} onClick={() => setBrush({ ...brush, letter: k })}>
                    <i style={{ background: look.terrain[k] }} />{TERRAIN_NAMES[k]}
                  </button>
                ))}
                <button role="radio" aria-checked={brush.letter === "."} className={`ocm-terr ${brush.letter === "." ? "on" : ""}`} onClick={() => setBrush({ ...brush, letter: "." })}><i className="erase" />Rubber</button>
              </div>
              <label className="field">BRUSH SIZE<input type="range" min={1} max={5} step={0.5} value={brush.size} onChange={(e) => setBrush({ ...brush, size: Number(e.target.value) })} /></label>
              <label className="mk-toggle"><input type="checkbox" checked={doc.smooth} onChange={(e) => commit({ ...doc, smooth: e.target.checked })} /> Smooth coastlines</label>
              {painted(doc.terrain) && <button className="btn ghost small" onClick={() => commit({ ...doc, terrain: undefined })}>Clear all terrain</button>}
            </Sheet>
          )}
          {panel === "style" && (
            <Sheet title="Background" onClose={() => setPanel(null)}>
              <div className="ocm-styles" role="radiogroup" aria-label="Background style">
                {MAP_STYLES.map((s) => (
                  <button key={s} role="radio" aria-checked={doc.style === s} className={`ocm-style ${doc.style === s ? "on" : ""}`} onClick={() => commit({ ...doc, style: s })}>
                    <i style={{ background: `linear-gradient(135deg, ${STYLES[s].bg} 55%, ${STYLES[s].terrain.l} 55%)` }} />{STYLES[s].name}
                  </button>
                ))}
              </div>
            </Sheet>
          )}
          {panel === "layers" && (
            <Sheet title="Layers and extras" onClose={() => setPanel(null)}>
              <div className="ocm-checks">
                {(["terrain", "regions", "paths", "pins", "labels"] as const).map((k) => (
                  <label key={k} className="mk-toggle"><input type="checkbox" checked={doc.layers[k]} onChange={(e) => commit({ ...doc, layers: { ...doc.layers, [k]: e.target.checked } })} /> {k[0].toUpperCase() + k.slice(1)}</label>
                ))}
              </div>
              <div className="ocm-checks">
                <label className="mk-toggle"><input type="checkbox" checked={doc.decor.compass} onChange={(e) => commit({ ...doc, decor: { ...doc.decor, compass: e.target.checked } })} /> Compass rose</label>
                <label className="mk-toggle"><input type="checkbox" checked={doc.decor.scale} onChange={(e) => commit({ ...doc, decor: { ...doc.decor, scale: e.target.checked } })} /> Scale</label>
                <label className="mk-toggle"><input type="checkbox" checked={doc.decor.cartouche} onChange={(e) => commit({ ...doc, decor: { ...doc.decor, cartouche: e.target.checked } })} /> Title</label>
              </div>
              <label className="field">TITLE ON THE MAP<input className="input" maxLength={40} value={doc.decor.title} placeholder={name} onChange={(e) => setDocRaw({ ...doc, decor: { ...doc.decor, title: e.target.value } })} onBlur={() => commit(doc, JSON.parse(savedDoc.current))} /></label>
              {doc.decor.scale && <label className="field">SCALE SAYS<input className="input" maxLength={20} value={doc.decor.scaleText} placeholder="a day's walk" onChange={(e) => setDocRaw({ ...doc, decor: { ...doc.decor, scaleText: e.target.value } })} /></label>}
            </Sheet>
          )}
          {panel === "map" && (
            <Sheet title="This map" onClose={() => setPanel(null)}>
              <label className="field">NAME<input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn ghost small" disabled={!name.trim() || name === map.name} onClick={rename}>Rename</button>
                {maps.length > 1 && <button className="btn ghost small" onClick={delMap}><IL i="trash">Delete map</IL></button>}
              </div>
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn ghost small" onClick={() => void download("png")}>Download PNG</button>
                <button className="btn ghost small" onClick={() => void download("svg")}>Download SVG</button>
              </div>
              <span className="small">Downloads stay on this device and carry a small “made in Kith”. To print it with a character, use Print on their sheet.</span>
            </Sheet>
          )}

          {region && (
            <Sheet title="Region" onClose={() => setSelected(null)}>
              <label className="field">NAME<input className="input" maxLength={40} value={region.name} placeholder="The Northern Kingdom" onChange={(e) => change("regions", region.id, { name: e.target.value })} /></label>
              <Swatches colours={AREA_COLOURS} value={region.color} label="Fill colour" onPick={(c) => change("regions", region.id, { color: c })} />
              <button className="btn ghost small" onClick={() => remove("regions", region.id)}><IL i="trash">Remove region</IL></button>
            </Sheet>
          )}
          {path && (
            <Sheet title="Path" onClose={() => setSelected(null)}>
              <label className="field">NAME<input className="input" maxLength={40} value={path.name} placeholder="The Old Road" onChange={(e) => change("paths", path.id, { name: e.target.value })} /></label>
              <div className="chips" role="radiogroup" aria-label="Kind">{(["road", "river", "route"] as const).map((k) => <button key={k} role="radio" aria-checked={path.kind === k} className={`chip ${path.kind === k ? "on" : ""}`} onClick={() => change("paths", path.id, { kind: k, ...(k === "river" ? { color: "#5FA3D6" } : {}), ...(k === "route" ? { style: "dashed" } : {}) })}>{k}</button>)}</div>
              <div className="chips" role="radiogroup" aria-label="Line">{(["solid", "dashed"] as const).map((k) => <button key={k} role="radio" aria-checked={path.style === k} className={`chip ${path.style === k ? "on" : ""}`} onClick={() => change("paths", path.id, { style: k })}>{k}</button>)}</div>
              <label className="field">WIDTH<input type="range" min={1} max={4} value={path.width} onChange={(e) => change("paths", path.id, { width: Number(e.target.value) })} /></label>
              <Swatches colours={["#8A6A4F", "#5FA3D6", "#E2557A", "#2A2A33", "#F7A055", "#3FAE8C"]} value={path.color} label="Colour" onPick={(c) => change("paths", path.id, { color: c })} />
              <button className="btn ghost small" onClick={() => remove("paths", path.id)}><IL i="trash">Remove path</IL></button>
            </Sheet>
          )}
          {lbl && (
            <Sheet title="Label" onClose={() => setSelected(null)}>
              <label className="field">TEXT<input className="input" maxLength={60} value={lbl.text} autoFocus onChange={(e) => change("labels", lbl.id, { text: e.target.value || " " })} /></label>
              <label className="field">SIZE<input type="range" min={1} max={4} value={lbl.size} onChange={(e) => change("labels", lbl.id, { size: Number(e.target.value) })} /></label>
              <Swatches colours={[look.ink, "#E2557A", "#4F8FE0", "#3FAE8C", "#9C6ADE", "#FFFFFF"]} value={lbl.color} label="Colour" onPick={(c) => change("labels", lbl.id, { color: c })} />
              <button className="btn ghost small" onClick={() => remove("labels", lbl.id)}><IL i="trash">Remove label</IL></button>
            </Sheet>
          )}
          {place && (
            <Sheet title={place.name} onClose={() => setSelected(null)}>
              {place.note && <span className="ocm-note">{place.note}</span>}
              {linkedEvents.length > 0 && <div className="stack"><span className="mk-lbl">WHAT HAPPENS HERE</span><ul className="ocm-list">{linkedEvents.map((e) => <li key={e.id}><b>{e.when || "When?"}</b> {e.name}</li>)}</ul></div>}
              {linkedChars.length > 0 && <div className="stack"><span className="mk-lbl">WHO’S HERE</span><div className="chips">{linkedChars.map((c) => <button key={c.id} className="chip" onClick={() => openCharacter(c.id)}>{c.sheet.icon} {c.sheet.name}</button>)}</div></div>}
              <span className="mk-lbl">PIN</span>
              <div className="ocm-pins" role="radiogroup" aria-label="Pin">
                {PIN_ICONS.map((ic) => (
                  <button key={ic} role="radio" aria-checked={pinLook(place).icon === ic} aria-label={PIN_NAMES[ic]} title={PIN_NAMES[ic]} className={`ocm-pinbtn ${pinLook(place).icon === ic ? "on" : ""}`} onClick={() => setPin({ icon: ic as PinIcon })}>
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d={PIN_GLYPHS[ic]} fill="currentColor" /></svg>
                  </button>
                ))}
              </div>
              <Swatches colours={PIN_COLOURS} value={pinLook(place).color} label="Pin colour" onPick={(c) => setPin({ color: c })} />
              <div className="chips" role="radiogroup" aria-label="Pin size">{([1, 2, 3] as const).map((s) => <button key={s} role="radio" aria-checked={pinLook(place).size === s} className={`chip ${pinLook(place).size === s ? "on" : ""}`} onClick={() => setPin({ size: s })}>{["Small", "Medium", "Big"][s - 1]}</button>)}</div>
              {maps.length > 1 && (
                <label className="field">ON THE MAP
                  <select className="select" value={place.mapId ?? first} onChange={(e) => setPin({ mapId: Number(e.target.value) === first ? null : Number(e.target.value) })}>
                    {maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>
              )}
              <button className="btn ghost small" onClick={() => setEdit({ ...(place as Draft) })}><IL i="pencil">Name, note and who’s here</IL></button>
            </Sheet>
          )}
          {edit && (
            <EntryEditor key={`${edit.id ?? "new"}-${edit.x}-${edit.y}`} draft={edit} worldId={worldId} places={places} characters={characters}
              onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChanged(); }} />
          )}
          {err && <span className="small mk-err" role="alert">{err}</span>}
        </aside>
      </div>
    </div>
  );
}
