// A chat bubble opens its message menu on a click or tap, and on Enter or Space when it has focus.
// Clicks on something interactive inside it (a link, a button in a lesson) do their own thing.

const INTERACTIVE = 'a, button, input, textarea, select, summary, label, [role="button"], [role="link"]';

interface Closest { closest(selector: string): unknown }

/** Whether a click on `target` inside a bubble should toggle the menu (not when it hit a link or a control). */
export function clickOpensMenu(target: EventTarget | null, bubble: unknown): boolean {
  const t = target as Partial<Closest> | null;
  if (!t || typeof t.closest !== "function") return true;
  const hit = t.closest(INTERACTIVE);
  return !hit || hit === bubble;
}

/** Whether a key press on the focused bubble itself should toggle the menu. */
export function keyOpensMenu(e: { key: string; target: unknown; currentTarget: unknown }): boolean {
  return (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget;
}
