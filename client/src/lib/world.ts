// The OC world's pictures, worked out the same way every time: where each character sits in the
// relationship web, which lines join them, and the timeline's order.

export interface WebChar { id: number; name: string; relationships: { with: string; withId?: number; kind: string }[] }
export interface WebNode { id: number; x: number; y: number }
export interface WebEdge { from: number; to: number; kinds: string[] }
export interface WebLeaf { from: number; name: string; kind: string; x: number; y: number }

/** Characters round a circle (one alone sits in the middle), in the order given. */
export function webLayout(ids: number[], size: number, radius = size * 0.34): WebNode[] {
  const c = size / 2;
  if (ids.length === 1) return [{ id: ids[0], x: c, y: c }];
  return ids.map((id, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / ids.length;
    return { id, x: Math.round((c + radius * Math.cos(a)) * 10) / 10, y: Math.round((c + radius * Math.sin(a)) * 10) / 10 };
  });
}

/**
 * The lines between linked characters (one line per pair, with every kind on it, from either
 * side), and leaves for people who aren't OCs (just her words), set just outside their character.
 */
export function webLinks(chars: WebChar[], nodes: WebNode[], size: number): { edges: WebEdge[]; leaves: WebLeaf[] } {
  const at = new Map(nodes.map((n) => [n.id, n]));
  const edges = new Map<string, WebEdge>();
  const leaves: WebLeaf[] = [];
  const c = size / 2;
  for (const ch of chars) {
    // Not linked to an OC on the web (a link to herself is no one).
    const free = ch.relationships.filter((r) => r.withId !== ch.id && !(r.withId && at.has(r.withId)));
    for (const r of ch.relationships) {
      if (!(r.withId && at.has(r.withId) && r.withId !== ch.id)) continue;
      const [a, b] = ch.id < r.withId ? [ch.id, r.withId] : [r.withId, ch.id];
      const e = edges.get(`${a}-${b}`) ?? { from: a, to: b, kinds: [] };
      if (!e.kinds.includes(r.kind)) e.kinds.push(r.kind);
      edges.set(`${a}-${b}`, e);
    }
    const me = at.get(ch.id);
    if (!me) continue;
    // Out from the middle (or upwards, for one in the middle), fanned a little apart.
    const base = me.x === c && me.y === c ? -Math.PI / 2 : Math.atan2(me.y - c, me.x - c);
    free.filter((r) => r.with.trim()).slice(0, 4).forEach((r, i, list) => {
      const a = base + (i - (list.length - 1) / 2) * 0.55;
      const d = size * 0.13;
      leaves.push({ from: ch.id, name: r.with.trim(), kind: r.kind, x: Math.round((me.x + d * Math.cos(a)) * 10) / 10, y: Math.round((me.y + d * Math.sin(a)) * 10) / 10 });
    });
  }
  return { edges: [...edges.values()], leaves };
}

/** The first number in "Year 3" or "Day 12, morning" (null when there isn't one). */
export function whenNumber(when: string): number | null {
  const m = when.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * Timeline order: events whose "when" has a number go in number order, first; the rest follow
 * in the order they were added. Ties keep the order they were added.
 */
export function timelineOrder<T extends { id: number; when: string }>(events: T[]): T[] {
  return [...events].sort((a, b) => {
    const x = whenNumber(a.when), y = whenNumber(b.when);
    if (x !== null && y !== null && x !== y) return x - y;
    if (x !== null && y === null) return -1;
    if (x === null && y !== null) return 1;
    return a.id - b.id;
  });
}
