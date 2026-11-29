import { z } from "zod";
import { ASKABLE, BANDS, CATEGORY_KEYS, withPrimary, type AskCategory, type Band, type Category } from "./desk/blocklist.js";
import type { DB } from "./db.js";
import { get, run } from "./db.js";
import { CONN_SECRET } from "./config.js";

// ── Parent settings (money, limits, safety contacts, connections) ────────────────────────────

export const Budgets = z.object({
  // The whole week's money, chat and desk together. ~$11.50 spreads a $50 month evenly.
  weeklyUsd: z.number().min(0).max(500).default(11.5),
  // The desk and Studio's share of each week, handed out as a daily slice so it can't starve chat.
  deskSharePercent: z.number().min(0).max(60).default(15),
  // Full power per rolling window, so one long evening can't use the whole week.
  windowUsd: z.number().min(0).max(100).default(2.5),
  windowHours: z.number().min(1).max(24).default(5),
  // Unused Full power from quieter windows earlier in the week can top a window up by at most this much.
  rolloverCapUsd: z.number().min(0).max(50).default(2.5),
  // Everything stops here. Keep it a little under the Console's monthly cap (e.g. $48 under a $50 cap).
  hardStopUsd: z.number().gt(0).max(1000).default(48),
  // Below this much energy, Low power (the small model) is used, which carries on until the hard stop.
  lowPowerAtPercent: z.number().min(0).max(100).default(15),
  // 0 = Sunday … 1 = Monday. The weekly energy tops up at midnight on this day.
  weekResetDay: z.number().int().min(0).max(6).default(1),
});
export type Budgets = z.infer<typeof Budgets>;

export const Helpline = z.object({
  name: z.string().min(1).max(60),
  number: z.string().min(1).max(30),
  sub: z.string().max(80).default(""),
  kind: z.enum(["helpline", "emergency"]).default("helpline"),
});
export type Helpline = z.infer<typeof Helpline>;

export const EMERGENCY: Helpline = { name: "Emergency", number: "999", sub: "If you or someone is in danger now", kind: "emergency" };
const is999 = (h: { number: string }) => h.number.replace(/\D/g, "") === "999";
/** At least one number, and 999 is always there (added at the end if it's missing). */
export const Helplines = z.array(Helpline).min(1, "Keep at least one number.").max(7)
  .refine((l) => l.length < 7 || l.some(is999), "Up to 6 numbers, plus 999.")
  .transform((l) => (l.some(is999) ? l : [...l, EMERGENCY]));

