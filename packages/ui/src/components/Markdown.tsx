// Renders a reply's Markdown as native text, from @kith/core's parser (whichever is registered).
// Never links or images: a link shows as its words.

import { Fragment, useMemo } from "react";
import { StyleSheet, Text, View, type TextStyle } from "react-native";
import { parseMarkdown, type MdInline } from "@kith/core";
import { colors } from "../theme";

function Inline({ nodes }: { nodes: MdInline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.type) {
          case "text": return <Fragment key={i}>{n.text}</Fragment>;
          case "break": return <Fragment key={i}>{"\n"}</Fragment>;
          case "code": return <Text key={i} style={s.code}>{n.text}</Text>;
          case "strong": return <Text key={i} style={{ fontWeight: "800" }}><Inline nodes={n.children} /></Text>;
          case "em": return <Text key={i} style={{ fontStyle: "italic" }}><Inline nodes={n.children} /></Text>;
        }
      })}
    </>
  );
}

export function Markdown({ text, style }: { text: string; style?: TextStyle }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <View style={{ gap: 8 }}>
      {blocks.map((b, i) => {
        switch (b.type) {
          case "paragraph": return <Text key={i} style={[s.p, style]} selectable><Inline nodes={b.children} /></Text>;
          case "heading": return <Text key={i} accessibilityRole="header" style={[s.p, style, { fontWeight: "800", fontSize: b.level === 1 ? 20 : 17 }]}><Inline nodes={b.children} /></Text>;
          case "codeblock": return <Text key={i} style={[s.p, style, s.code]} selectable>{b.text}</Text>;
          case "list": return (
            <View key={i} style={{ gap: 4 }}>
              {b.items.map((item, j) => (
                <View key={j} style={{ flexDirection: "row", gap: 8 }}>
                  <Text style={[s.p, style]}>{b.ordered ? `${j + 1}.` : "•"}</Text>
                  <Text style={[s.p, style, { flex: 1 }]} selectable><Inline nodes={item} /></Text>
                </View>
              ))}
            </View>
          );
        }
      })}
    </View>
  );
}

const s = StyleSheet.create({
  p: { color: colors.text, fontSize: 16, lineHeight: 23 },
  code: { fontFamily: "Menlo", fontSize: 14, backgroundColor: colors.card2 },
});
