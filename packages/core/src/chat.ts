// Chat state for the native apps: the messages, what's being sent, the mood and energy that came
// back. A plain reducer so it's the same on every platform and easy to test. (The web client's
// Chat.tsx keeps its own state for now; it can move onto this when it's next reworked.)
//
// The server's /api/chat answers once the whole turn is done (safety in, Claude, safety out): it
// doesn't stream, so a sent message shows straight away and Pip "thinks" until the turn comes back.

import type { Api } from "./http";
import type { Energy, Message, Mood, Turn } from "./types";

export interface ChatState {
  messages: Message[];
  loaded: boolean;
  /** The message on its way (shown, greyed, until the turn comes back). */
  sending: Message | null;
  mood: Mood;
  energy: Energy | null;
  error: string | null;
  /** What was typed when a send failed, to put back in the composer. */
  unsent: string | null;
  /** The turn asked for the grown-up sheet (a worry). */
  openHelp: boolean;
}

export type ChatAction =
  | { type: "loaded"; messages: Message[] }
  | { type: "loadFailed"; error: string }
  | { type: "send"; text: string; now: number }
  | { type: "turn"; turn: Turn }
  | { type: "sendFailed"; error: string }
  | { type: "dismissError" }
  | { type: "helpShown" };

export const initialChat: ChatState = { messages: [], loaded: false, sending: null, mood: "happy", energy: null, error: null, unsent: null, openHelp: false };

export function chatReducer(s: ChatState, a: ChatAction): ChatState {
  switch (a.type) {
    case "loaded":
      return { ...s, messages: a.messages, loaded: true, error: null };
    case "loadFailed":
      return { ...s, loaded: true, error: a.error };
    case "send":
      if (s.sending) return s; // one turn at a time
      return { ...s, sending: { id: -a.now, ts: a.now, role: "child", text: a.text, mode: "chat", meta: null }, mood: "thinking", error: null, unsent: null };
    case "turn": {
      const known = new Set(s.messages.map((m) => m.id));
      const add = [a.turn.child, a.turn.reply].filter((m) => !known.has(m.id));
      return { ...s, messages: [...s.messages, ...add], sending: null, mood: a.turn.mood, energy: a.turn.energy, openHelp: s.openHelp || a.turn.openHelp };
    }
    case "sendFailed":
      return { ...s, sending: null, mood: "happy", error: a.error, unsent: s.sending?.text ?? null };
    case "dismissError":
      return { ...s, error: null };
    case "helpShown":
      return { ...s, openHelp: false };
  }
}

/** The messages to show: what's there, plus the one on its way. */
export function visibleMessages(s: ChatState): Message[] {
  return s.sending ? [...s.messages, s.sending] : s.messages;
}

const MAIN_THREAD = 1;

export async function loadMessages(api: Api, thread = MAIN_THREAD, signal?: AbortSignal): Promise<Message[]> {
  return (await api<{ messages: Message[] }>(`/api/messages?thread=${thread}`, { signal })).messages;
}

export async function sendChat(api: Api, text: string, thread = MAIN_THREAD): Promise<Turn> {
  return api<Turn>("/api/chat", { body: { text, mode: "chat", thread: thread === MAIN_THREAD ? undefined : thread } });
}
