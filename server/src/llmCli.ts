// Local testing only: think with the `claude` CLI on this computer (its own sign-in) instead of
// the Anthropic API key, so trying Kith out doesn't spend the family's API budget.
//
// Switched on with KITH_LLM=claude-cli, and refused when NODE_ENV=production. The CLI runs with
// every built-in tool, setting file, MCP server, slash command and saved session switched off, in an
// empty folder, so it only ever answers the prompt Kith gives it. Kith's own tools still work: they're
// described in the system prompt and the reply comes back as JSON (text + tool calls), which is turned
// into the same Message shape the API returns, so the chat turn, the safety check and the tool loop run
// unchanged. Spend is still booked (at what the API would have cost), so energy behaves as it would.
//
// Not covered: images (described as "[an image]"), server-side tools such as web search, thinking
// and effort settings, and streaming (long calls just wait for the whole answer).

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { DB } from "./db.js";
import { metered, type CallOpts, type LLM } from "./llm.js";

const TIMEOUT_MS = 180_000;
const MAX_PARALLEL = 3;

type Block = { type: string; text?: string; name?: string; id?: string; input?: unknown; tool_use_id?: string; content?: unknown };
type ClientTool = { name: string; description?: string; input_schema: unknown };

export function claudeCliAvailable(bin = process.env.KITH_CLAUDE_BIN || "claude"): boolean {
  try {
    return spawnSync(bin, ["--version"], { timeout: 10_000, stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

function blocksText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Block[]).map((b) => {
    if (b.type === "text") return b.text ?? "";
    if (b.type === "image") return "[an image]";
    if (b.type === "document") return "[a document]";
    if (b.type === "tool_use") return `[You called the tool ${b.name} with ${JSON.stringify(b.input)}]`;
    if (b.type === "tool_result") return `[Result of that tool call: ${blocksText(b.content)}]`;
    return "";
  }).filter(Boolean).join("\n");
}

/** The conversation as one transcript the CLI can read. */
export function renderTranscript(params: Anthropic.MessageCreateParamsNonStreaming): string {
  const lines = params.messages.map((m) => {
    const role = (m.role as string) === "system" ? "Operator note" : m.role === "user" ? "User" : "You (assistant)";
    return `### ${role}\n${blocksText(m.content)}`;
  });
  return `${lines.join("\n\n")}\n\n### Now\nWrite your next assistant reply.`;
}

function systemText(params: Anthropic.MessageCreateParamsNonStreaming): string {
  const s = params.system;
  if (!s) return "";
  return typeof s === "string" ? s : s.map((b) => b.text).join("\n\n");
}

function clientTools(params: Anthropic.MessageCreateParamsNonStreaming): ClientTool[] {
  // Server-side tools (web search and the like) have no input_schema: the CLI can't run them here.
  return ((params.tools ?? []) as unknown as ClientTool[]).filter((t) => t && t.input_schema && t.name);
}

/** The JSON shape asked for when tools are on offer: what to say, and which tools to call. */
export function toolReplySchema(tools: ClientTool[]) {
  return {
    type: "object", additionalProperties: false, required: ["text", "tool_calls"],
    properties: {
      text: { type: "string" },
      tool_calls: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["name", "input_json"],
          properties: { name: { type: "string", enum: tools.map((t) => t.name) }, input_json: { type: "string" } },
        },
      },
    },
  };
}

function toolsNote(tools: ClientTool[]): string {
  return `\n\nTOOLS. You can call these tools. To call one, put it in tool_calls with its input as a JSON string in input_json, matching its input schema. You'll then get its result and can reply again. If you call a tool, keep text short or empty. When you don't need a tool, leave tool_calls empty.\n${tools.map((t) => `- ${t.name}: ${t.description ?? ""}\n  input schema: ${JSON.stringify(t.input_schema)}`).join("\n")}`;
}

export interface CliResult { structured_output?: unknown; result?: string; is_error?: boolean; subtype?: string; usage?: Anthropic.Usage }

