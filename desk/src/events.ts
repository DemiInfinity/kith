// A tiny signal between the browser and the live stream: "something people can see changed"
// (a tab opened or closed, the active tab, the page, the pointer, who's driving, or the browser
// starting or going to sleep). The stream reads the new state itself; the signal carries nothing.

import { EventEmitter } from "node:events";

export const deskEvents = new EventEmitter();
deskEvents.setMaxListeners(50);

export const changed = () => { deskEvents.emit("change"); };

/**
 * The screencast's latest picture (a base64 JPEG, as Chromium sends it), while one is running.
 * The browser uses it for its saved live picture instead of taking a screenshot of its own.
 */
export const cast = { on: false, frame: "" };
