// The companion's little comment while she creates: a speech bubble that pops from its picture in
// the header (the hanging picture, or the small one once it's tucked up; on a phone page with no
// picture up there, it carries a tiny picture of its own). It never takes focus, never covers the
// composer or messages (it isn't shown in chat at all), and goes by itself after about 7 seconds
// (longer while it's hovered or focused). Tapping it opens chat to answer, if she wants to.

import { useCallback, useEffect, useRef, useState } from "react";
import type { Look } from "../api";
import { IDLE_MS, remarks, reportRemark, type Remark, type RemarkScreen } from "../lib/remarks";
import { playGesture } from "../pip3d/reactions";
import { CompanionPic } from "./CompanionPic";
import { Icon } from "./Icons";

export const SHOW_MS = 7000;
/** After the pointer or focus leaves, a little longer before it goes. */
export const LINGER_MS = 3000;

/** The remark showing now, shared by both headers (phone and computer): one subscription. */
export function useRemark(enabled: boolean): [Remark | null, () => void] {
  const [r, setR] = useState<Remark | null>(null);
  useEffect(() => {
    if (!enabled) { setR(null); return; }
    return remarks.subscribe((x) => {
      setR(x);
      // The picture's tiny reaction: a gesture on the live 3D picture (if it's showing), and a
      // bounce of the picture itself (theme.css: .remark-pop; none with reduced motion).
      if (x.gesture) playGesture(x.gesture);
      for (const el of document.querySelectorAll(".topbar .tb-dp")) {
        el.classList.remove("remark-pop");
        void (el as HTMLElement).offsetWidth;
        el.classList.add("remark-pop");
        setTimeout(() => el.classList.remove("remark-pop"), 900);
      }
    });
  }, [enabled]);
  return [r, useCallback(() => setR(null), [])];
}

/** Which pages report events (and so can get a remark), by path. */
export const REMARK_PAGES: Record<string, RemarkScreen> = {
  "/oc": "oc", "/my-pip": "pip", "/study": "study", "/art": "art", "/stories": "stories", "/languages": "languages",
};

/**
 * Idling: a few minutes on one of those pages with no tap, click or key (only that something
 * happened is noticed, never which key) counts as one "idle" event, once per visit.
 */
export function useIdleRemark(screen: RemarkScreen | undefined) {
  useEffect(() => {
    if (!screen) return;
    let t: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(t); t = setTimeout(() => { if (!document.hidden) reportRemark(screen, { kind: "idle" }); }, IDLE_MS); };
    const opts = { passive: true, capture: true } as const;
    addEventListener("pointerdown", arm, opts);
    addEventListener("keydown", arm, opts);
    arm();
    return () => { clearTimeout(t); removeEventListener("pointerdown", arm, opts); removeEventListener("keydown", arm, opts); };
  }, [screen]);
}

export function RemarkBubble({ remark, name, look, noPic, onClose, onAnswer }: {
  remark: Remark | null; name: string; look: Look; noPic?: boolean; onClose: () => void; onAnswer: (r: Remark) => void;
}) {
  const [held, setHeld] = useState(false);
  // The first time a remark shows it stays SHOW_MS; once hovered or focused, LINGER_MS after that ends.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!remark || held) return;
    const first = shown.current !== remark.id;
    shown.current = remark.id;
    const t = setTimeout(onClose, first ? SHOW_MS : LINGER_MS);
    return () => clearTimeout(t);
  }, [remark, held, onClose]);
  return (
    // Always in the page (empty when there's nothing), so screen readers hear it when it changes.
    <div className={`remark ${noPic ? "nopic" : ""} ${remark ? "on" : ""}`} aria-live="polite" aria-atomic="true"
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false); }}>
      {remark && (
        <div className="remark-b" key={remark.id}>
          {noPic && <span className="remark-pic" aria-hidden="true"><CompanionPic look={look} size={28} /></span>}
          <button type="button" className="remark-t" onClick={() => onAnswer(remark)} aria-label={`${name} says: ${remark.text} Tap to answer in chat.`}>
            <b>{name}</b>{remark.text}
          </button>
          <button type="button" className="remark-x" aria-label="Dismiss" onClick={onClose}><Icon name="close" size={14} /></button>
        </div>
      )}
    </div>
  );
}
