// Sharing a file in chat from any device: the bytes go to POST /api/uploads (with progress, which
// fetch can't report for uploads, so this uses XMLHttpRequest), and the server says what it is
// from its bytes. Documents come back as text; photos (only with a child-safety check set up) come
// back as an id for the next message and a small thumbnail (browsers can't show HEIC themselves).

import { ApiError, OFFLINE_WORDS } from "../api";
import { appHint } from "./appHint";
import { announceToldGrownUp, parseToldGrownUp } from "./worry";

/** The same limit as the server's. */
export const UPLOAD_LIMIT = 20 * 1024 * 1024;

export type Attachment =
  | { kind: "document"; name: string; text: string; truncated: boolean }
  | { kind: "image"; id: string; name: string; thumb: string; width: number; height: number };

const DOC_EXT = [".pdf", ".docx", ".odt", ".rtf", ".txt", ".md", ".markdown", ".csv", ".html", ".htm"];
const DOC_MIME = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.oasis.opendocument.text", "application/rtf", "text/rtf", "text/plain", "text/markdown", "text/csv", "text/html"];
const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif"];
const IMAGE_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"];

/** How it shows in the chat (the server stores the same): "📄 name" or "🖼️ name". */
export function attachmentMarker(a: Attachment): string {
  return a.kind === "image" ? `🖼️ ${a.name}` : `📄 ${a.name}`;
}

/** What the file picker offers (the server still decides from the bytes). */
export function acceptFor(kind: "document" | "image"): string {
  return kind === "image" ? [...IMAGE_EXT, ...IMAGE_MIME].join(",") : [...DOC_EXT, ...DOC_MIME].join(",");
}

/** A photo she sent, when the grown-up OKs photos first (the server keeps it on her message's meta). */
export type PhotoState = "waiting" | "approved" | "declined" | "expired";

/** The line under her message, kindly worded. */
export function photoStateWords(state: PhotoState, parent: string, companion: string): string {
  switch (state) {
    case "waiting": return `Waiting for ${parent} to OK it`;
    case "approved": return `${parent} OK’d it, so ${companion} can see it`;
    case "declined": return `${parent} didn’t OK this one, so ${companion} hasn’t seen it`;
    case "expired": return `Deleted before ${parent} could look. You can share it again`;
  }
}

/** The photo's state from a message's meta, if it has one. */
export function photoStateOf(meta: string | null): PhotoState | null {
  if (!meta || !meta.includes("\"photo\"")) return null;
  try {
    const s = (JSON.parse(meta) as { photo?: { state?: string } }).photo?.state;
    return s === "waiting" || s === "approved" || s === "declined" || s === "expired" ? s : null;
  } catch {
    return null;
  }
}

/** A guess from the name and type, only to say "photos are off" before uploading anything. */
export function looksLikeImage(f: { name: string; type: string }): boolean {
  const n = f.name.toLowerCase();
  return f.type.startsWith("image/") || IMAGE_EXT.some((e) => n.endsWith(e));
}

/** Something to say before uploading, or null if it can go. */
export function preflight(f: { name: string; type: string; size: number }, imagesOn: boolean, imagesReason: string): string | null {
  if (f.size === 0) return "That file is empty.";
  if (f.size > UPLOAD_LIMIT) return "That file is too big (the most is 20 MB).";
  if (looksLikeImage(f) && !imagesOn) return imagesReason || "Photos aren't switched on yet.";
  return null;
}

export function uploadFile(file: Blob & { name?: string }, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const base = (import.meta.env.VITE_KITH_API as string | undefined) ?? "";
    xhr.open("POST", `${base}/api/uploads`);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;
    xhr.setRequestHeader("X-Kith", "1");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Kith-Filename", encodeURIComponent(file.name ?? "file"));
    const hint = appHint();
    if (hint) xhr.setRequestHeader("X-Kith-App", hint);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.min(1, e.loaded / e.total)); };
    xhr.onload = () => {
      let j: Record<string, unknown> = {};
      try { j = JSON.parse(xhr.responseText || "{}"); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(j as unknown as Attachment);
      const told = parseToldGrownUp(xhr.status, j);
      if (told) return reject(new ApiError(announceToldGrownUp(told), xhr.status, "told-grown-up"));
      if (!j.error && [502, 503, 504].includes(xhr.status)) return reject(new ApiError(OFFLINE_WORDS, xhr.status, "offline"));
      if (xhr.status === 413) return reject(new ApiError("That file is too big (the most is 20 MB).", 413));
      reject(new ApiError(typeof j.error === "string" ? j.error : `Something went wrong (${xhr.status}).`, xhr.status, typeof j.code === "string" ? j.code : undefined));
    };
    xhr.onerror = () => reject(new ApiError(OFFLINE_WORDS, 0, "offline"));
    xhr.ontimeout = () => reject(new ApiError(OFFLINE_WORDS, 0, "timeout"));
    xhr.onabort = () => reject(Object.assign(new Error("Stopped."), { name: "AbortError" }));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}
