// The computer layout (docs/macos.md): a sidebar with Pip, its mood, energy and the sections; chat
// in the middle; Pip's desk on the right, "live from home". The same as the web app's desktop
// layout, as native views.

import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Api, AppState, Me, Mood, Turn } from "@kith/core";
import { Avatar, doingWords } from "../components/Avatar";
import { EnergyBar } from "../components/EnergyBar";
import { HelpSheet } from "../components/HelpSheet";
import { Small } from "../components/bits";
import { ChatScreen } from "../screens/Chat";
import { colors } from "../theme";

// The web app's NAV. Only Chat is native so far; the rest arrive phase by phase (docs/react-native.md).
const NAV: { key: string; label: string; sub?: boolean; ready?: boolean }[] = [
  { key: "chat", label: "Chat", ready: true },
  { key: "study", label: "Study" },
  { key: "languages", label: "Languages" },
  { key: "create", label: "Create" },
  { key: "stories", label: "Stories with a friend", sub: true },
  { key: "art", label: "Art", sub: true },
  { key: "oc", label: "OC workshop", sub: true },
  { key: "my-pip", label: "My Pip", sub: true },
  { key: "settings", label: "Settings" },
];

export function DesktopShell(p: { api: Api; me: Me; state: AppState | null; mood: Mood; onTurn: (t: Turn) => void; onSignOut: () => void }) {
  const [help, setHelp] = useState(false);
  const [section, setSection] = useState("chat");
  const name = p.me.profile.name || "Pip";
  const working = p.state?.desk.working;
  return (
    <View style={s.app}>
      <View style={s.sidebar} accessibilityRole="menu" accessibilityLabel="Sections">
        <Text style={s.brand}>Kith</Text>
        <View style={s.who}>
          <Avatar look={p.me.profile.look} mood={p.mood} size={64} />
          <View style={{ flex: 1 }}>
            <Text style={s.whoName}>{name}</Text>
            <Text style={s.whoDoing}>{doingWords(p.mood, false)}</Text>
          </View>
        </View>
        <EnergyBar energy={p.state?.energy ?? null} />
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 2, paddingVertical: 8 }}>
          {NAV.map((n) => {
            const on = n.key === section;
            const label = n.key === "my-pip" ? `My ${name}` : n.label;
            return (
              <Pressable key={n.key} accessibilityRole="menuitem" accessibilityState={{ selected: on, disabled: !n.ready }}
                accessibilityLabel={n.ready ? label : `${label}, coming soon`}
                onPress={() => n.ready && setSection(n.key)} style={[s.nav, n.sub && s.navSub, on && s.navOn, !n.ready && { opacity: 0.5 }]}>
                <Text style={[s.navText, n.sub && { fontSize: 14 }, on && { color: colors.text }]}>{label}</Text>
              </Pressable>
            );
          })}
          <Pressable accessibilityRole="button" onPress={() => setHelp(true)} style={s.nav}>
            <Text style={[s.navText, { color: colors.ember }]}>Grown-up?</Text>
          </Pressable>
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={p.onSignOut} style={s.nav}><Text style={[s.navText, { fontSize: 13 }]}>Sign out</Text></Pressable>
        <Small>{name} is an AI, not a person. It lives on your family’s home server.</Small>
      </View>

      <View style={s.main}>
        <View style={s.topbar}>
          <Avatar look={p.me.profile.look} mood={p.mood} size={40} />
          <View>
            <Text style={s.whoName}>{name}</Text>
            <Text style={s.whoDoing}>{doingWords(p.mood, false)}</Text>
          </View>
        </View>
        <ChatScreen api={p.api} me={p.me} onTurn={p.onTurn} onOpenHelp={() => setHelp(true)} />
      </View>

      <View style={s.aside} accessibilityLabel={`${name}’s desk`}>
        <Text style={s.asideTitle}>{name}’s desk</Text>
        <Small>live from home</Small>
        <View style={s.deskCard}>
          {working ? (
            <>
              <Text style={s.deskLine}>Working on: {working.title}</Text>
              <View style={s.track}><View style={[s.fill, { width: `${Math.round(working.progress * 100)}%` }]} /></View>
            </>
          ) : p.state?.desk.browsing ? (
            <Text style={s.deskLine}>Looking at: {p.state.desk.browsing.title}</Text>
          ) : (
            <Text style={s.deskLine}>The desk is quiet right now.</Text>
          )}
          <Small>Desk energy {Math.round(p.state?.desk.percent ?? 0)}%</Small>
        </View>
        <Small>The desk’s things and its live browser come to this panel in phase 3. Until then they’re in the web app.</Small>
      </View>

      <HelpSheet open={help} onClose={() => setHelp(false)} parentLabel={p.me.parentLabel} helplines={p.me.helplines} />
    </View>
  );
}

const s = StyleSheet.create({
  app: { flex: 1, flexDirection: "row", backgroundColor: colors.hearth },
  sidebar: { width: 264, backgroundColor: colors.side, borderRightWidth: 1, borderRightColor: colors.lineSoft, padding: 16, paddingTop: 36, gap: 14 },
  brand: { color: colors.text, fontSize: 22, fontWeight: "900" },
  who: { flexDirection: "row", alignItems: "center", gap: 12 },
  whoName: { color: colors.text, fontSize: 17, fontWeight: "800" },
  whoDoing: { color: colors.muted, fontSize: 13 },
  nav: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12 },
  navSub: { paddingLeft: 28, paddingVertical: 6 },
  navOn: { backgroundColor: colors.cardHi },
  navText: { color: colors.text3, fontSize: 15, fontWeight: "800" },
  main: { flex: 1, minWidth: 480 },
  topbar: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 28, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  aside: { width: 320, backgroundColor: colors.aside, borderLeftWidth: 1, borderLeftColor: colors.lineSoft, padding: 16, paddingTop: 36, gap: 10 },
  asideTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  deskCard: { padding: 14, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, gap: 8 },
  deskLine: { color: colors.text2, fontSize: 15 },
  track: { height: 6, borderRadius: 999, backgroundColor: colors.lineSoft, overflow: "hidden" },
  fill: { height: 6, backgroundColor: colors.lilac },
});
