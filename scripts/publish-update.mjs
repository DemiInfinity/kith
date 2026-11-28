#!/usr/bin/env node
// Adds a signed app build to the home server's update store from a shell (docs/updates.md ›
// Publishing). The parent view's App updates section does the same from the web page.
//
//   node scripts/publish-update.mjs --app child --version 0.5.0 --file mac/dist/Kith.app.tar.gz \
//     --dir /path/to/data/updates [--notes "What's new"]
//   node scripts/publish-update.mjs --mac --version 0.5.0 --dir …      (both Mac apps from mac/dist)
//
// The .sig next to the file is used (or --sig). The signature must verify against the update
// public key: --pubkey, --pubkey-file, KITH_UPDATE_PUBLIC_KEY, or updatePublicKey in
// mac/kith.config.json. Nothing is signed here. Runs server/dist/updates/cli.js when the server is
// built, otherwise its source with tsx.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = path.join(repo, "server/dist/updates/cli.js");
const source = path.join(repo, "server/src/updates/cli.ts");

function run(args, env) {
  let entry = built, pre = [];
  if (!fs.existsSync(built)) {
    // The server's own tsx (a dev dependency), wherever npm put it.
    try { pre = [createRequire(path.join(repo, "server/package.json")).resolve("tsx/cli")]; } catch {
      console.error("Build the server first (npm run build -w server), or npm install for tsx.");
      return 1;
    }
    entry = source;
  }
  const r = spawnSync(process.execPath, [...pre, entry, ...args], { stdio: "inherit", env });
  if (r.error) { console.error(r.error.message); return 1; }
  return r.status ?? 1;
}

const args = process.argv.slice(2);
const env = { ...process.env };
if (!env.KITH_UPDATE_PUBLIC_KEY && !args.includes("--pubkey") && !args.includes("--pubkey-file")) {
  try {
    const key = JSON.parse(fs.readFileSync(path.join(repo, "mac/kith.config.json"), "utf8")).updatePublicKey;
    if (key) env.KITH_UPDATE_PUBLIC_KEY = key;
  } catch { /* no config: the key must come another way */ }
}

const mac = args.indexOf("--mac");
if (mac >= 0) {
  const rest = args.filter((_, i) => i !== mac);
  const dist = path.join(repo, "mac/dist");
  let status = 0;
  for (const [app, file] of [["child", "Kith.app.tar.gz"], ["parent", "Kith-Parent.app.tar.gz"]]) {
    status ||= run(["--app", app, "--target", "darwin", "--arch", "universal", "--file", path.join(dist, file), ...rest], env);
  }
  process.exit(status);
}
process.exit(run(args, env));
