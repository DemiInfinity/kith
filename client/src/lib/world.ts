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
      const d = size * 0.2;
      leaves.push({ from: ch.id, name: r.with.trim(), kind: r.kind, x: Math.round((me.x + d * Math.cos(a)) * 10) / 10, y: Math.round((me.y + d * Math.sin(a)) * 10) / 10 });
    });
  }
  return { edges: [...edges.values()], leaves };
}

/** One person in a character's relationship tree: one of her OCs, or just a name she wrote. */
export interface TreeNode {
  key: string; charId: number | null; name: string; depth: number; x: number; y: number;
  /** How this one is linked to the one above it ("best friend", "rival"…); empty for the top. */
  kind: string; parent: string | null;
}

/**
 * A character's relationships, branching out from them: the character at the top, everyone they're
 * linked to underneath (with the kind of link on the line), and, a level further down, the people
 * those OCs are linked to. Each OC appears once (where it's first reached), so the tree never loops.
 * Links count from either side: if Luna lists Kai, Kai is linked to Luna too. Laid out as a tidy tree:
 * each row spaced `colW` apart, parents centred over their children.
 */
export function relationshipTree(chars: WebChar[], rootId: number, opts: { maxDepth?: number; perNode?: number; colW?: number; rowH?: number } = {}): { nodes: TreeNode[]; width: number; height: number } {
  const { maxDepth = 2, perNode = 6, colW = 110, rowH = 120 } = opts;
  const byId = new Map(chars.map((c) => [c.id, c]));
  if (!byId.has(rootId)) return { nodes: [], width: 0, height: 0 };
  // Every link, both ways, in the order she wrote them.
  const links = new Map<number, { withId: number | null; name: string; kind: string }[]>();
  const add = (from: number, l: { withId: number | null; name: string; kind: string }) => {
    const list = links.get(from) ?? [];
    if (!list.some((x) => (l.withId !== null ? x.withId === l.withId : x.withId === null && x.name.toLowerCase() === l.name.toLowerCase()))) list.push(l);
    links.set(from, list);
  };
  for (const c of chars) {
    for (const r of c.relationships) {
      const other = r.withId && r.withId !== c.id && byId.has(r.withId) ? r.withId : null;
      if (other !== null) {
        add(c.id, { withId: other, name: byId.get(other)!.name, kind: r.kind });
        add(other, { withId: c.id, name: c.name, kind: r.kind });
      } else if (r.with.trim() && r.withId !== c.id) {
        add(c.id, { withId: null, name: r.with.trim(), kind: r.kind });
      }
    }
  }
  type Raw = Omit<TreeNode, "x" | "y"> & { kids: Raw[] };
  const seen = new Set<number>([rootId]);
  const root: Raw = { key: `c${rootId}`, charId: rootId, name: byId.get(rootId)!.name, depth: 0, kind: "", parent: null, kids: [] };
  let frontier = [root];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next: Raw[] = [];
    for (const p of frontier) {
      if (p.charId === null) continue;
      for (const l of (links.get(p.charId) ?? []).slice(0, perNode)) {
        if (l.withId !== null && seen.has(l.withId)) continue;
        if (l.withId !== null) seen.add(l.withId);
        const kid: Raw = { key: l.withId !== null ? `c${l.withId}` : `${p.key}>${l.name}`, charId: l.withId, name: l.name, depth, kind: l.kind, parent: p.key, kids: [] };
        p.kids.push(kid);
        next.push(kid);
      }
    }
    frontier = next;
  }
  // Tidy tree: leaves get the next column, parents sit over the middle of their children.
  const out: TreeNode[] = [];
  let col = 0, deepest = 0;
  // Top first, then each branch in the order she wrote the links.
  const place = (n: Raw): number => {
    deepest = Math.max(deepest, n.depth);
    const node: TreeNode = { key: n.key, charId: n.charId, name: n.name, depth: n.depth, kind: n.kind, parent: n.parent, x: 0, y: rowH / 2 + n.depth * rowH };
    out.push(node);
    const xs = n.kids.map(place);
    node.x = xs.length ? (xs[0] + xs[xs.length - 1]) / 2 : colW / 2 + colW * col++;
    return node.x;
  };
  place(root);
  return { nodes: out, width: Math.max(1, col) * colW, height: (deepest + 1) * rowH };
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
