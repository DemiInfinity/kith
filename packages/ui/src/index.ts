// @kith/ui: Kith's React Native views, shared by apps/desktop (react-native-macos) and apps/mobile
// (Expo). Each app brings its own react and react-native; this package has none of its own.

export { KithApp } from "./KithApp";
export type { KithPlatform, AuthSessionResult } from "./platform";
export { usePlatform } from "./platform";
export { colors, DESKTOP_MIN_WIDTH } from "./theme";
export { Markdown } from "./components/Markdown";
export { Avatar } from "./components/Avatar";
export { ChatScreen } from "./screens/Chat";