export const ConnectionLevel = z.enum(["look", "act"]);
export const Connection = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,32}$/),
  kind: z.enum(["home-assistant", "kin", "jellyfin", "calculator", "dictionary", "web", "mcp", "google-drive"]),
  name: z.string().min(1).max(60),
  enabled: z.boolean().default(false),
  level: ConnectionLevel.default("look"),
  url: z.string().max(300).default(""),
  // Name of the environment variable holding the token (KITH_CONN_…). The token itself never touches the database.
  tokenEnv: z.string().max(80).refine((v) => v === "" || CONN_SECRET.test(v), "Token variables must start with KITH_CONN_.").default(""),
  // MCP tools the parent allows (empty = none).
  allowedTools: z.array(z.string().max(80)).max(50).default([]),
  // Home Assistant: the only entities the companion may see or change (the child's room).
  entities: z.array(z.string().regex(/^[a-z_]+\.[a-z0-9_]+$/)).max(50).default([]),
  // Web: the only sites the companion may read.
  sites: z.array(z.string().max(120)).max(50).default([]),
  // Jellyfin: the user id that playlists are made for. Google Drive: the parent's Google email the
  // Kith folder is shared with, view-only (empty = not shared).
  account: z.string().max(80).default(""),
  // Google only: what the companion may do beyond saving what it makes. All off until the parent says.
  features: z.object({ edit: z.boolean().default(false), calendar: z.boolean().default(false), tasks: z.boolean().default(false) })
    .default({ edit: false, calendar: false, tasks: false }),
  // ── MCP connectors (kinds "mcp" and "kin") ──
  // Which catalogue entry it was made from ("" = a server the parent typed in).
  preset: z.string().regex(/^[a-z0-9-]{0,40}$/).default(""),
  // Streamable HTTP, or the older HTTP+SSE. "auto" tries Streamable HTTP first, then SSE.
  transport: z.enum(["auto", "streamable-http", "sse"]).default("auto"),
  // The parent's "this is on our home network" box: lets it reach private addresses, and plain http there.
  allowLan: z.boolean().default(false),
  // The header the token goes in. Empty: "Authorization: Bearer <token>". Otherwise the token as-is in this header.
  authHeader: z.string().regex(/^([A-Za-z][A-Za-z0-9-]{0,39})?$/, "A header name is letters, digits and dashes.")
    .refine((h) => !/^(host|cookie|content-.*|transfer-encoding|connection|mcp-.*|accept|origin|referer)$/i.test(h), "That header can't carry a token.")
    .default(""),
  // Saved before tools were pinned: the tools the parent had listed are pinned the first time they're
  // seen, so they keep working. Only the server sets this (on loading old settings); approving clears it.
  legacyTrust: z.boolean().default(false),
  // Where the parent found it, for display only: a community listing in the MCP Registry, by its
  // registry name and version. It grants nothing; the server is checked like any other.
  source: z.object({
    registry: z.literal("mcp-registry"),
    name: z.string().max(200).regex(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/),
    version: z.string().max(60),
  }).optional(),
});
export type Connection = z.infer<typeof Connection>;
/** Connectors that talk MCP (everything else is a specific API, chosen on purpose). */
export const isMcpKind = (k: Connection["kind"]) => k === "mcp" || k === "kin";
const NO_FEATURES = { edit: false, calendar: false, tasks: false };
const MCP_DEFAULTS = { preset: "", transport: "auto" as const, allowLan: false, authHeader: "", legacyTrust: false };

export const BrowserSettings = z.object({
  // Pip's browser on the desk: reading only, every page logged. By default it can reach the whole
  // web except what the block list stops; "safelist" mode limits it to the sites below.
  enabled: z.boolean().default(true),
  mode: z.enum(["blocklist", "safelist"]).default("blocklist"),
  // Favourite sites: always allowed, searched first, and the only sites in "safelist" mode.
  sites: z.array(z.string().max(120)).max(60).default([
    "en.wikipedia.org", "simple.wikipedia.org", "www.bbc.co.uk/bitesize", "www.thenational.academy",
    "www.natgeokids.com", "www.nhm.ac.uk", "www.tate.org.uk", "www.metmuseum.org", "www.corbettmaths.com",
  ]),
  // In "safelist" mode, images and styles (never scripts) may also come from these.
  assetHosts: z.array(z.string().max(120)).max(60).default([
    "upload.wikimedia.org", "static.files.bbci.co.uk", "ichef.bbci.co.uk", "media.tate.org.uk", "images.metmuseum.org",
  ]),
  // The family's own blocked sites, on top of the categories and public lists.
  blocked: z.array(z.string().max(120)).max(500).default([]),
  // The categories blocked: set from the age band's defaults (see blocklist.ts BAND_DEFAULTS), then
  // the parent's own switches. Primary priority categories are always in, whatever is sent.
  categories: z.array(z.enum(CATEGORY_KEYS as [Category, ...Category[]])).default([...CATEGORY_KEYS]).transform((c) => withPrimary(c)),
  // The family's own extra public lists (hosts-file or plain domains), each tagged with a category.
  // Kith's own lists (blocklist.ts PUBLIC_LISTS) are used for every enabled category anyway.
  extraLists: z.array(z.object({ url: z.string().url().max(300).refine((u) => u.startsWith("https://"), "Lists must come over https."), category: z.enum(CATEGORY_KEYS as [Category, ...Category[]]) })).max(5).default([]),
  // Asking to visit a blocked site (docs/safety.md, "Asking to visit a site").
  asks: z.object({
    enabled: z.boolean().default(true),
    // Which categories she may ask about. Primary priority ones can never be asked about.
    categories: z.array(z.enum(ASKABLE as [AskCategory, ...AskCategory[]])).default([...ASKABLE]),
    // Pip's own reads (desk jobs, in-chat web) may raise an ask too.
    companion: z.boolean().default(true),
    // How long "Allow once" lasts, in minutes.
    onceMinutes: z.union([z.literal(15), z.literal(60), z.literal(1440)]).default(60),
    maxOpen: z.number().int().min(1).max(20).default(10),
    reasonRequired: z.boolean().default(false),
    notify: z.enum(["push", "report", "both"]).default("push"),
  }).default({ enabled: true, categories: [...ASKABLE], companion: true, onceMinutes: 60, maxOpen: 10, reasonRequired: false, notify: "push" }),
  // "bing" (SafeSearch strict) and "wikipedia" need no key. "brave" uses the Brave Search API with
  // SafeSearch strict (KITH_BRAVE_API_KEY). "duckduckgo" often answers servers with a robot check.
  search: z.enum(["bing", "duckduckgo", "wikipedia", "brave"]).default("bing"),
  // The companion looking things up on the web during a chat (not just for desk tasks). Off until
  // the parent switches it on. It always follows the rules above. "auto": with "Only the favourite
  // sites", Claude's own web search and fetch, limited to those sites; otherwise (and always with
  // "kith") Kith's own search, with every page read by the desk browser through the proxy and
  // safety-checked before the companion sees it. At most `maxPerTurn` searches and pages a reply.
  chat: z.object({
    enabled: z.boolean().default(false),
    engine: z.enum(["auto", "kith"]).default("auto"),
    maxPerTurn: z.number().int().min(1).max(10).default(3),
  }).default({ enabled: false, engine: "auto", maxPerTurn: 3 }),
});
export type BrowserSettings = z.infer<typeof BrowserSettings>;

