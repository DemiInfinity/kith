// My Pip: there's only one Pip, the friend she chats with. Make it in 3D (describe it, or pick the
// parts), see its moods, and save it: saving replaces the old look and makes the chat picture.

import { useEffect, useRef, useState } from "react";
import { api, type Me, type Profile } from "../api";
import { Avatar } from "../components/Avatar";
import { PICTURE_MOODS, pipPictureUrl, setPipPicture, usePipPicture } from "../components/CompanionPic";
import type { PipStage } from "../pip3d/engine";
import { DEFAULT_LOOK, normaliseLook, type Look } from "../pip3d/look";
import { ago, DescribePanel, fileName, MakerStage, MakerTabs, savePng, SnapMenu, useSay, useStill } from "../pip3d/Maker";
import { Builder } from "../pip3d/Builder";
import { action } from "../lib/action";
import { pipCard } from "../pip3d/pipCard";
import { useMusic } from "../lib/music";
import { lookParts, reportRemark } from "../lib/remarks";

type Tab = "look" | "chat";

const ROOM_KEY = "kith-pip-room";
/** Up to two comic panels from the desk, newest first, as pictures for the room's wall. */
async function wallPictures(): Promise<string[]> {
  try {
    const d = await api<{ items: { id: string; kind: string; updatedAt: number }[] }>("/api/desk");
    const panels = d.items.filter((i) => i.kind === "panel").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 2);
    const svgs = await Promise.all(panels.map((p) => api<{ content: string }>(`/api/desk/items/${encodeURIComponent(p.id)}`).then((r) => r.content).catch(() => "")));
    // shown as an image (an SVG in an <img> can't run anything)
    return svgs.filter((s) => s.startsWith("<svg")).map((s) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`);
  } catch { return []; }
}

export function MyPip({ me, onSaved, lowPower = false }: { me: Me; onSaved?: (p: Profile) => void; lowPower?: boolean }) {
  const [roomOn, setRoomOn] = useState(() => { try { return localStorage.getItem(ROOM_KEY) !== "off"; } catch { return true; } });
  const [pictures, setPictures] = useState<string[]>([]);
  useEffect(() => { if (roomOn) void wallPictures().then(setPictures); }, [roomOn]);
  const toggleRoom = () => setRoomOn((on) => { try { localStorage.setItem(ROOM_KEY, on ? "off" : "on"); } catch { /* fine */ } return !on; });
  const companion = me.profile.name;
  const [look, setLook] = useState<Look | null>(null);
  // before and after: the look as it was saved, and a look shown on the stage for a moment
  const [before, setBefore] = useState<Look | null>(null);
  const [peek, setPeek] = useState<Look | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>("look");
  const [still, setStill] = useStill();
  const [stage, setStage] = useState<PipStage | null>(null);
  const [say, setSay] = useSay();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [needsMoods, setNeedsMoods] = useState(false);
  const pic = usePipPicture();
  const music = useMusic().playing;

  useEffect(() => {
    api<{ look: Look | null; updated: number | null; picture: boolean; moods?: boolean }>("/api/pip/look")
      .then((r) => { const l = r.look ? { ...normaliseLook(r.look), name: companion } : { ...DEFAULT_LOOK, name: companion }; setLook(l); setBefore(l); setSavedAt(r.updated); setNeedsMoods(!!r.look && r.picture && !r.moods); })
      .catch(() => { setLook({ ...DEFAULT_LOOK, name: companion }); setBefore({ ...DEFAULT_LOOK, name: companion }); });
  }, [companion]);
  const change = (l: Look) => {
    // Which part changed (by category only), for the companion's little comments.
    for (const part of lookParts(look, l)) reportRemark("pip", { kind: "oc.look", part });
    setLook(l); setDirty(true);
  };

  // The chat picture, kept in step with the look while its tab is open.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (tab !== "chat" || !stage) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { try { setPreview(stage.snapshot("portrait", 160, false).toDataURL("image/png")); } catch { /* the saved one shows */ } }, 350);
    return () => clearTimeout(timer.current);
  }, [tab, stage, look]);

  // A Pip saved before the mood stills existed: make them once, quietly, with the saved look.
  const filling = useRef(false);
  useEffect(() => {
    if (!needsMoods || !stage || !look || dirty || filling.current) return;
    const t = setTimeout(() => {
      filling.current = true; setNeedsMoods(false);
      try {
        const picture = stage.snapshot("portrait", 256, false).toDataURL("image/png");
        const moods = stage.moodPictures(PICTURE_MOODS, 256);
        void api<{ updated: number; picture: boolean }>("/api/pip/look", { method: "PUT", body: { look, picture, moods } })
          .then((r) => { if (r.picture) setPipPicture(r.updated); }).catch(() => undefined);
      } catch { /* try again next time */ }
    }, 800);
    return () => clearTimeout(t);
  }, [needsMoods, stage, look, dirty]);

  const save = action(async () => {
    if (!look) return;
    setBusy(true);
    try {
      const picture = stage ? stage.snapshot("portrait", 256, false).toDataURL("image/png") : null;
      const moods = stage ? stage.moodPictures(PICTURE_MOODS, 256) : {};
      const r = await api<{ updated: number; picture: boolean; profile?: Profile }>("/api/pip/look", { method: "PUT", body: { look, picture, moods } });
      if (r.profile) onSaved?.(r.profile);
      setSavedAt(r.updated); setDirty(false); setBefore(look);
      if (r.picture) setPipPicture(r.updated);
      setSay(`Saved. This is me now!`);
    } finally {
      setBusy(false);
    }
  }, `save ${companion}`);

  if (!look) return <div className="screen" aria-busy="true"><span className="typing" aria-hidden><i /><i /><i /></span></div>;
  const status = dirty ? "Not saved yet" : savedAt ? `Saved · ${ago(savedAt)}` : "Not saved yet";
  const shown = preview || (pic !== null ? pipPictureUrl(pic) : "");
  const fallback = pic !== null ? <img src={pipPictureUrl(pic)} alt={`${companion}’s picture`} /> : <Avatar look={me.profile.look} size={180} variant="ring" />;

  return (
    <div className="screen maker-screen">
      <div className="mk-head"><h2 className="screen-title">My {companion}</h2><span className="hand">there’s only one {companion}: the friend you chat with. Make it look however you like.</span></div>
      <div className="maker">
        <MakerStage look={peek ?? look} still={still} onStage={setStage} music={music} title={look.name || companion} say={say} fallback={fallback}
          room={{ spec: roomOn ? { lowPower, pictures } : null, toggle: toggleRoom }} before={{ peek: (on) => setPeek(on && before ? before : null) }}

          menu={<SnapMenu stage={stage} name={look.name || companion} fallbackName="pip" cardLabel={`${companion} card`} card={stage ? () => pipCard(stage, stage.getLook(), look.name || companion) : undefined} />} />
        <section className="mk-panel" aria-label={`Make your ${companion}`}>
          <MakerTabs label="Maker sections" tab={tab} setTab={setTab} tabs={[["look", "Look"], ["chat", "Chat picture"]]} />
          <div className="mk-body" role="tabpanel">
            {tab === "look" && <Builder forWhat="pip" look={look} setLook={change} companion={companion} stage={stage} still={still} setStill={setStill}
              name={{ value: look.name, set: (v) => change({ ...look, name: v }) }} pronouns={me.profile.pronouns} owner="pip"
              describe={<DescribePanel forWhat="pip" look={look} setLook={change} say={setSay} companion={companion} />}
              save={{ label: `Save my ${companion}`, onSave: save, dirty, busy, status }} />}
            {tab === "chat" && (
              <div className="mk-pane">
                <h2>Chat picture</h2>
                <p className="mk-sub">Made from {companion}’s 3D look, so it always matches. It shows at the top of chat, in your profile panel and in {me.parentLabel}’s view once you save.</p>
                <div className="mk-chatmock">
                  {shown ? <img className="mk-dp" src={shown} alt={`${companion}’s chat picture`} /> : <Avatar look={me.profile.look} size={56} variant="side" />}
                  <div className="mk-bubble"><b>{companion}</b>Hiya! Ready when you are.</div>
                </div>
                {shown && (
                  <div className="mk-sizes">
                    {[96, 44, 28].map((s) => <img key={s} src={shown} alt="" width={s} height={s} />)}
                    <span className="small">profile · chat · small</span>
                  </div>
                )}
                <button className="btn ghost" disabled={!stage} onClick={() => stage && void savePng(stage.snapshot("portrait", 1024, false), fileName(look.name, "pip", "picture"))}>Download {companion}’s picture</button>
              </div>
            )}
          </div>
          {tab !== "look" && <div className="mk-foot">
            <span className="mk-status" role="status">{status}<span className="mk-long"> · only one {companion}, saving replaces the old look</span></span>
            <button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : `Save as my ${companion}`}</button>
          </div>}
        </section>
      </div>
    </div>
  );
}
