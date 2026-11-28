// Where a native app is: finding its server, signing in, or signed in (with an API client). The
// server address and session live in the platform's secure store between launches.

import { useCallback, useEffect, useMemo, useState } from "react";
import { STORE_KEYS, loadSaved, nativeApi, nativeSignOut, type Api, type NativeSession } from "@kith/core";
import { usePlatform } from "./platform";

export type Phase =
  | { name: "loading" }
  | { name: "server" }
  | { name: "signin"; server: string; note?: string }
  | { name: "ready"; server: string; token: string; role: "child" | "parent" };

export interface Session {
  phase: Phase;
  api: Api | null;
  chooseServer(url: string): Promise<void>;
  changeServer(): Promise<void>;
  signedIn(s: NativeSession): Promise<void>;
  signOut(): Promise<void>;
}

export function useSession(): Session {
  const platform = usePlatform();
  const { store } = platform;
  const [phase, setPhase] = useState<Phase>({ name: "loading" });

  useEffect(() => {
    let live = true;
    void loadSaved(store).then((s) => {
      if (!live) return;
      const server = platform.fixedServer ?? s.server;
      if (!server) setPhase({ name: "server" });
      else if (s.token && s.role) setPhase({ name: "ready", server, token: s.token, role: s.role });
      else setPhase({ name: "signin", server });
    }).catch(() => live && setPhase({ name: "server" }));
    return () => { live = false; };
  }, [store, platform.fixedServer]);

  const forget = useCallback(async () => {
    await store.delete(STORE_KEYS.token);
    await store.delete(STORE_KEYS.role);
  }, [store]);

  // The session ended on the server (signed out everywhere, expired, taken out of the config).
  const ended = useCallback(() => {
    void forget();
    setPhase((p) => (p.name === "ready" ? { name: "signin", server: p.server, note: "You’ve been signed out. Sign in again to carry on." } : p));
  }, [forget]);

  const api = useMemo(() => (phase.name === "ready" ? nativeApi({ server: phase.server, token: phase.token, app: platform.app, onSignedOut: ended }) : null),
    // Rebuilt only when the session itself changes (not on every phase object).
    [phase.name === "ready" ? phase.token : null, phase.name === "ready" ? phase.server : null]);

  return {
    phase,
    api,
    async chooseServer(url) {
      await store.set(STORE_KEYS.server, url);
      setPhase({ name: "signin", server: url });
    },
    async changeServer() {
      if (platform.fixedServer) return;
      await forget();
      await store.delete(STORE_KEYS.server);
      setPhase({ name: "server" });
    },
    async signedIn(s) {
      if (phase.name !== "signin") return;
      await store.set(STORE_KEYS.token, s.token);
      await store.set(STORE_KEYS.role, s.role);
      setPhase({ name: "ready", server: phase.server, token: s.token, role: s.role });
    },
    async signOut() {
      if (phase.name !== "ready") return;
      await nativeSignOut(phase.server, phase.token);
      await forget();
      setPhase({ name: "signin", server: phase.server });
    },
  };
}
