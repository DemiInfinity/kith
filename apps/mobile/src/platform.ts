// The phone app's side of @kith/ui's platform, from Expo modules: the Keychain / Keystore
// (expo-secure-store), secure random bytes (expo-crypto) and the system sign-in sheet
// (expo-web-browser: ASWebAuthenticationSession on iPhone, a Custom Tab on Android).

import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import type { SecureStore as Store } from "@kith/core";
import type { KithPlatform } from "@kith/ui";

const opts: SecureStore.SecureStoreOptions = {
  // Only on this phone, only after it's been unlocked once; never in an iCloud backup.
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const store: Store = {
  get: (k) => SecureStore.getItemAsync(k, opts),
  set: (k, v) => SecureStore.setItemAsync(k, v, opts),
  delete: (k) => SecureStore.deleteItemAsync(k, opts),
};

/** Which app this build is: Kith (the child's) or Kith Parent. A second app.json makes Kith Parent. */
const APP = "child" as const;

export const platform: KithPlatform = {
  app: APP,
  device: "phone",
  layout: "phone",
  store,
  randomBytes: (n) => Crypto.getRandomBytesAsync(n),
  async openAuthSession(url, scheme) {
    const r = await WebBrowser.openAuthSessionAsync(url, `${scheme}://signin`, { preferEphemeralSession: false });
    return r.type === "success" ? { type: "callback", url: r.url } : { type: "closed" };
  },
};
