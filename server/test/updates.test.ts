// App updates from the home server (src/routes-updates.ts, src/updates/*): signature checks, the
// parent's upload, current/rollback/delete, the feed the apps read, and the file route's safety.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { openDb, type DB } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession, registerAuth } from "../src/auth.js";
import { parsePublicKey, verify } from "../src/updates/minisign.js";
import { addBuild, compareVersions, detectKind, feedFor, incomingDir, readIndex, safeFile, unpackPair } from "../src/updates/store.js";
import { registerUpdates, UPLOAD_TYPE } from "../src/routes-updates.js";
import { main as cli } from "../src/updates/cli.js";

const FIX = path.join(import.meta.dirname, "fixtures/updates");

// ── A minisign key like Tauri's, made here so tests can sign many builds ─────────────────────
function makeKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const id = crypto.randomBytes(8);
  const raw = Buffer.from((publicKey.export({ format: "jwk" }) as { x: string }).x, "base64url");
  const pub = Buffer.from(`untrusted comment: minisign public key: ${id.toString("hex").toUpperCase()}\n${Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64")}\n`).toString("base64");
  const sign = (data: Buffer, file = "x") => {
    const sig = crypto.sign(null, crypto.createHash("blake2b512").update(data).digest(), privateKey);
    const trusted = `timestamp:1795888430\tfile:${file}`;
    const global = crypto.sign(null, Buffer.concat([sig, Buffer.from(trusted)]), privateKey);
    return Buffer.from(`untrusted comment: signature from tauri secret key\n${Buffer.concat([Buffer.from("ED"), id, sig]).toString("base64")}\ntrusted comment: ${trusted}\n${global.toString("base64")}\n`).toString("base64");
  };
  return { pub, sign };
}
const build = (tag: string) => gzipSync(Buffer.from(`pretend Kith.app ${tag} `.repeat(50)));