export const DEFAULT_HEARTBEAT = `- A reminder or exam coming up soon that they might like a heads-up about.
- Something they said was happening today (a test, a match, a show): maybe ask how it went, later.
- Something you made on the desk that's ready and they haven't seen.
- Revising late at night: suggest a break or bed.
Most of the time, nothing needs doing. Never message just to chat.`;

export const ParentSettings = z.object({
  // The child's age, for the age band (blocklist.ts BANDS). The band follows the birth date unless
  // the parent picks one. The browser's defaults come from it; see docs/safety.md, "Age bands".
  age: z.object({
    birthYear: z.number().int().refine((y) => y === 0 || (y >= 2000 && y <= 2030), "A birth year between 2000 and 2030.").default(0),
    birthMonth: z.number().int().min(0).max(12).default(0),
    band: z.enum(["auto", ...BANDS] as ["auto", ...Band[]]).default("auto"),
  }).default({ birthYear: 0, birthMonth: 0, band: "auto" }),
  budgets: Budgets.default(Budgets.parse({})),
  quietHours: z
    .object({ start: z.string().regex(/^\d\d:\d\d$/), end: z.string().regex(/^\d\d:\d\d$/) })
    .default({ start: "22:00", end: "07:00" }),
  maxCheckinsPerDay: z.number().int().min(0).max(2).default(2),
  helplines: Helplines.default([
    { name: "Childline", number: "0800 1111", sub: "Free, any time, any worry", kind: "helpline" },
    { ...EMERGENCY },
  ]),
  retentionDays: z.number().int().min(1).max(30).default(30),
  connections: z.array(Connection).max(20).default(defaultConnections()),
  browser: BrowserSettings.default(BrowserSettings.parse({})),
  // Family safeguards the parent adds on top of the built-in ones. Not shown on the child's profile.
  safeguards: z.string().max(4000).default(""),
  // The parent's own version of the built-in safeguards document (empty = use the built-in one). It extends
  // the fixed core (prompt.ts fixedCore), which is always included and can't be edited. The code-level
  // safety checks, reporting and Grown-up? run whatever this says.
  safeguardsDoc: z.string().max(12000).default(""),
  // Voice: blank values use the server's .env (KITH_STT_HOST, KITH_VOICES…). Point at another
  // Wyoming server here to share one that's already running, e.g. on a second machine.
  voice: z.object({
    sttHost: z.string().max(120).default(""),
    sttPort: z.number().int().min(0).max(65535).default(0),
    ttsHost: z.string().max(120).default(""),
    ttsPort: z.number().int().min(0).max(65535).default(0),
    // The Whisper model to ask for (tiny, base, small…). The bundled Whisper container loads one model
    // at start (KITH_WHISPER_MODEL); a shared server may offer more.
    whisperModel: z.string().max(60).default(""),
    voices: z.array(z.object({ label: z.string().trim().min(1).max(20), voice: z.string().trim().regex(/^[A-Za-z0-9_-]{3,80}$/) })).max(6).default([]),
  }).default({ sttHost: "", sttPort: 0, ttsHost: "", ttsPort: 0, whisperModel: "", voices: [] }),
  // Notifications to the parent's own devices. "Right now" reports ignore quiet hours; everything
  // else waits until they end. By default the lock screen only says something needs you.
  notify: z.object({
    now: z.boolean().default(true),
    today: z.boolean().default(false),
    fyi: z.boolean().default(false),
    weekly: z.boolean().default(true),
    budget: z.boolean().default(true),
    showSummary: z.boolean().default(false),
  }).default({ now: true, today: false, fyi: false, weekly: true, budget: true, showSummary: false }),
  // Disk: a total budget, a cap on the desk's files, and how long trash is kept.
  disk: z.object({
    totalGb: z.number().min(1).max(2000).default(15),
    deskGb: z.number().min(0.5).max(1000).default(5),
    keepDays: z.number().int().min(1).max(90).default(7),
  }).default({ totalGb: 15, deskGb: 5, keepDays: 7 }),
  // The heartbeat always runs, every 30 minutes, and can't be switched off. The parent can edit what
  // it keeps an eye on.
  heartbeat: z.object({
    checklist: z.string().max(2000).default(DEFAULT_HEARTBEAT),
  }).default({ checklist: DEFAULT_HEARTBEAT }),
  // Photos in chat (only once a photo checker is set up on the server). `approval`: after the
  // checker and Claude's own check, each photo waits for the parent to OK it before the companion
  // sees it (on for the trial). `dailyCap`: how many photos a day can be checked at all.
  photos: z.object({
    approval: z.boolean().default(true),
    dailyCap: z.number().int().min(1).max(50).default(10),
  }).default({ approval: true, dailyCap: 10 }),
});
export type ParentSettings = z.infer<typeof ParentSettings>;

