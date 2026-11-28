// Signing in: the provider in the system's sign-in sheet (passkeys work there), the same 4-digit
// code here and on the "Finish signing in?" page, and the session collected with the app's own
// secret. See @kith/core nativeAuth.ts and server/src/auth-native.ts.

import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import {
  ApiError, checkServer, devNativeSignIn, signInWords, startNativeSignIn, waitForNativeSession,
  type NativeSession, type SignInInfo,
} from "@kith/core";
import { Button, Card, Small, Title } from "../components/bits";
import { usePlatform } from "../platform";
import { colors } from "../theme";

export function SignIn(p: { server: string; note?: string; onSignedIn: (s: NativeSession) => void; onChangeServer?: () => void }) {
  const platform = usePlatform();
  const [info, setInfo] = useState<SignInInfo | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => {
    checkServer(p.server).then(setInfo).catch((e) => setError((e as Error).message));
    return () => stop.current?.abort();
  }, [p.server]);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    stop.current?.abort();
    const ctrl = new AbortController();
    stop.current = ctrl;
    try {
      const s = await startNativeSignIn(p.server, { app: platform.app, device: platform.device }, { randomBytes: platform.randomBytes });
      setCode(s.code);
      // Keep looking while the sheet is open; when it closes, look once more and then stop.
      const waiting = waitForNativeSession(p.server, s, { signal: ctrl.signal });
      waiting.catch(() => undefined); // handled below; this only stops an "unhandled" warning if the sheet fails first
      const sheet = platform.openAuthSession(s.loginUrl, s.callbackScheme).then((r) => {
        if (r.type === "callback") {
          const result = /[?&]result=([^&#]+)/.exec(r.url)?.[1];
          if (result && result !== "done") { ctrl.abort(); throw new ApiError(signInWords(decodeURIComponent(result)), 403, result); }
        }
        // Give the last look a moment, then stop if nothing came.
        setTimeout(() => ctrl.abort(), r.type === "callback" ? 10_000 : 2_500);
      });
      const session = await Promise.race([waiting, sheet.then(() => waiting)]);
      p.onSignedIn(session);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "cancelled" ? null : (e as Error).message);
    } finally {
      setBusy(false);
      setCode(null);
    }
  };

  const dev = async (role: "child" | "parent") => {
    setBusy(true);
    try { p.onSignedIn(await devNativeSignIn(p.server, role)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const appName = platform.app === "parent" ? "Kith Parent" : "Kith";
  return (
    <ScrollView style={{ backgroundColor: colors.hearth }} contentContainerStyle={s.wrap}>
      <View style={s.col}>
        <Title>{appName}</Title>
        {!!p.note && <Small>{p.note}</Small>}
        <Card>
          {code ? (
            <>
              <Text style={s.lead}>Finish signing in in the window that opened.</Text>
              <Small>When it asks “Finish signing in?”, check it shows this code:</Small>
              <Text accessibilityLabel={`Code ${code.split("").join(" ")}`} style={s.code}>{code}</Text>
              <Small>If the code is different, press No there.</Small>
            </>
          ) : (
            <Small>Sign in with your family’s account. It opens in a separate window, then comes back here.</Small>
          )}
          {!!error && <Small tone="danger">{error}</Small>}
          {info?.oidc && <Button label={`Sign in${info.label ? ` with ${info.label}` : ""}`} onPress={() => void signIn()} busy={busy && !!code} disabled={busy} />}
          {info && !info.oidc && !info.dev && <Small>Sign-in isn’t set up on this server yet. Ask your grown-up.</Small>}
          {info?.dev && (
            <View style={{ gap: 8 }}>
              <Small>This is a test server (dev sign-in is on).</Small>
              <Button kind="ghost" label="Try as the child" onPress={() => void dev("child")} disabled={busy} />
              <Button kind="ghost" label="Try as the parent" onPress={() => void dev("parent")} disabled={busy} />
            </View>
          )}
        </Card>
        <Small>Home: {p.server}</Small>
        {p.onChangeServer && <Button kind="ghost" label="Change server" onPress={p.onChangeServer} disabled={busy} />}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  col: { width: "100%", maxWidth: 440, gap: 16 },
  lead: { color: colors.text, fontSize: 17, fontWeight: "800" },
  code: { color: colors.text, fontSize: 40, fontWeight: "900", letterSpacing: 12, textAlign: "center", paddingVertical: 8, backgroundColor: colors.card2, borderRadius: 12 },
});
