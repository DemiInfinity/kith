// Chat with Pip: the main thread's messages, a composer, and Pip "thinking" while a turn is on its
// way. /api/chat answers once the whole turn (with both safety checks) is done; it doesn't stream.

import { useEffect, useReducer, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { chatReducer, initialChat, isAbort, loadMessages, sendChat, visibleMessages, type Api, type Me, type Message, type Turn } from "@kith/core";
import { Markdown } from "../components/Markdown";
import { Small } from "../components/bits";
import { colors } from "../theme";

function Bubble({ m, name, pending }: { m: Message; name: string; pending?: boolean }) {
  const mine = m.role === "child";
  // A shared document shows as its name only (the text went to Pip for that turn).
  const file = m.meta?.startsWith("{") ? (() => { try { return (JSON.parse(m.meta!) as { file?: string }).file; } catch { return undefined; } })() : undefined;
  return (
    <View style={[s.row, mine ? s.rowMe : s.rowPip]} accessible accessibilityLabel={`${mine ? "You" : name}: ${m.text}`}>
      <View style={[s.bubble, mine ? s.me : s.pip, pending && { opacity: 0.6 }]}>
        {file && <Text style={[s.text, { fontWeight: "800" }]}>📄 {file}</Text>}
        {mine ? <Text style={[s.text, { color: colors.ink }]} selectable>{m.text}</Text> : <Markdown text={m.text} />}
      </View>
    </View>
  );
}

export function ChatScreen(p: { api: Api; me: Me; onTurn?: (t: Turn) => void; onOpenHelp: () => void; multiline?: boolean }) {
  const [state, dispatch] = useReducer(chatReducer, initialChat);
  const [draft, setDraft] = useState("");
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const name = p.me.profile.name || "Pip";

  useEffect(() => {
    const ctrl = new AbortController();
    loadMessages(p.api, 1, ctrl.signal)
      .then((messages) => dispatch({ type: "loaded", messages }))
      .catch((e) => { if (!isAbort(e)) dispatch({ type: "loadFailed", error: (e as Error).message }); });
    return () => ctrl.abort();
  }, [p.api]);

  useEffect(() => {
    if (state.openHelp) { p.onOpenHelp(); dispatch({ type: "helpShown" }); }
  }, [state.openHelp, p]);

  useEffect(() => { if (state.unsent) setDraft((d) => d || state.unsent!); }, [state.unsent]);

  const send = async () => {
    const text = draft.trim();
    if (!text || state.sending) return;
    setDraft("");
    dispatch({ type: "send", text, now: Date.now() });
    try {
      const turn = await sendChat(p.api, text);
      dispatch({ type: "turn", turn });
      p.onTurn?.(turn);
    } catch (e) {
      dispatch({ type: "sendFailed", error: (e as Error).message });
    }
  };

  const shown = visibleMessages(state);
  return (
    <View style={s.wrap}>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={s.list} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
        {!state.loaded && <ActivityIndicator color={colors.lilac} style={{ marginTop: 40 }} />}
        {state.loaded && shown.length === 0 && <Small>Say hi to {name}. It’s here whenever you want to talk.</Small>}
        {shown.map((m) => <Bubble key={m.id} m={m} name={name} pending={m === state.sending} />)}
        {state.sending && (
          <View style={[s.row, s.rowPip]} accessibilityLiveRegion="polite" accessibilityLabel={`${name} is thinking`}>
            <View style={[s.bubble, s.pip]}><Text style={[s.text, { color: colors.muted }]}>{name} is thinking…</Text></View>
          </View>
        )}
      </ScrollView>
      {!!state.error && (
        <Pressable accessibilityRole="alert" onPress={() => dispatch({ type: "dismissError" })} style={s.error}>
          <Text style={{ color: colors.text }}>{state.error}</Text>
        </Pressable>
      )}
      <View style={s.composer}>
        <TextInput
          accessibilityLabel={`Message ${name}`}
          placeholder={`Message ${name}`}
          placeholderTextColor={colors.faint}
          value={draft}
          onChangeText={setDraft}
          multiline={p.multiline}
          maxLength={4000}
          onSubmitEditing={p.multiline ? undefined : () => void send()}
          returnKeyType="send"
          style={s.input}
        />
        <Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!draft.trim() || !!state.sending}
          onPress={() => void send()} style={[s.send, (!draft.trim() || !!state.sending) && { opacity: 0.5 }]}>
          <Text style={{ color: colors.ink, fontSize: 20, fontWeight: "900" }}>↑</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.hearth },
  list: { padding: 20, gap: 10, maxWidth: 820, width: "100%", alignSelf: "center" },
  row: { flexDirection: "row" },
  rowMe: { justifyContent: "flex-end" },
  rowPip: { justifyContent: "flex-start" },
  bubble: { maxWidth: "78%", paddingHorizontal: 16, paddingVertical: 11 },
  me: { backgroundColor: colors.lilac, borderRadius: 20, borderBottomRightRadius: 6 },
  pip: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 20, borderBottomLeftRadius: 6 },
  text: { color: colors.text, fontSize: 16, lineHeight: 23 },
  error: { marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 14, backgroundColor: "#4a1f1a", borderWidth: 1, borderColor: colors.danger },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 10, padding: 14, borderTopWidth: 1, borderTopColor: colors.lineSoft, maxWidth: 860, width: "100%", alignSelf: "center" },
  input: {
    flex: 1, minHeight: 50, maxHeight: 180, paddingHorizontal: 18, paddingTop: Platform.OS === "android" ? 10 : 14, paddingBottom: 12,
    borderRadius: 26, backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.fieldLine, color: colors.text, fontSize: 16,
  },
  send: { width: 50, height: 50, borderRadius: 25, alignItems: "center", justifyContent: "center", backgroundColor: colors.lilac },
});
