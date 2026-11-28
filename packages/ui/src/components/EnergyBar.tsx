import { StyleSheet, Text, View } from "react-native";
import type { Energy } from "@kith/core";
import { colors } from "../theme";

const WORDS: Record<Energy["mode"], string> = { full: "Full power", low: "Low power", resting: "Resting" };

/** Pip's energy: the same three states as the web app's sidebar. */
export function EnergyBar({ energy }: { energy: Energy | null }) {
  if (!energy) return null;
  const pct = Math.max(0, Math.min(100, Math.round(energy.percent)));
  const tint = energy.mode === "full" ? colors.ember : energy.mode === "low" ? colors.cool : colors.faint;
  return (
    <View accessible accessibilityLabel={`Energy: ${WORDS[energy.mode]}, ${pct} percent`} style={[s.box, { borderColor: tint }]}>
      <View style={s.row}>
        <Text style={s.label}>{WORDS[energy.mode]}</Text>
        <Text style={s.label}>{pct}%</Text>
      </View>
      <View style={s.track}><View style={[s.fill, { width: `${pct}%`, backgroundColor: tint }]} /></View>
    </View>
  );
}

const s = StyleSheet.create({
  box: { padding: 12, borderRadius: 16, borderWidth: 1.5, backgroundColor: colors.card, gap: 8 },
  row: { flexDirection: "row", justifyContent: "space-between" },
  label: { color: colors.text2, fontSize: 13, fontWeight: "800" },
  track: { height: 8, borderRadius: 999, backgroundColor: colors.lineSoft, overflow: "hidden" },
  fill: { height: 8, borderRadius: 999 },
});
