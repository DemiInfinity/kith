// The desktop app's side of @kith/ui's platform: the Keychain, SecRandomCopyBytes and
// ASWebAuthenticationSession, from this app's own native module (macos/KithNative/KithNative.m).
// No web view anywhere: the sign-in sheet is the system's own, in the person's browser.

import { NativeModules } from "react-native";
import { fromBase64, type SecureStore } from "@kith/core";
import type { KithPlatform } from "@kith/ui";

interface KithNativeModule {
  randomBytes(count: number): Promise<string>; // base64
  keychainGet(key: string): Promise<string | null>;
  keychainSet(key: string, value: string): Promise<void>;
  keychainDelete(key: string): Promise<void>;
  /** Resolves with the callback address, or null when the person closed the sheet. */
  startAuthSession(url: string, callbackScheme: string): Promise<string | null>;
  /** From Info.plist (KithServer): a build with a server baked in, or "". */
  fixedServer: string;
  /** From Info.plist (KithApp): "child" or "parent". */
  app: string;
}

const native = NativeModules.KithNative as KithNativeModule | undefined;
if (!native) throw new Error("KithNative isn't linked: run `npm run pods` in apps/desktop and rebuild.");

const store: SecureStore = {
  get: (k) => native.keychainGet(k),
  set: (k, v) => native.keychainSet(k, v),
  delete: (k) => native.keychainDelete(k),
};

export const platform: KithPlatform = {
  app: native.app === "parent" ? "parent" : "child",
  device: "mac",
  layout: "desktop",
  store,
  randomBytes: async (n) => fromBase64(await native.randomBytes(n)),
  async openAuthSession(url, scheme) {
    const back = await native.startAuthSession(url, scheme);
    return back ? { type: "callback", url: back } : { type: "closed" };
  },
  fixedServer: native.fixedServer || undefined,
};
