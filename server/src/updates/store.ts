// The update store: signed app builds kept on the home server, under <data>/updates (or
// KITH_UPDATES_DIR). Filled by the parent's upload (routes-updates.ts) or from a shell
// (scripts/publish-update.mjs); read by the update feed. See docs/updates.md.
//
//   <root>/<app>/index.json                        every uploaded version, and which one is current
//   <root>/<app>/<version>/<slot>/<file>           a build, exactly as uploaded
//   <root>/<app>/<version>/<slot>/<file>.sig       its signature, exactly as the build wrote it
//   <root>/.incoming/                              uploads on their way in
//
// <slot> is "<target>-<arch>" ("darwin-universal" for a Mac build that runs on both kinds of Mac).
// Nothing is ever signed or changed here: a build is only accepted if its signature verifies
// against the family's update public key, and the apps check that signature again themselves.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { verify } from "./minisign.js";

/**
 * App ids: child and parent (the Tauri Mac apps, mac/), desktop and desktop-parent (the native Rust
 * desktop app, desktop/, docs/desktop.md), or others like them. rn-desktop (the React Native app,
 * removed before it shipped) stays known so any build already uploaded under it still lists.
 */
export const APP_RE = /^[a-z][a-z0-9-]{0,31}$/;
export const KNOWN_APPS: Record<string, string> = {
  child: "Kith", parent: "Kith Parent", desktop: "Kith desktop (new)", "desktop-parent": "Kith Parent desktop (new)", "rn-desktop": "Kith desktop (React Native, retired)",
};
export const TARGETS = ["darwin", "windows", "linux"] as const;
export const ARCHES = ["aarch64", "x86_64", "i686", "armv7"] as const;
export type Target = (typeof TARGETS)[number];
export const VERSION_RE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z.-]{1,64}))?(?:\+[0-9A-Za-z.-]{1,64})?$/;
/** A stored file's name: no slashes, no leading dot, no "..". */
export const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SLOT_RE = /^[a-z]+-[a-z0-9_]+$/;

export class UpdateError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface PlatformEntry { file: string; signature: string; sha256: string; size: number }
export interface VersionEntry { version: string; notes: string; pub_date: string; uploaded: number; platforms: Record<string, PlatformEntry> }
export interface AppIndex { app: string; current: string | null; versions: VersionEntry[] }

export function updatesDir(): string {
  return path.resolve(process.env.KITH_UPDATES_DIR || path.join(config.dataDir, "updates"));
}
/** The family's update public key (the same string as the apps' updatePublicKey), or "". */
export function configuredPublicKey(): string {
  return (process.env.KITH_UPDATE_PUBLIC_KEY ?? "").trim();
}
export function maxUploadBytes(): number {
  const mb = Number(process.env.KITH_UPDATE_MAX_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 400) * 1024 * 1024;
}

/** Semver order: numbers, then a pre-release before its release. Negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = VERSION_RE.exec(a), pb = VERSION_RE.exec(b);
  if (!pa || !pb) return 0;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d) return Math.sign(d);
  }
  const ra = pa[4], rb = pb[4];
  if (ra === rb) return 0;
  if (!ra) return 1;
  if (!rb) return -1;
  const xa = ra.split("."), xb = rb.split(".");
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]), nb = /^\d+$/.test(xb[i]);
    if (na && nb) { const d = Number(xa[i]) - Number(xb[i]); if (d) return Math.sign(d); continue; }
    if (na !== nb) return na ? -1 : 1;
    if (xa[i] !== xb[i]) return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

/** The slots ("<target>-<arch>") an upload fills: a universal Mac build fills both Mac ones. */
export function slotsFor(target: string, arch: string): { dir: string; keys: string[] } {
  if (!(TARGETS as readonly string[]).includes(target)) throw new UpdateError(400, "Pick the platform: darwin (Mac), windows or linux.");
  if (arch === "universal") {
    if (target !== "darwin") throw new UpdateError(400, "Only Mac builds can be universal.");
    return { dir: "darwin-universal", keys: ["darwin-aarch64", "darwin-x86_64"] };
  }
  if (!(ARCHES as readonly string[]).includes(arch)) throw new UpdateError(400, "Pick the processor: aarch64 (Apple silicon, ARM), x86_64 (Intel, AMD) or universal.");
  return { dir: `${target}-${arch}`, keys: [`${target}-${arch}`] };
}

