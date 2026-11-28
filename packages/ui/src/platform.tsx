// What each app gives the shared views: its secure store, randomness and sign-in sheet. The desktop
// app implements these with its own Swift/Objective-C module (apps/desktop/macos/KithNative); the
// phone app with Expo modules (expo-secure-store, expo-crypto, expo-web-browser).

import { createContext, useContext } from "react";
import type { AppHint, NativeDevice, SecureStore } from "@kith/core";

/** How the sign-in sheet ended: at the app's scheme (with its address), or closed by the person. */
export type AuthSessionResult = { type: "callback"; url: string } | { type: "closed" };

export interface KithPlatform {
  app: AppHint;
  device: NativeDevice;
  layout: "desktop" | "phone";
  store: SecureStore;
  randomBytes(n: number): Promise<Uint8Array>;
  /** Opens `url` in the system sign-in sheet; resolves when it reaches `callbackScheme`:// or is closed. */
  openAuthSession(url: string, callbackScheme: string): Promise<AuthSessionResult>;
  /** A build with a server baked in is locked to it (the child's app, like the Tauri one). */
  fixedServer?: string;
}

const Ctx = createContext<KithPlatform | null>(null);
export const PlatformProvider = Ctx.Provider;

export function usePlatform(): KithPlatform {
  const p = useContext(Ctx);
  if (!p) throw new Error("usePlatform outside <PlatformProvider>");
  return p;
}
