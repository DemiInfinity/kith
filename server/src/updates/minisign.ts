// Checks a minisign signature (what Tauri's update key makes: `cargo tauri signer sign`, or the
// build with TAURI_SIGNING_PRIVATE_KEY). Only checking: the server never has the private key and
// never signs anything (docs/updates.md › Signing).
//
// Tauri's formats, both base64 of minisign's text files:
//   public key (updatePublicKey / KITH_UPDATE_PUBLIC_KEY):
//     "untrusted comment: …\n" + base64("Ed" + key id (8) + Ed25519 public key (32))
//   .sig file:
//     "untrusted comment: …\n" + base64(alg (2) + key id (8) + signature (64)) + "\n"
//     "trusted comment: …\n" + base64(global signature (64))
// alg "ED" signs the file's BLAKE2b-512 hash (what Tauri makes), "Ed" the file itself (legacy).
// The global signature covers the signature and the trusted comment, so neither can be swapped.

import crypto from "node:crypto";
import fs from "node:fs";

export interface PublicKey { keyId: string; key: crypto.KeyObject }

const b64 = (s: string) => Buffer.from(s.trim(), "base64");

/** The base64 text file → its lines; accepts the raw text too. */
function lines(encoded: string): string[] {
  const t = encoded.trim();
  const text = t.startsWith("untrusted comment:") ? t : b64(t).toString("utf8");
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function ed25519(raw: Buffer): crypto.KeyObject {
  return crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
}

/** Parses Tauri's public key string. Throws on anything else. */
export function parsePublicKey(encoded: string): PublicKey {
  const l = lines(encoded);
  const keyLine = l.find((x) => !x.startsWith("untrusted comment:"));
  if (!keyLine) throw new Error("not a minisign public key");
  const raw = b64(keyLine);
  if (raw.length !== 42 || raw.subarray(0, 2).toString("latin1") !== "Ed") throw new Error("not a minisign Ed25519 public key");
  return { keyId: raw.subarray(2, 10).toString("hex"), key: ed25519(raw.subarray(10)) };
}

export interface Verified { trustedComment: string; keyId: string }

/** Checks `sigText` (the .sig file's contents) over `data` (bytes, or a file path, hashed in chunks). */
export function verify(publicKey: string | PublicKey, sigText: string, data: Buffer | { path: string }): Verified {
  const pk = typeof publicKey === "string" ? parsePublicKey(publicKey) : publicKey;
  const l = lines(sigText);
  if (l.length < 4 || !l[0].startsWith("untrusted comment:") || !l[2].startsWith("trusted comment:")) throw new Error("not a minisign signature");
  const sig = b64(l[1]);
  if (sig.length !== 74) throw new Error("not a minisign signature");
  const alg = sig.subarray(0, 2).toString("latin1");
  const keyId = sig.subarray(2, 10).toString("hex");
  if (keyId !== pk.keyId) throw new Error(`signed with a different key (${keyId}, not ${pk.keyId})`);
  let message: Buffer;
  if (alg === "ED") {
    const h = crypto.createHash("blake2b512");
    if (Buffer.isBuffer(data)) h.update(data);
    else {
      const fd = fs.openSync(data.path, "r");
      try {
        const buf = Buffer.alloc(1 << 20);
        let n: number;
        while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
      } finally { fs.closeSync(fd); }
    }
    message = h.digest();
  } else if (alg === "Ed") {
    message = Buffer.isBuffer(data) ? data : fs.readFileSync(data.path);
  } else {
    throw new Error("unknown signature algorithm");
  }
  if (!crypto.verify(null, message, pk.key, sig.subarray(10))) throw new Error("the signature doesn't match the file");
  const trusted = l[2].slice("trusted comment:".length).trim();
  const global = b64(l[3]);
  if (global.length !== 64 || !crypto.verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, "utf8")]), pk.key, global)) {
    throw new Error("the signature's trusted comment has been changed");
  }
  return { trustedComment: trusted, keyId };
}
