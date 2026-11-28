// The phone layout: Pip in the header, chat, and the tab bar with "Grown-up?" always there.

import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Api, AppState, Me, Mood, Turn } from "@kith/core";
import { Avatar, doingWords } from "../components/Avatar";
import { HelpSheet } from "../components/HelpSheet";
import { ChatScreen } from "../screens/Chat";
import { colors } from "../theme";

const TABS = ["Chat", "Study", "Create", "Settings"];

export function PhoneShell(p: { api: Api; me: Me; state: AppState | null; mood: Mood; onTurn: (t: Turn) => void; onSignOut: () => void }) {
  const [help, setHelp] = useState(false);
  const name = p.me.profile.name || "Pip";
  return (
    <View style={s.app}>
      <View style={s.header}>
        <Avatar look={p.me.profile.look} mood={p.mood} size={44} />
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{name}</Text>
          <Text style={s.doing}>{doingWords(p.mood, false)}{p.state ? ` · ${Math.round(p.state.energy.percent)}% energy` : ""}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={p.onSignOut} hitSlop={8}><Text style={s.doing}>Sign out</Text></Pressable>
      </View>
      <ChatScreen api={p.api} me={p.me} onTurn={p.onTurn} onOpenHelp={() => setHelp(true)} multiline />
      <View style={s.tabs} accessibilityRole="tablist">
        {TABS.map((t, i) => (
          <View key={t} style={s.tab} accessibilityRole="tab" accessibilityState={{ selected: i === 0, disabled: i !== 0 }}>
            <Text style={[s.tabText, i === 0 ? { color: colors.text } : { opacity: 0.5 }]}>{t}</Text>
          </View>
        ))}
        <Pressable style={s.tab} accessibilityRole="button" onPress={() => setHelp(true)}>
          <Text style={[s.tabText, { color: colors.ember }]}>Grown-up?</Text>
        </Pressable>
      </View>
      <HelpSheet open={help} onClose={() => setHelp(false)} parentLabel={p.me.parentLabel} helplines={p.me.helplines} />
    </View>
  );
}

const s = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.hearth },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.lineSoft },
  name: { color: colors.text, fontSize: 17, fontWeight: "800" },
  doing: { color: colors.muted, fontSize: 13 },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.lineSoft, backgroundColor: colors.side },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  tabText: { color: colors.text3, fontSize: 12, fontWeight: "800" },
});