// ── File types ────────────────────────────────────────────────────────────────────────────────

export type Kind = "gzip" | "zip" | "dmg" | "msi" | "exe" | "appimage" | "tar";
/** What a file is, from its first bytes (and a .dmg's trailer). */
export function detectKind(file: string): Kind | null {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(512);
    const n = fs.readSync(fd, head, 0, 512, 0);
    if (n >= 2 && head[0] === 0x1f && head[1] === 0x8b) return "gzip";
    if (n >= 4 && head.readUInt32BE(0) === 0x504b0304) return "zip";
    if (n >= 8 && head.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "msi";
    if (n >= 2 && head[0] === 0x4d && head[1] === 0x5a) return "exe";
    if (n >= 4 && head.readUInt32BE(0) === 0x7f454c46) return "appimage";
    if (n === 512 && head.subarray(257, 262).toString("latin1") === "ustar") return "tar";
    const size = fs.fstatSync(fd).size;
    if (size >= 512) {
      const tail = Buffer.alloc(4);
      fs.readSync(fd, tail, 0, 4, size - 512);
      if (tail.toString("latin1") === "koly") return "dmg";
    }
    return null;
  } finally { fs.closeSync(fd); }
}

/** Which kinds of build each platform takes (Tauri's update archives, and installers). */
export const KINDS_FOR: Record<Target, Kind[]> = { darwin: ["gzip", "zip", "dmg"], windows: ["msi", "exe", "zip"], linux: ["appimage", "gzip"] };

/**
 * A plain .tar holding a build and its .sig (mac/build-all.sh makes these): the build is written
 * to `outFile` and the signature returned. Pax and AppleDouble ("._") entries are skipped.
 */
export function unpackPair(tarFile: string, outFile: string): { name: string; sig: string } {
  const fd = fs.openSync(tarFile, "r");
  const size = fs.fstatSync(fd).size;
  let pos = 0, build: { name: string; at: number; size: number } | null = null, sig: string | null = null;
  try {
    const h = Buffer.alloc(512);
    while (pos + 512 <= size) {
      fs.readSync(fd, h, 0, 512, pos);
      if (h.every((b) => b === 0)) break;
      const str = (a: number, l: number) => h.subarray(a, a + l).toString("utf8").replace(/\0.*$/s, "");
      const prefix = str(345, 155);
      const name = path.posix.basename((prefix ? prefix + "/" : "") + str(0, 100));
      const len = parseInt(str(124, 12).trim() || "0", 8);
      const type = String.fromCharCode(h[156] || 0x30);
      if (!Number.isFinite(len) || len < 0) throw new UpdateError(400, "That .tar file is damaged.");
      const at = pos + 512;
      if ((type === "0" || type === "\0") && !name.startsWith("._") && !name.startsWith(".")) {
        if (name.endsWith(".sig")) {
          if (sig !== null || len > 8192) throw new UpdateError(400, "The .tar should hold one build and its one .sig.");
          const b = Buffer.alloc(len);
          fs.readSync(fd, b, 0, len, at);
          sig = b.toString("utf8").trim();
        } else {
          if (build) throw new UpdateError(400, "The .tar should hold one build and its one .sig.");
          build = { name, at, size: len };
        }
      }
      pos = at + Math.ceil(len / 512) * 512;
    }
    if (!build || sig === null) throw new UpdateError(400, "The .tar should hold a build and its .sig.");
    if (build.at + build.size > size) throw new UpdateError(400, "That .tar file is cut short.");
    const out = fs.openSync(outFile, "w");
    try {
      const buf = Buffer.alloc(1 << 20);
      let left = build.size, from = build.at;
      while (left > 0) {
        const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), from);
        if (n <= 0) throw new UpdateError(400, "That .tar file is cut short.");
        fs.writeSync(out, buf, 0, n);
        left -= n; from += n;
      }
    } finally { fs.closeSync(out); }
    return { name: build.name, sig };
  } finally { fs.closeSync(fd); }
}

// ── The index ─────────────────────────────────────────────────────────────────────────────────

function checkApp(app: string) {
  if (!APP_RE.test(app)) throw new UpdateError(400, "That isn't an app name (child, parent, desktop…).");
}

