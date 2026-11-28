// "Grown-up?": the helplines and the grown-up, always one tap away (the web app's HelpSheet). It's
// in the first slice on purpose: no native screen that lets her chat ships without it.

import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Helpline } from "@kith/core";
import { colors } from "../theme";
import { Button } from "./bits";

export function HelpSheet(p: { open: boolean; onClose: () => void; parentLabel: string; helplines: Helpline[] }) {
  return (
    // An overlay rather than <Modal>, which react-native-macos only partly supports.
    !p.open ? null : (
      <View style={s.scrim}>
        <View style={s.sheet} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={s.h}>Need a grown-up?</Text>
          <Text style={s.p}>You can always talk to {p.parentLabel || "your grown-up"}. If you’re not safe right now, call one of these.</Text>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>
            {p.helplines.map((h) => (
              <Pressable key={`${h.name}-${h.number}`} accessibilityRole="button" accessibilityLabel={`Call ${h.name}, ${h.number}`}
                onPress={() => void Linking.openURL(`tel:${h.number.replace(/[^\d+]/g, "")}`).catch(() => undefined)}
                style={[s.line, h.kind === "emergency" && { borderColor: colors.ember }]}>
                <Text style={s.name}>{h.name}</Text>
                <Text style={s.num}>{h.number}</Text>
                {!!h.sub && <Text style={s.sub}>{h.sub}</Text>}
              </Pressable>
            ))}
          </ScrollView>
          <Button label="Close" kind="ghost" onPress={p.onClose} />
        </View>
      </View>
    )
  );
}

const s = StyleSheet.create({
  scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 10, backgroundColor: "rgba(10,6,9,0.7)", alignItems: "center", justifyContent: "center", padding: 16 },
  sheet: { width: "100%", maxWidth: 460, padding: 20, borderRadius: 22, backgroundColor: colors.hearth, borderWidth: 1, borderColor: colors.line, gap: 12 },
  h: { color: colors.text, fontSize: 22, fontWeight: "800" },
  p: { color: colors.text2, fontSize: 15, lineHeight: 21 },
  line: { padding: 12, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, gap: 2 },
  name: { color: colors.text, fontSize: 16, fontWeight: "800" },
  num: { color: colors.lilac, fontSize: 16, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: 13 },
});