export function defaultConnections(): Connection[] {
  const base = { enabled: false, url: "", tokenEnv: "", allowedTools: [], entities: [], sites: [], account: "", features: NO_FEATURES, ...MCP_DEFAULTS };
  return [
    // Home Assistant through its own MCP server (the "Model Context Protocol Server" integration,
    // at /api/mcp). The REST route limited to listed entities is still there as a specific API.
    { ...base, id: "home", kind: "mcp", preset: "home-assistant", name: "Home Assistant", level: "look",
      tokenEnv: "KITH_CONN_HA_TOKEN" },
    { ...base, id: "kin", kind: "kin", preset: "kin", name: "Kin (calendar, chores, reminders)", level: "look", tokenEnv: "KITH_CONN_KIN_TOKEN" },
    { ...base, id: "jellyfin", kind: "jellyfin", name: "Jellyfin (films and music)", level: "look", tokenEnv: "KITH_CONN_JELLYFIN_TOKEN" },
    { ...base, id: "calculator", kind: "calculator", name: "Calculator", level: "look" },
    { ...base, id: "dictionary", kind: "dictionary", name: "Dictionary", level: "look", url: "https://api.dictionaryapi.dev/api/v2/entries/en/" },
    { ...base, id: "google", kind: "google-drive", name: "Google Drive (their own account)", level: "act" },
    { ...base, id: "web", kind: "web", name: "Websites", level: "look" },
  ];
}

