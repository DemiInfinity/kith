// First launch: which Kith server is home? (The Tauri app's start page, as a native screen.)

import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { checkServer, normalizeServer } from "@kith/core";
import { Button, Card, Field, Small, Title } from "../components/bits";
import { colors } from "../theme";

export function ServerSetup({ onChosen }: { onChosen: (url: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    const n = normalizeServer(text);
    if (!n.ok) { setError(n.error); return; }
    setBusy(true);
    setError(null);
    try {
      await checkServer(n.url);
      onChosen(n.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.hearth }} contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
      <View style={s.col}>
        <Title>Where’s home?</Title>
        <Small>Kith lives on your family’s own server. Type its address: your grown-up set it up, and knows it.</Small>
        <Card>
          <Field label="Server address" value={text} onChangeText={setText} placeholder="ai.example.com" keyboardType="url" textContentType="URL"
            returnKeyType="go" onSubmitEditing={() => void go()} editable={!busy} />
          {!!error && <Small tone="danger">{error}</Small>}
          <Button label="Continue" onPress={() => void go()} busy={busy} />
        </Card>
        <Small>Plain http:// only works for a server on your home network.</Small>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  col: { width: "100%", maxWidth: 440, gap: 16 },
});