export function readIndex(root: string, app: string): AppIndex {
  checkApp(app);
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(root, app, "index.json"), "utf8")) as AppIndex;
    if (raw.app !== app || !Array.isArray(raw.versions)) throw new Error("bad index");
    const versions = raw.versions.filter((v) => VERSION_RE.test(v.version) && v.platforms && typeof v.platforms === "object");
    for (const v of versions) for (const k of Object.keys(v.platforms)) if (!SLOT_RE.test(k)) delete v.platforms[k];
    const current = raw.current && versions.some((v) => v.version === raw.current) ? raw.current : null;
    return { app, current, versions: versions.sort((a, b) => compareVersions(b.version, a.version)) };
  } catch {
    return { app, current: null, versions: [] };
  }
}

function writeIndex(root: string, idx: AppIndex) {
  const dir = path.join(root, idx.app);
  fs.mkdirSync(dir, { recursive: true });
  idx.versions.sort((a, b) => compareVersions(b.version, a.version));
  const tmp = path.join(dir, `.index.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(idx, null, 2) + "\n");
  fs.renameSync(tmp, path.join(dir, "index.json"));
}

/** Apps with an index on disk. */
export function storedApps(root: string): string[] {
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && APP_RE.test(d.name) && fs.existsSync(path.join(root, d.name, "index.json"))).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

/** The version that's handed out, or null. */
export function currentVersion(idx: AppIndex): VersionEntry | null {
  return idx.versions.find((v) => v.version === idx.current) ?? null;
}

/**
 * A stored file's path, or null. Every part is checked against its pattern, and the file must be
 * a plain file still inside the store once symlinks are followed.
 */
export function safeFile(root: string, app: string, version: string, slot: string, file: string): string | null {
  if (!APP_RE.test(app) || !VERSION_RE.test(version) || !SLOT_RE.test(slot) || !FILE_RE.test(file) || file.includes("..")) return null;
  const p = path.join(root, app, version, slot, file);
  const inside = (base: string, x: string) => { const r = path.relative(base, x); return !r.startsWith("..") && !path.isAbsolute(r); };
  if (!inside(root, p)) return null;
  try {
    if (!fs.lstatSync(p).isFile()) return null; // never a symlink or a folder
    if (!inside(fs.realpathSync(root), fs.realpathSync(p))) return null;
  } catch {
    return null;
  }
  return p;
}

export function incomingDir(root: string): string {
  const d = path.join(root, ".incoming");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function sha256File(file: string): string {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(1 << 20);
    let n: number;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest("hex");
}

/** A tidy stored name for the build. */
export function cleanName(name: string | undefined, fallback: string): string {
  const base = path.basename(String(name ?? "")).replace(/\.sig$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").replace(/\.{2,}/g, ".").slice(0, 120);
  return FILE_RE.test(base) ? base : fallback;
}

export interface AddInput {
  app: string; target: string; arch: string; version: string; notes?: string;
  /** The uploaded file, in the store's .incoming folder. It's moved into place or deleted. */
  file: string;
  /** What it was called, for the stored name. */
  name?: string;
  /** The .sig file's contents; leave out when `file` is a .tar holding the build and its .sig. */
  signature?: string;
  publicKey: string;
  /** Hand it out straight away (default yes). */
  makeCurrent?: boolean;
  now?: number;
}

/**
 * Checks and stores an uploaded build: the app, platform and version; the file type; that it's
 * newer than every build of that app for that platform already here; and that its signature
 * verifies against the family's update public key. Then the index gets the new version.
 */
export function addBuild(root: string, input: AddInput): { version: string; platforms: string[]; current: string | null } {
  const temp: string[] = [input.file];
  try {
    checkApp(input.app);
    if (!VERSION_RE.test(input.version)) throw new UpdateError(400, "The version should look like 1.2.3.");
    if (!input.publicKey) throw new UpdateError(409, "Set KITH_UPDATE_PUBLIC_KEY on the server first (the update key's public half), so builds can be checked.");
    const { dir: slot, keys } = slotsFor(input.target, input.arch);
    const idx = readIndex(root, input.app);
    for (const v of idx.versions) {
      for (const k of keys) {
        if (!v.platforms[k]) continue;
        if (compareVersions(input.version, v.version) <= 0) {
          throw new UpdateError(409, v.version === input.version
            ? `${input.version} is already here for ${k}. Give the new build a higher version.`
            : `${input.version} isn't newer than ${v.version}, already here for ${k}. To go back to an older build, make it current instead.`);
        }
      }
    }

    let file = input.file, name = input.name, signature = input.signature?.trim() ?? "";
    let kind = detectKind(file);
    if (kind === "tar") {
      const out = `${input.file}.build`;
      temp.push(out);
      const pair = unpackPair(input.file, out);
      if (signature) throw new UpdateError(400, "That .tar already holds a .sig; send it on its own.");
      file = out; name = pair.name; signature = pair.sig;
      kind = detectKind(file);
    }
    const target = input.target as Target;
    if (!kind || !KINDS_FOR[target].includes(kind)) {
      throw new UpdateError(415, `That doesn't look like a ${target === "darwin" ? "Mac" : target} build (expected ${KINDS_FOR[target].map((k) => (k === "gzip" ? ".tar.gz" : `.${k}`)).join(", ")}).`);
    }
    // The Tauri apps install only Tauri's update archive (Kith.app.tar.gz) on a Mac.
    if ((input.app === "child" || input.app === "parent") && target === "darwin" && kind !== "gzip") {
      throw new UpdateError(415, "The Mac apps update from the .app.tar.gz the build makes (mac/dist), not a .dmg or .zip.");
    }
    if (!signature) throw new UpdateError(400, "Add the build's .sig file too.");
    if (signature.length > 8192) throw new UpdateError(400, "That .sig file is too big to be a signature.");
    try {
      verify(input.publicKey, signature, { path: file });
    } catch (e) {
      throw new UpdateError(422, `The signature doesn't check out with this family's update key: ${(e as Error).message}. Only builds signed with your update key are accepted.`);
    }

    const fallback = input.target === "darwin" ? `${KNOWN_APPS[input.app]?.replace(/ /g, "-") ?? input.app}.app.tar.gz` : `${input.app}-${input.version}.${kind}`;
    const stored = cleanName(name, fallback);
    const dest = path.join(root, input.app, input.version, slot);
    fs.mkdirSync(dest, { recursive: true });
    const final = path.join(dest, stored);
    const size = fs.statSync(file).size;
    const sha256 = sha256File(file);
    fs.renameSync(file, final);
    fs.writeFileSync(`${final}.sig`, signature + "\n");

    const now = input.now ?? Date.now();
    let v = idx.versions.find((x) => x.version === input.version);
    if (!v) {
      v = { version: input.version, notes: "", pub_date: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z"), uploaded: now, platforms: {} };
      idx.versions.push(v);
    }
    if (input.notes?.trim()) v.notes = input.notes.trim().slice(0, 4000);
    for (const k of keys) v.platforms[k] = { file: `${input.version}/${slot}/${stored}`, signature, sha256, size };
    if (input.makeCurrent !== false) idx.current = input.version;
    writeIndex(root, idx);
    return { version: input.version, platforms: keys, current: idx.current };
  } finally {
    for (const t of temp) fs.rmSync(t, { force: true });
  }
}