/** Turns the CLI's answer into the Message shape the API returns. */
export function toMessage(model: string, out: CliResult, mode: "tools" | "json" | "text"): Anthropic.Message {
  const content: Anthropic.ContentBlock[] = [];
  let stop: Anthropic.Message["stop_reason"] = "end_turn";
  if (mode === "tools") {
    const s = (out.structured_output ?? JSON.parse(out.result ?? "{}")) as { text?: string; tool_calls?: { name: string; input_json: string }[] };
    if (s.text?.trim()) content.push({ type: "text", text: s.text, citations: null } as Anthropic.TextBlock);
    (s.tool_calls ?? []).forEach((c, i) => {
      let input: unknown = {};
      try { input = JSON.parse(c.input_json || "{}"); } catch { input = {}; }
      content.push({ type: "tool_use", id: `toolu_cli_${Date.now()}_${i}`, name: c.name, input } as Anthropic.ToolUseBlock);
    });
    if (s.tool_calls?.length) stop = "tool_use";
  } else {
    const text = mode === "json" && out.structured_output !== undefined ? JSON.stringify(out.structured_output) : (out.result ?? "");
    content.push({ type: "text", text, citations: null } as Anthropic.TextBlock);
  }
  const u = out.usage ?? ({} as Anthropic.Usage);
  return {
    id: `msg_cli_${Date.now()}`, type: "message", role: "assistant", model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0, cache_read_input_tokens: u.cache_read_input_tokens ?? 0 } as Anthropic.Usage,
  } as Anthropic.Message;
}

export class ClaudeCliLLM implements LLM {
  readonly available: boolean;
  private running = 0;
  private queue: (() => void)[] = [];
  private workdir: string;
  constructor(private db: DB, private bin = process.env.KITH_CLAUDE_BIN || "claude") {
    this.available = claudeCliAvailable(bin);
    this.workdir = fs.mkdtempSync(path.join(os.tmpdir(), "kith-cli-"));
  }

  async call({ bucket, kind, params }: CallOpts): Promise<Anthropic.Message> {
    return metered(this.db, { bucket, kind, params }, async (seen) => {
      const tools = clientTools(params);
      const format = (params as { output_config?: { format?: { type?: string; schema?: unknown } } }).output_config?.format;
      const mode = format?.type === "json_schema" ? "json" : tools.length ? "tools" : "text";
      const schema = mode === "json" ? format!.schema : mode === "tools" ? toolReplySchema(tools) : null;
      const system = systemText(params) + (mode === "tools" ? toolsNote(tools) : "");
      const out = await this.run(params.model, system, renderTranscript(params), schema);
      if (out.is_error) throw new Error(`The claude CLI couldn't answer (${out.subtype ?? "error"}): ${String(out.result ?? "").slice(0, 200)}`);
      seen.usage = out.usage;
      return toMessage(params.model, out, mode);
    });
  }

  private async slot() {
    if (this.running < MAX_PARALLEL) { this.running++; return; }
    await new Promise<void>((r) => this.queue.push(r));
    this.running++;
  }
  private release() {
    this.running--;
    this.queue.shift()?.();
  }

  private async run(model: string, system: string, prompt: string, schema: unknown): Promise<CliResult> {
    await this.slot();
    try {
      const args = [
        "-p", "--output-format", "json", "--model", model,
        "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands",
        "--system-prompt", system || "You are a helpful assistant.",
      ];
      if (schema) args.push("--json-schema", JSON.stringify(schema));
      // Use the CLI's own sign-in, never the API key (that would bill the API, which is what this avoids).
      const env = { ...process.env };
      delete env.ANTHROPIC_API_KEY;
      return await new Promise<CliResult>((resolve, reject) => {
        const child = spawn(this.bin, args, { cwd: this.workdir, env, stdio: ["pipe", "pipe", "pipe"] });
        let stdout = "", stderr = "";
        const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("The claude CLI took too long.")); }, TIMEOUT_MS);
        child.stdout.on("data", (d) => { stdout += d; });
        child.stderr.on("data", (d) => { stderr += d; });
        child.on("error", (e) => { clearTimeout(timer); reject(e); });
        child.on("close", (code) => {
          clearTimeout(timer);
          try {
            resolve(JSON.parse(stdout) as CliResult);
          } catch {
            reject(new Error(`The claude CLI failed (exit ${code}): ${(stderr || stdout).slice(0, 300)}`));
          }
        });
        child.stdin.end(prompt);
      });
    } finally {
      this.release();
    }
  }
}
