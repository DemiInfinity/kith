// Small shared pieces: buttons, a text field, a card, a title. Plain React Native views only, so
// they work the same on macOS, iOS and Android.

import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { colors, radius } from "../theme";

export function Button(p: { label: string; onPress: () => void; kind?: "primary" | "ghost" | "ember"; busy?: boolean; disabled?: boolean; style?: ViewStyle; accessibilityHint?: string }) {
  const kind = p.kind ?? "primary";
  const off = p.disabled || p.busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={p.label}
      accessibilityHint={p.accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!p.busy }}
      disabled={off}
      onPress={p.onPress}
      style={({ pressed }) => [s.btn, kind === "primary" ? s.primary : kind === "ember" ? s.ember : s.ghost, pressed && s.pressed, off && s.off, p.style]}
    >
      {p.busy ? <ActivityIndicator color={kind === "ghost" ? colors.text : colors.ink} /> : (
        <Text style={[s.btnText, kind === "ghost" ? { color: colors.text2 } : kind === "ember" ? { color: colors.emberInk } : { color: colors.ink }]}>{p.label}</Text>
      )}
    </Pressable>
  );
}

export function Field(p: TextInputProps & { label: string }) {
  const { label, style, ...rest } = p;
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.faint} autoCapitalize="none" autoCorrect={false} {...rest} style={[s.field, style]} />
    </View>
  );
}

export function Card(p: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, p.style]}>{p.children}</View>;
}

export function Title(p: { children: ReactNode }) {
  return <Text accessibilityRole="header" style={s.title}>{p.children}</Text>;
}

export function Small(p: { children: ReactNode; tone?: "muted" | "danger" | "ok" }) {
  return <Text style={[s.small, p.tone === "danger" ? { color: "#ffb4a6" } : p.tone === "ok" ? { color: colors.ok } : null]}>{p.children}</Text>;
}

const s = StyleSheet.create({
  btn: { minHeight: 48, paddingHorizontal: 18, borderRadius: radius.field, alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: colors.lilac },
  ember: { backgroundColor: colors.ember },
  ghost: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  pressed: { opacity: 0.85 },
  off: { opacity: 0.55 },
  btnText: { fontSize: 16, fontWeight: "800" },
  label: { color: colors.text3, fontSize: 14, fontWeight: "700" },
  field: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.field, backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.fieldLine, color: colors.text, fontSize: 16 },
  card: { padding: 16, borderRadius: radius.card, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, gap: 8 },
  title: { color: colors.text, fontSize: 28, fontWeight: "800" },
  small: { color: colors.muted, fontSize: 14, lineHeight: 20 },
});
