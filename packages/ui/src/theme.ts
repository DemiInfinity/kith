// Kith's colours, from client/src/theme.css (hearth dark, lilac and ember), for native views.
// Fonts: Fraunces and Nunito are bundled with the web app; the native apps use the system font
// until they're added as app assets (docs/react-native.md, phase 2).

export const colors = {
  hearth: "#1c1219",
  hearthDeep: "#140e10",
  side: "#180f16",
  aside: "#170f15",
  card: "#2a1c27",
  card2: "#241820",
  cardHi: "#3a2636",
  line: "#4a3046",
  lineSoft: "#33232f",
  fieldLine: "#8a6a88",
  text: "#fbeaf6",
  text2: "#f2d9f0",
  text3: "#d9c2df",
  muted: "#c9a9d1",
  faint: "#9c8098",
  lilac: "#d9a3e0",
  lilacSoft: "#e4b8ec",
  plum: "#8a5a8f",
  ink: "#2a1d3a",
  ember: "#f59646",
  ember2: "#f2b45a",
  emberInk: "#2a170c",
  cool: "#9cc2e8",
  danger: "#c2412d",
  ok: "#7fd8a4",
} as const;

export const radius = { card: 18, bubble: 20, field: 16, pill: 999 } as const;

/** The window never gets narrower than this on a computer (the web app's desktop layout starts here). */
export const DESKTOP_MIN_WIDTH = 1100;
