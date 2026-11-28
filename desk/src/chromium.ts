// How the desk's Chromium is started, tuned for a small headless container (768 MB, no GPU, a
// read-only root and a tmpfs /tmp). Nothing here loosens the browser's own protections: site
// isolation and the sandbox stay as Playwright sets them, and the egress proxy is still the only
// way out.

import fs from "node:fs";

/** Extra Chromium switches (Playwright adds its own headless defaults on top). */
export const CHROMIUM_ARGS = [
  // Already here before: no extensions, no sync, no first-run, no background calls, no permission prompts.
  "--disable-extensions", "--disable-sync", "--no-first-run", "--disable-background-networking", "--deny-permission-prompts",
  // No GPU in the container: don't start a GPU process that would only fall back to software.
  "--disable-gpu",
  // Nothing plays by itself: video and sound only start after a person clicks (saves CPU and bandwidth).
  "--autoplay-policy=user-gesture-required", "--mute-audio",
  // Fewer background jobs that a desk never needs.
  "--disable-component-update", "--disable-breakpad", "--disable-domain-reliability", "--no-default-browser-check", "--no-pings",
  "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,PrivacySandboxSettings4",
  // Caches stay small on the desk's disk (they're also cleared whenever the browser sleeps).
  "--disk-cache-size=33554432", "--media-cache-size=16777216",
  // One heavy page can't take the whole container's memory: each page's JavaScript heap is capped.
  "--js-flags=--max-old-space-size=256",
  // Colours stay the same in every picture.
  "--force-color-profile=srgb",
];

/** The container's memory limit in bytes (cgroup v2, then v1), or null outside a container. */
export function memoryLimit(read = (p: string) => fs.readFileSync(p, "utf8")): number | null {
  for (const p of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const v = read(p).trim();
      const n = Number(v);
      // "max" (no limit) or the v1 "no limit" value (a huge number).
      if (v !== "max" && Number.isFinite(n) && n > 0 && n < 2 ** 50) return n;
    } catch { /* not there */ }
  }
  return null;
}

/**
 * How many tabs fit: the desk's Node, Chromium's browser and network processes take about 256 MB,
 * and each open tab about 80 MB more on an ordinary page. At the default 768 MB that's 6 tabs; with
 * no limit it's 8. DESK_MAX_TABS overrides it (1 to 12).
 */
export function maxTabs(limit = memoryLimit(), env = process.env.DESK_MAX_TABS): number {
  const set = Number(env);
  if (env && Number.isInteger(set)) return Math.max(1, Math.min(12, set));
  if (!limit) return 8;
  const mb = limit / 1_048_576;
  return Math.max(2, Math.min(8, Math.floor((mb - 256) / 80)));
}
