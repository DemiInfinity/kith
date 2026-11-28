// Who's signed in (/api/me) and how Pip is (/api/state: energy, the desk), refreshed every 30
// seconds and after each chat turn, as the web app's shell does.

import { useCallback, useEffect, useState } from "react";
import { isAbort, type Api, type AppState, type Me, type Mood, type Turn } from "@kith/core";

export function useHome(api: Api) {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [mood, setMood] = useState<Mood>("happy");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [m, s] = await Promise.all([api<Me>("/api/me", { signal }), api<AppState>("/api/state", { signal })]);
      setMe(m);
      setState(s);
      setError(null);
    } catch (e) {
      if (!isAbort(e)) setError((e as Error).message);
    }
  }, [api]);

  useEffect(() => {
    const ctrl = new AbortController();
    void refresh(ctrl.signal);
    const t = setInterval(() => void refresh(ctrl.signal), 30_000);
    return () => { ctrl.abort(); clearInterval(t); };
  }, [refresh]);

  const onTurn = useCallback((t: Turn) => {
    setMood(t.mood);
    setState((s) => (s ? { ...s, energy: t.energy } : s));
  }, []);

  return { me, state, mood, error, refresh, onTurn };
}
