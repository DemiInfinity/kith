// Adds a signed build to the update store from a shell: the same checks as the parent's upload
// (updates/store.ts), for when you'd rather not use the web page. Usually run through
// scripts/publish-update.mjs; see docs/updates.md › Publishing.
//
//   node dist/updates/cli.js --app child --target darwin --arch universal --version 0.5.0 \
//     --file Kith.app.tar.gz [--sig Kith.app.tar.gz.sig] [--notes "What's new"] [--dir /data/updates] \
//     [--pubkey <key> | --pubkey-file k.pub] [--not-current]
//   node dist/updates/cli.js --list --app child [--dir …]
//   node dist/updates/cli.js --current 0.4.1 --app child [--dir …]   (also how to roll back)

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { addBuild, configuredPublicKey, incomingDir, readIndex, setCurrent, UpdateError, updatesDir } from "./store.js";

export function main(argv = process.argv.slice(2)): number {
  const { values: a } = parseArgs({
    args: argv,
    options: {
      app: { type: "string" }, target: { type: "string", default: "darwin" }, arch: { type: "string", default: "universal" },
      version: { type: "string" }, file: { type: "string" }, sig: { type: "string" }, notes: { type: "string" },
      dir: { type: "string" }, pubkey: { type: "string" }, "pubkey-file": { type: "string" },
      "not-current": { type: "boolean", default: false }, list: { type: "boolean", default: false }, current: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (a.help || !a.app) {
    console.log("usage: publish-update --app child|parent|rn-desktop --version 1.2.3 --file BUILD [--sig BUILD.sig] [--target darwin] [--arch universal] [--notes …] [--dir …] [--pubkey … | --pubkey-file …]\n       publish-update --app child --list | --current 1.2.3");
    return a.help ? 0 : 2;
  }
  const root = path.resolve(a.dir ?? updatesDir());
  try {
    if (a.list) {
      const idx = readIndex(root, a.app);
      for (const v of idx.versions) console.log(`${v.version === idx.current ? "*" : " "} ${v.version}  ${Object.keys(v.platforms).join(", ")}  ${v.pub_date}`);
      return 0;
    }
    if (a.current) {
      setCurrent(root, a.app, a.current);
      console.log(`${a.app}: ${a.current} is now current`);
      return 0;
    }
    if (!a.version || !a.file) throw new UpdateError(2, "--version and --file are needed");
    const publicKey = (a.pubkey ?? (a["pubkey-file"] ? fs.readFileSync(a["pubkey-file"], "utf8") : configuredPublicKey())).trim();
    const sigPath = a.sig ?? `${a.file}.sig`;
    const signature = fs.existsSync(sigPath) ? fs.readFileSync(sigPath, "utf8") : undefined;
    // addBuild moves its file into place, so give it a copy.
    const tmp = path.join(incomingDir(root), `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.part`);
    fs.copyFileSync(a.file, tmp);
    const out = addBuild(root, {
      app: a.app, target: a.target!, arch: a.arch!, version: a.version, notes: a.notes, name: path.basename(a.file),
      file: tmp, signature, publicKey, makeCurrent: !a["not-current"],
    });
    console.log(`${a.app} ${out.version} stored for ${out.platforms.join(", ")} in ${root}${out.current === out.version ? " (current)" : ""}`);
    return 0;
  } catch (e) {
    console.error(`error: ${(e as Error).message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]).replace(/\.ts$/, ".js") === fileURLToPath(import.meta.url).replace(/\.ts$/, ".js")) {
  process.exitCode = main();
}