/** A ustar .tar of the given files (what `tar --format ustar -cf` makes). */
function tar(files: [string, Buffer][]) {
  const parts: Buffer[] = [];
  for (const [name, data] of files) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, "utf8");
    h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
    h.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136);
    h.write("        ", 148); h.write("0", 156); h.write("ustar\0", 257); h.write("00", 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

describe("minisign signatures (Tauri's update key)", () => {
  it("checks a real signature made by `cargo tauri signer sign`", () => {
    const pub = fs.readFileSync(path.join(FIX, "k.pub"), "utf8");
    const sig = fs.readFileSync(path.join(FIX, "f.tar.gz.sig"), "utf8");
    expect(verify(pub, sig, { path: path.join(FIX, "f.tar.gz") }).trustedComment).toContain("file:f.tar.gz");
    expect(parsePublicKey(pub).keyId).toBe("c58f8936ab2cd520");
    expect(() => verify(pub, sig, Buffer.from("something else"))).toThrow(/doesn't match/);
  });

  it("refuses another key's signature and a changed trusted comment", () => {
    const a = makeKey(), b = makeKey();
    const data = build("1");
    expect(() => verify(a.pub, a.sign(data), data)).not.toThrow();
    expect(() => verify(b.pub, a.sign(data), data)).toThrow(/different key/);
    const text = Buffer.from(a.sign(data), "base64").toString("utf8").replace("file:x", "file:y");
    expect(() => verify(a.pub, text, data)).toThrow(/trusted comment/);
  });
});

describe("versions and file types", () => {
  it("orders versions like semver", () => {
    expect(compareVersions("0.5.0", "0.4.10")).toBe(1);
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("1.0.0-beta.2", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.10")).toBe(-1);
    expect(compareVersions("1.0.0+build", "1.0.0")).toBe(0);
  });
});

describe("the update store and its routes", () => {
  let root: string, db: DB, app: FastifyInstance, key: ReturnType<typeof makeKey>;
  let mum: { cookies: Record<string, string>; headers: Record<string, string> }, kid: typeof mum;

  const devWas = config.devLogin;
  beforeEach(async () => {
    config.devLogin = true;
    root = fs.mkdtempSync(path.join(os.tmpdir(), "kith-updates-"));
    db = openDb(":memory:");
    key = makeKey();
    app = Fastify();
    await app.register(cookie);
    registerAuth(app, db);
    registerUpdates(app, db, { dir: root, publicKey: () => key.pub });
    mum = { cookies: { kith_sid: createSession(db, { sub: "dev:parent", role: "parent", name: "Alex" }) }, headers: { "x-kith": "1" } };
    kid = { cookies: { kith_sid: createSession(db, { sub: "dev:child", role: "child", name: "Sam" }) }, headers: { "x-kith": "1" } };
  });
  afterEach(() => { config.devLogin = devWas; fs.rmSync(root, { recursive: true, force: true }); });

  const upload = (body: Buffer, q: Record<string, string>, o: { sig?: string; who?: typeof mum; type?: string; xkith?: boolean } = {}) => {
    const who = o.who ?? mum;
    const headers: Record<string, string> = { "content-type": o.type ?? UPLOAD_TYPE };
    if (o.xkith !== false) headers["x-kith"] = "1";
    if (o.sig) headers["x-kith-signature"] = o.sig;
    return app.inject({ method: "POST", url: `/api/parent/updates/upload?${new URLSearchParams({ app: "child", target: "darwin", arch: "universal", ...q })}`, cookies: who.cookies, headers, payload: body });
  };

  it("takes a signed build from the parent and hands it to the apps", async () => {
    const b = build("0.5.0");
    const r = await upload(b, { version: "0.5.0", notes: "New things", name: "Kith.app.tar.gz" }, { sig: key.sign(b) });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ version: "0.5.0", current: "0.5.0", platforms: ["darwin-aarch64", "darwin-x86_64"] });

    const feed = await app.inject({ url: "/api/public/updates/child/darwin/aarch64/latest.json?current=0.4.1", headers: { host: "192.168.1.20:8787" } });
    expect(feed.statusCode).toBe(200);
    const f = feed.json();
    expect(f).toMatchObject({ version: "0.5.0", notes: "New things", signature: key.sign(b).length ? expect.any(String) : "" });
    expect(f.url).toBe("http://192.168.1.20:8787/api/public/updates/child/files/0.5.0/darwin-universal/Kith.app.tar.gz");
    expect(() => verify(key.pub, f.signature, b)).not.toThrow();

    const file = await app.inject({ url: new URL(f.url).pathname });
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.equals(b)).toBe(true);
    expect(file.headers["cache-control"]).toContain("immutable");

    // Up to date: nothing to do. Unknown platform: nothing either.
    expect((await app.inject({ url: "/api/public/updates/child/darwin/x86_64/latest.json?current=0.5.0" })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/public/updates/child/windows/x86_64/latest.json?current=0.1.0" })).statusCode).toBe(204);
    expect((await app.inject({ url: "/api/public/updates/child/plan9/x86_64/latest.json" })).statusCode).toBe(404);

    const all = (await app.inject({ url: "/api/public/updates/child/latest.json" })).json();
    expect(Object.keys(all.platforms)).toEqual(["darwin-aarch64", "darwin-x86_64"]);

    // The parent sees what's there and what the app last reported.
    const view = (await app.inject({ url: "/api/parent/updates", cookies: mum.cookies })).json();
    const child = view.apps.find((x: { app: string }) => x.app === "child");
    expect(view.key).toMatchObject({ configured: true, usable: true });
    expect(child.current).toBe("0.5.0");
    expect(child.reported).toEqual(expect.arrayContaining([
      expect.objectContaining({ platform: "darwin-aarch64", version: "0.4.1", upToDate: false }),
      expect.objectContaining({ platform: "darwin-x86_64", version: "0.5.0", upToDate: true }),
    ]));
  });

  it("refuses builds that aren't signed with the family's key, aren't newer, or aren't builds", async () => {
    const other = makeKey();
    const b = build("a");
    const bad = await upload(b, { version: "0.5.0" }, { sig: other.sign(b) });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toMatch(/signature/);
    expect((await upload(b, { version: "0.5.0" })).statusCode).toBe(400); // no .sig
    const txt = Buffer.from("#!/bin/sh\necho hi\n");
    expect((await upload(txt, { version: "0.5.0" }, { sig: key.sign(txt) })).statusCode).toBe(415);
    expect((await upload(b, { version: "five" }, { sig: key.sign(b) })).statusCode).toBe(400);
    expect((await upload(b, { version: "0.5.0", app: "../etc" }, { sig: key.sign(b) })).statusCode).toBe(400);

    expect((await upload(b, { version: "0.5.0" }, { sig: key.sign(b) })).statusCode).toBe(200);
    const same = await upload(b, { version: "0.5.0" }, { sig: key.sign(b) });
    expect(same.statusCode).toBe(409);
    const older = build("old");
    expect((await upload(older, { version: "0.4.9" }, { sig: key.sign(older) })).statusCode).toBe(409);
    // A different platform of the same version is fine.
    const win = Buffer.concat([Buffer.from("MZ"), crypto.randomBytes(100)]);
    expect((await upload(win, { version: "0.5.0", app: "rn-desktop", target: "windows", arch: "x86_64" }, { sig: key.sign(win) })).statusCode).toBe(200);
    // Nothing failed left files behind.
    expect(fs.readdirSync(incomingDir(root))).toEqual([]);
  });

  it("is for the parent only, with the X-Kith header and the upload type", async () => {
    const b = build("x");
    expect((await upload(b, { version: "0.5.0" }, { sig: key.sign(b), who: kid })).statusCode).toBe(403);
    expect((await upload(b, { version: "0.5.0" }, { sig: key.sign(b), xkith: false })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/parent/updates/upload?app=child&target=darwin&arch=universal&version=0.5.0", headers: { "x-kith": "1", "content-type": UPLOAD_TYPE }, payload: b })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/parent/updates", cookies: kid.cookies })).statusCode).toBe(403);
    expect((await upload(b, { version: "0.5.0" }, { sig: key.sign(b), type: "application/json" })).statusCode).not.toBe(200);
    expect(readIndex(root, "child").versions).toEqual([]);
  });

  it("takes one .tar holding the build and its .sig", async () => {
    const b = build("tar");
    const t = tar([["._Kith.app.tar.gz", Buffer.from("apple double")], ["Kith.app.tar.gz", b], ["Kith.app.tar.gz.sig", Buffer.from(key.sign(b))]]);
    const r = await upload(t, { version: "0.6.0" });
    expect(r.statusCode, r.body).toBe(200);
    const v = readIndex(root, "child").versions[0];
    expect(v.platforms["darwin-aarch64"].file).toBe("0.6.0/darwin-universal/Kith.app.tar.gz");
    expect(v.platforms["darwin-aarch64"].sha256).toBe(crypto.createHash("sha256").update(b).digest("hex"));
  });

  it("rolls back by making an older version current, and deletes old ones", async () => {
    for (const v of ["0.5.0", "0.6.0"]) {
      const b = build(v);
      expect((await upload(b, { version: v }, { sig: key.sign(b) })).statusCode).toBe(200);
    }
    const back = await app.inject({ method: "POST", url: "/api/parent/updates/child/current", cookies: mum.cookies, headers: mum.headers, payload: { version: "0.5.0" } });
    expect(back.statusCode).toBe(200);
    const f = (await app.inject({ url: "/api/public/updates/child/darwin/aarch64/latest.json?current=0.6.0" })).json();
    expect(f).toMatchObject({ version: "0.5.0", rollback: true });
    expect((await app.inject({ url: "/api/public/updates/child/darwin/aarch64/latest.json?current=0.5.0" })).statusCode).toBe(204);

    // The current one can't be deleted; the other can, files and all.
    expect((await app.inject({ method: "DELETE", url: "/api/parent/updates/child/0.5.0", cookies: mum.cookies, headers: mum.headers })).statusCode).toBe(409);
    expect((await app.inject({ method: "DELETE", url: "/api/parent/updates/child/0.6.0", cookies: mum.cookies, headers: mum.headers })).statusCode).toBe(200);
    expect(fs.existsSync(path.join(root, "child/0.6.0"))).toBe(false);
    expect(readIndex(root, "child").versions.map((v) => v.version)).toEqual(["0.5.0"]);
    expect((await app.inject({ method: "POST", url: "/api/parent/updates/child/current", cookies: mum.cookies, headers: mum.headers, payload: { version: "0.6.0" } })).statusCode).toBe(404);
  });

  it("never serves anything outside the store", async () => {
    const b = build("s");
    await upload(b, { version: "0.5.0", name: "Kith.app.tar.gz" }, { sig: key.sign(b) });
    fs.writeFileSync(path.join(root, "secret.txt"), "no");
    fs.symlinkSync(path.join(root, "secret.txt"), path.join(root, "child/0.5.0/darwin-universal/link.tar.gz"));
    for (const url of [
      "/api/public/updates/child/files/0.5.0/darwin-universal/..%2F..%2F..%2Fsecret.txt",
      "/api/public/updates/child/files/0.5.0/..%2F..%2F/secret.txt",
      "/api/public/updates/..%2F/files/0.5.0/darwin-universal/Kith.app.tar.gz",
      "/api/public/updates/child/files/0.5.0/darwin-universal/link.tar.gz",
      "/api/public/updates/child/files/0.5.0/darwin-universal/.hidden",
      "/api/public/updates/child/files/0.5.0/darwin-universal/index.json",
    ]) {
      expect((await app.inject({ url })).statusCode, url).toBe(404);
    }
    expect(safeFile(root, "child", "0.5.0", "darwin-universal", "Kith.app.tar.gz")).not.toBeNull();
    expect(safeFile(root, "child", "0.5.0", "darwin-universal", "../../../secret.txt")).toBeNull();
    // The .sig is served too, for clients that fetch it on its own.
    expect((await app.inject({ url: "/api/public/updates/child/files/0.5.0/darwin-universal/Kith.app.tar.gz.sig" })).statusCode).toBe(200);
  });

  it("keeps reports bounded: known apps and platforms, real versions", async () => {
    await app.inject({ url: "/api/public/updates/made-up/darwin/aarch64/latest.json?current=1.0.0" });
    await app.inject({ url: "/api/public/updates/child/darwin/aarch64/latest.json?current=<script>" });
    await app.inject({ url: "/api/public/updates/parent/darwin/x86_64/latest.json?current=0.4.1" });
    const view = (await app.inject({ url: "/api/parent/updates", cookies: mum.cookies })).json();
    const reported = view.apps.flatMap((a: { app: string; reported: { version: string }[] }) => a.reported.map((r) => `${a.app}:${r.version}`));
    expect(reported).toEqual(["parent:0.4.1"]);
  });

  it("the shell helper does the same checks", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kith-cli-"));
    const b = build("cli");
    fs.writeFileSync(path.join(dir, "Kith-Parent.app.tar.gz"), b);
    fs.writeFileSync(path.join(dir, "Kith-Parent.app.tar.gz.sig"), key.sign(b));
    const args = ["--app", "parent", "--version", "0.7.0", "--file", path.join(dir, "Kith-Parent.app.tar.gz"), "--dir", root, "--pubkey", key.pub];
    expect(cli(args)).toBe(0);
    expect(cli(args)).toBe(1); // not newer
    expect(cli(["--app", "parent", "--version", "0.8.0", "--file", path.join(dir, "Kith-Parent.app.tar.gz"), "--dir", root, "--pubkey", makeKey().pub])).toBe(1);
    expect(readIndex(root, "parent").current).toBe("0.7.0");
    expect(fs.existsSync(path.join(dir, "Kith-Parent.app.tar.gz"))).toBe(true); // the original is left alone
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("unpacks the .tar that mac/build-all.sh makes with the system tar", () => {
    const out = path.join(root, "pair.tar");
    try {
      execFileSync("tar", ["--format", "ustar", "-cf", out, "f.tar.gz", "f.tar.gz.sig"], { cwd: FIX, env: { ...process.env, COPYFILE_DISABLE: "1" } });
    } catch {
      return; // no tar here
    }
    expect(detectKind(out)).toBe("tar");
    const pair = unpackPair(out, `${out}.build`);
    expect(pair.name).toBe("f.tar.gz");
    expect(fs.readFileSync(`${out}.build`).equals(fs.readFileSync(path.join(FIX, "f.tar.gz")))).toBe(true);
    expect(() => verify(fs.readFileSync(path.join(FIX, "k.pub"), "utf8"), pair.sig, { path: `${out}.build` })).not.toThrow();
  });

  it("works out file types and unpacks pairs", () => {
    const p = path.join(root, "t");
    fs.writeFileSync(p, build("k"));
    expect(detectKind(p)).toBe("gzip");
    fs.writeFileSync(p, tar([["a.tar.gz", build("k")], ["a.tar.gz.sig", Buffer.from("sig")]]));
    expect(detectKind(p)).toBe("tar");
    expect(unpackPair(p, `${p}.out`)).toEqual({ name: "a.tar.gz", sig: "sig" });
    fs.writeFileSync(p, tar([["a.tar.gz", build("k")], ["b.tar.gz", build("k")], ["a.sig", Buffer.from("sig")]]));
    expect(() => unpackPair(p, `${p}.out`)).toThrow(/one build/);
    expect(feedFor({ app: "child", current: null, versions: [] }, "darwin", "aarch64")).toBeNull();
    void addBuild;
  });
});
