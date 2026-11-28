// What a native app keeps between launches: the server address and the session token. The token
// goes in the platform's secure store (the Keychain on Apple, the Keystore on Android), never in
// plain storage. The app passes its own store in.

import { createApi, type Api, type ApiConfig } from "./http";
import type { AppHint } from "./types";

export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export const STORE_KEYS = { server: "kith.server", token: "kith.session", role: "kith.role" } as const;

export interface Saved { server: string | null; token: string | null; role: "child" | "parent" | null }

export async function loadSaved(store: SecureStore): Promise<Saved> {
  const [server, token, role] = await Promise.all([store.get(STORE_KEYS.server), store.get(STORE_KEYS.token), store.get(STORE_KEYS.role)]);
  return { server, token, role: role === "child" || role === "parent" ? role : null };
}

/** An API client for a native app: the saved server, the bearer token, the app's own hint. */
export function nativeApi(o: { server: string; token: string; app: AppHint } & Pick<ApiConfig, "fetch" | "onSignedOut" | "onToldGrownUp">): Api {
  return createApi({
    baseUrl: () => o.server,
    credentials: "omit",
    headers: () => ({ Authorization: `Bearer ${o.token}`, "X-Kith-App": o.app }),
    fetch: o.fetch,
    onSignedOut: o.onSignedOut,
    onToldGrownUp: o.onToldGrownUp,
  });
}
