// The desk's live-stream endpoints (only the Kith server can call them; same token as the rest):
//   GET  /browser/stream?maxW=&maxH=&quality=&everyNth=   one long response of framed messages
//   POST /browser/stream/tune {maxW,maxH,quality,everyNth} changes the picture size and quality
//   POST /browser/input {events:[…]}                       a batch of pointer, wheel, key and text events
// See docs/desk.md for the format.

import type http from "node:http";
import { subscribe, tune } from "./screencast.js";
import { dispatch, InputError, parseEvents } from "./input.js";

type Send = (res: http.ServerResponse, code: number, body: unknown) => void;
type ReadJson = (req: http.IncomingMessage) => Promise<Record<string, unknown>>;

/** Handles the live routes; returns false for anything else. */
export async function handleLive(req: http.IncomingMessage, res: http.ServerResponse, parts: string[], url: URL, send: Send, readJson: ReadJson): Promise<boolean> {
  if (parts[0] !== "browser") return false;
  if (parts[1] === "stream" && !parts[2] && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    req.socket.setNoDelay(true);
    const q = Object.fromEntries(url.searchParams);
    const off = subscribe(res, q);
    const end = () => off();
    // The response's close is the reliable signal that the Kith server went away.
    res.on("close", end);
    res.on("error", end);
    return true;
  }
  if (parts[1] === "stream" && parts[2] === "tune" && req.method === "POST") {
    send(res, 200, tune(await readJson(req)));
    return true;
  }
  if (parts[1] === "input" && req.method === "POST") {
    const b = await readJson(req);
    try {
      send(res, 200, await dispatch(parseEvents(b.events)));
    } catch (err) {
      send(res, err instanceof InputError ? 422 : 500, { error: (err as Error).message });
    }
    return true;
  }
  return false;
}
