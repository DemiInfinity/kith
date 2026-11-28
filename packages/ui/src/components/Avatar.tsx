// Pip's picture, for now: the look's emoji in a glowing circle, tinted by mood. The 2D SVG avatar
// (client/src/components/Avatar.tsx) comes over with react-native-svg in phase 2, and the 3D Pip
// with react-three-fiber in phase 4 (docs/react-native.md).

import { StyleSheet, Text, View } from "react-native";
import type { Look, Mood } from "@kith/core";
import { colors } from "../theme";

const FACE: Record<Look, string> = { buddy: "🙂", fox: "🦊", cat: "🐱", dragon: "🐲", robot: "🤖", star: "⭐️", frog: "🐸", owl: "🦉", panda: "🐼" };
const RING: Record<Mood, string> = { happy: colors.lilac, thinking: colors.cool, sleepy: colors.plum, resting: colors.faint, concerned: colors.ember };

export function Avatar({ look, mood, size = 56 }: { look: Look; mood: Mood; size?: number }) {
  return (
    <View accessible={false} style={[s.ring, { width: size, height: size, borderRadius: size / 2, borderColor: RING[mood] }]}>
      <Text style={{ fontSize: size * 0.52 }}>{FACE[look] ?? FACE.buddy}</Text>
    </View>
  );
}

/** What Pip is doing, in a few words (the web app's header line). */
export function doingWords(mood: Mood, sending: boolean): string {
  if (sending || mood === "thinking") return "thinking…";
  switch (mood) {
    case "sleepy": return "a bit sleepy";
    case "resting": return "resting";
    case "concerned": return "here for you";
    default: return "here with you";
  }
}

const s = StyleSheet.create({
  ring: { alignItems: "center", justifyContent: "center", backgroundColor: colors.cardHi, borderWidth: 3 },
});