/** Is this built-in connector (or one doing its job) already in the list? */
function hasDefault(list: Connection[], d: Connection): boolean {
  if (list.some((c) => c.id === d.id)) return true;
  // Home Assistant: a saved REST connector (or another HA MCP one) does the same job.
  if (d.preset === "home-assistant") return list.some((c) => c.kind === "home-assistant" || c.preset === "home-assistant");
  return d.kind !== "mcp" && list.some((c) => c.kind === d.kind);
}

// ── The companion's identity, picked by the child ────────────────────────────────────────────

// Every look the avatar rig can draw…
export const LOOKS = ["buddy", "fox", "cat", "dragon", "robot", "star", "frog", "owl", "panda"] as const;
// …and the ones offered for now (more later). A companion on any other look is shown as the first.
export const OFFERED_LOOKS: (typeof LOOKS)[number][] = ["buddy"];
export const TRAITS = ["Curious", "Funny", "Calm", "Encouraging", "Nerdy", "Creative", "Sporty", "Gentle"] as const;

export const CompanionProfile = z.object({
  name: z.string().trim().min(1).max(24).default("Pip"),
  look: z.enum(LOOKS).default("buddy"),
  traits: z.array(z.enum(TRAITS)).max(3).default(["Curious", "Funny", "Encouraging"]),
  /** How Pip is talked about, from a set list (catalogue.json); separate from its 3D look and style. */
  pronouns: z.enum(["it/its", "she/her", "he/him", "they/them"]).default("it/its"),
  chatty: z.number().int().min(0).max(100).default(62),
  silly: z.number().int().min(0).max(100).default(70),
  detail: z.number().int().min(0).max(100).default(40),
  voice: z.string().max(40).default("Wren"),
  helpWith: z
    .object({
      homework: z.boolean().default(true),
      stories: z.boolean().default(true),
      music: z.boolean().default(true),
    })
    .default({ homework: true, stories: true, music: true }),
  checkins: z
    .object({
      askHowThingsWent: z.boolean().default(true),
      morningHello: z.boolean().default(false),
      waterWhileRevising: z.boolean().default(true),
    })
    .default({ askHowThingsWent: true, morningHello: false, waterWhileRevising: true }),
  // Which notifications reach their phone.
  notifications: z
    .object({ checkins: z.boolean().default(true), reminders: z.boolean().default(true), deskReady: z.boolean().default(true) })
    .default({ checkins: true, reminders: true, deskReady: true }),
  // Little comments while she creates (the speech bubble from the header picture): hers to set.
  // "sometimes" is "Now and then"; the limits for each are in companion/remarks.ts.
  remarks: z.enum(["off", "sometimes", "chatty"]).default("sometimes"),
  // soul.md and identity.md notes: the child's own words. No safeguards live here; they can't override them.
  soul: z.string().max(3000).default(""),
  identityNotes: z.string().max(2000).default(""),
  setupDone: z.boolean().default(false),
});
export type CompanionProfile = z.infer<typeof CompanionProfile>;

// ── Storage ───────────────────────────────────────────────────────────────────────────────────

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/**
 * A partial change merged into saved settings, all the way down: `{ voice: { sttHost } }` changes
 * that one field and keeps the rest of `voice`. Arrays (helplines, connections) and other values
 * are replaced whole. Keys that could reach an object's prototype are ignored.
 */
