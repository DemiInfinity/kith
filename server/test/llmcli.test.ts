import { describe, expect, it } from "vitest";
import { renderTranscript, toMessage, toolReplySchema } from "../src/llmCli.js";

describe("claude CLI backend (local testing)", () => {
  it("renders the conversation, tool calls and operator notes as a transcript", () => {
    const t = renderTranscript({
      model: "claude-haiku-5-5", max_tokens: 100,
      messages: [
        { role: "user", content: "Hi Pip" },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "remember", input: { text: "likes owls" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "saved" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "x" } }] },
        { role: "system", content: "Be gentle." } as never,
      ],
    });
    expect(t).toContain("### User\nHi Pip");
    expect(t).toContain('called the tool remember with {"text":"likes owls"}');
    expect(t).toContain("Result of that tool call: saved");
    expect(t).toContain("[an image]");
    expect(t).toContain("### Operator note\nBe gentle.");
  });

  it("only lets it call the tools on offer", () => {
    const s = toolReplySchema([{ name: "remember", input_schema: {} }, { name: "start_desk_project", input_schema: {} }]);
    expect(s.properties.tool_calls.items.properties.name.enum).toEqual(["remember", "start_desk_project"]);
  });

  it("turns a tool reply into tool_use blocks", () => {
    const m = toMessage("m", { structured_output: { text: "One sec", tool_calls: [{ name: "remember", input_json: '{"text":"owls"}' }, { name: "x", input_json: "not json" }] }, usage: { input_tokens: 5, output_tokens: 2 } as never }, "tools");
    expect(m.stop_reason).toBe("tool_use");
    expect(m.content[0]).toMatchObject({ type: "text", text: "One sec" });
    expect(m.content[1]).toMatchObject({ type: "tool_use", name: "remember", input: { text: "owls" } });
    expect(m.content[2]).toMatchObject({ type: "tool_use", input: {} });
    expect(m.usage.input_tokens).toBe(5);
  });

  it("passes structured JSON through for callJson, and plain text otherwise", () => {
    expect(toMessage("m", { structured_output: { level: "none" } }, "json").content[0]).toMatchObject({ text: '{"level":"none"}' });
    const t = toMessage("m", { result: "Hello!" }, "text");
    expect(t.stop_reason).toBe("end_turn");
    expect(t.content[0]).toMatchObject({ text: "Hello!" });
  });
});
