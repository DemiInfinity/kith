// The whole native app, shared by desktop and phone: find home, sign in, then the shell for this
// device. Each app only supplies its platform (platform.tsx).

import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { Api } from "@kith/core";
import { Button, Small } from "./components/bits";
import { PlatformProvider, usePlatform, type KithPlatform } from "./platform";
import { ServerSetup } from "./screens/ServerSetup";
import { SignIn } from "./screens/SignIn";
import { DesktopShell } from "./shells/DesktopShell";
import { PhoneShell } from "./shells/PhoneShell";
import { colors } from "./theme";
import { useHome } from "./useHome";
import { useSession } from "./useSession";

function Home({ api, onSignOut }: { api: Api; onSignOut: () => void }) {
  const platform = usePlatform();
  const home = useHome(api);
  if (!home.me) {
    return (
      <View style={s.center}>
        {home.error ? (
          <View style={{ gap: 12, maxWidth: 420 }}>
            <Text style={s.text}>{home.error}</Text>
            <Button label="Try again" onPress={() => void home.refresh()} />
          </View>
        ) : <ActivityIndicator color={colors.lilac} />}
      </View>
    );
  }
  if (home.me.role === "parent") {
    // Kith Parent's screens move over in phase 5; the parent view stays in the web app until then.
    return (
      <View style={s.center}>
        <View style={{ gap: 12, maxWidth: 440 }}>
          <Text style={s.text}>Hello, {home.me.name || "grown-up"}.</Text>
          <Small>The parent view isn’t in the native app yet. Use Kith Parent on the web for now.</Small>
          <Button kind="ghost" label="Sign out" onPress={onSignOut} />
        </View>
      </View>
    );
  }
  const Shell = platform.layout === "desktop" ? DesktopShell : PhoneShell;
  return <Shell api={api} me={home.me} state={home.state} mood={home.mood} onTurn={home.onTurn} onSignOut={onSignOut} />;
}

function Root() {
  const platform = usePlatform();
  const session = useSession();
  const { phase } = session;
  switch (phase.name) {
    case "loading": return <View style={s.center}><ActivityIndicator color={colors.lilac} /></View>;
    case "server": return <ServerSetup onChosen={(url) => void session.chooseServer(url)} />;
    case "signin": return (
      <SignIn server={phase.server} note={phase.note} onSignedIn={(x) => void session.signedIn(x)}
        onChangeServer={platform.fixedServer ? undefined : () => void session.changeServer()} />
    );
    case "ready": return session.api ? <Home api={session.api} onSignOut={() => void session.signOut()} /> : null;
  }
}

export function KithApp({ platform }: { platform: KithPlatform }) {
  return (
    <PlatformProvider value={platform}>
      <View style={{ flex: 1, backgroundColor: colors.hearth }}><Root /></View>
    </PlatformProvider>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: colors.hearth },
  text: { color: colors.text, fontSize: 18, fontWeight: "800" },
});