export function setCurrent(root: string, app: string, version: string) {
  const idx = readIndex(root, app);
  if (!idx.versions.some((v) => v.version === version)) throw new UpdateError(404, `There's no ${version} here.`);
  idx.current = version;
  writeIndex(root, idx);
}

export function deleteVersion(root: string, app: string, version: string) {
  const idx = readIndex(root, app);
  if (!VERSION_RE.test(version) || !idx.versions.some((v) => v.version === version)) throw new UpdateError(404, `There's no ${version} here.`);
  if (idx.current === version) throw new UpdateError(409, "That's the version being handed out. Make another one current first.");
  idx.versions = idx.versions.filter((v) => v.version !== version);
  writeIndex(root, idx);
  fs.rmSync(path.join(root, app, version), { recursive: true, force: true });
}

// ── The feed ──────────────────────────────────────────────────────────────────────────────────

/**
 * What an app on `target-arch` running `current` should do. null: nothing (204). Otherwise the
 * current build; `rollback` when it's older than what the app runs (the parent went back).
 */
export function feedFor(idx: AppIndex, target: string, arch: string, current?: string): { v: VersionEntry; entry: PlatformEntry; rollback: boolean } | null {
  const v = currentVersion(idx);
  const entry = v?.platforms[`${target}-${arch}`];
  if (!v || !entry) return null;
  if (current && VERSION_RE.test(current)) {
    const c = compareVersions(current, v.version);
    if (c === 0) return null;
    return { v, entry, rollback: c > 0 };
  }
  return { v, entry, rollback: false };
}