export function deepMerge<T>(current: T, patch: unknown): T {
  if (!isPlainObject(current) || !isPlainObject(patch)) return (patch === undefined ? current : patch) as T;
  const out: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

export function loadParentSettings(db: DB): ParentSettings {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'parent'");
  const s = ParentSettings.parse(row ? upgradeStored(JSON.parse(row.json)) : {});
  // Connections added in later versions appear (switched off) for existing installs too.
  for (const d of defaultConnections()) if (!hasDefault(s.connections, d) && s.connections.length < 20) s.connections.push(d);
  return s;
}
/**
 * Settings saved before the stricter checks: an empty helpline list gets the defaults back, a hard
 * stop of 0 stays (practically) stopped, and a connection token that isn't a KITH_CONN_ variable is
 * dropped (it would never have been read). Nothing here loosens a limit.
 */
function upgradeStored(raw: Record<string, unknown>): Record<string, unknown> {
  const s = { ...raw };
  if (Array.isArray(s.helplines) && s.helplines.length === 0) delete s.helplines;
  if (s.browser && typeof s.browser === "object") s.browser = upgradeBrowser(s.browser as Record<string, unknown>);
  const b = s.budgets as Record<string, unknown> | undefined;
  if (b && typeof b.hardStopUsd === "number" && b.hardStopUsd <= 0) s.budgets = { ...b, hardStopUsd: 0.01 };
  if (Array.isArray(s.connections)) {
    s.connections = s.connections.map((c: Record<string, unknown>) =>
      c && typeof c.tokenEnv === "string" && c.tokenEnv !== "" && !CONN_SECRET.test(c.tokenEnv) ? { ...c, tokenEnv: "" } : c);
    s.connections = (s.connections as Record<string, unknown>[]).map(upgradeMcpConnection);
  }
  return s;
}

const OLD_DEFAULT_LIST = "https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/gambling-porn/hosts";
/**
 * Browser settings from before the age bands: the old categories become the new ones that cover
 * the same ground (never fewer), and custom public lists become extra lists (tagged adult, so
 * nothing on them can be allowed by accident). Kith's own lists replace the old default one.
 */
export function upgradeBrowser(b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...b };
  if (Array.isArray(b.categories)) {
    const map: Record<string, Category[]> = {
      harm: ["violence", "selfharm", "weapons", "substances", "stunts"], social: ["social", "strangers", "hate"],
    };
    out.categories = [...new Set((b.categories as string[]).flatMap((c) => map[c] ?? ((CATEGORY_KEYS as string[]).includes(c) ? [c as Category] : [])))];
  }
  if (Array.isArray(b.blockLists)) {
    const custom = (b.blockLists as string[]).filter((u) => typeof u === "string" && u !== OLD_DEFAULT_LIST && u.startsWith("https://")).slice(0, 5);
    if (!Array.isArray(b.extraLists)) out.extraLists = custom.map((url) => ({ url, category: "adult" }));
    delete out.blockLists;
  }
  return out;
}

/**
 * An MCP connector saved before the Safe MCP rules (it has no `transport` yet) keeps working as it
 * did: the parent set it up when Kith didn't check addresses, so its home-network box starts ticked
 * (they can untick it), and the tools they had listed are pinned the first time they're seen.
 */
export function upgradeMcpConnection(c: Record<string, unknown>): Record<string, unknown> {
  if (!c || (c.kind !== "mcp" && c.kind !== "kin") || "transport" in c) return c;
  const out: Record<string, unknown> = { ...c, transport: "auto" };
  if (!("allowLan" in c) && typeof c.url === "string" && c.url !== "") out.allowLan = true;
  if (Array.isArray(c.allowedTools) && c.allowedTools.length > 0) out.legacyTrust = true;
  return out;
}

export function saveParentSettings(db: DB, s: ParentSettings) {
  const valid = ParentSettings.parse(s);
  run(db, "INSERT INTO settings(key, json) VALUES('parent', ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", JSON.stringify(valid));
  return valid;
}
export function loadProfile(db: DB): CompanionProfile {
  const row = get<{ json: string }>(db, "SELECT json FROM settings WHERE key = 'companion'");
  const p = CompanionProfile.parse(row ? JSON.parse(row.json) : {});
  return OFFERED_LOOKS.includes(p.look) ? p : { ...p, look: OFFERED_LOOKS[0] };
}
export function saveProfile(db: DB, p: CompanionProfile) {
  const valid = CompanionProfile.parse(p);
  if (!OFFERED_LOOKS.includes(valid.look)) valid.look = OFFERED_LOOKS[0];
  run(db, "INSERT INTO settings(key, json) VALUES('companion', ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", JSON.stringify(valid));
  return valid;
}
