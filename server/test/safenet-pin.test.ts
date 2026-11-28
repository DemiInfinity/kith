import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardedFetch } from "../src/connections/safeNet.js";

let server: http.Server;
let port = 0;
beforeAll(async () => {
  server = http.createServer((_req, res) => { res.end("pinned ok"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("connector requests are pinned to the checked address", () => {
  it("connects to the address the check saw, not a fresh DNS lookup", async () => {
    // "rebind.invalid" can never resolve through real DNS: this only works if the connection
    // uses the address the check resolved.
    const f = guardedFetch({ allowLan: true, resolve: async () => ["127.0.0.1"] });
    const r = await f(`http://rebind.invalid:${port}/mcp`);
    expect(await r.text()).toBe("pinned ok");
  });

  it("still refuses a name that resolves somewhere blocked", async () => {
    const f = guardedFetch({ allowLan: true, resolve: async () => ["169.254.169.254"] });
    await expect(f(`http://rebind.invalid:${port}/`)).rejects.toThrow(/never connects/);
  });
});
