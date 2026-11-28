import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// In development the Kith server runs on :8787; the app is served from Vite and proxies to it.
// KITH_DEV_SERVER points the dev proxy at another local server (default http://localhost:8787).
const api = process.env.KITH_DEV_SERVER ?? "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // ws: the desk's live desktop is a WebSocket at /api/desk/stream.
    proxy: { "/api": { target: api, ws: true }, "/auth": api, "/manifest.webmanifest": api },
  },
  build: {
    outDir: "dist", sourcemap: false,
    // Two pages: the app, and the public welcome page as real HTML that search engines can read
    // (the server sends welcome.html for "/" when nobody's signed in).
    rollupOptions: { input: { main: resolve(import.meta.dirname, "index.html"), welcome: resolve(import.meta.dirname, "welcome.html"),
      terms: resolve(import.meta.dirname, "terms.html"), privacy: resolve(import.meta.dirname, "privacy.html"), setup: resolve(import.meta.dirname, "setup.html"),
      parents: resolve(import.meta.dirname, "parents.html"),
      // Error pages the server sends (styles inline, so they work even if the app's files don't load).
      e403: resolve(import.meta.dirname, "errors/403.html"), e404: resolve(import.meta.dirname, "errors/404.html"),
      e500: resolve(import.meta.dirname, "errors/500.html"), e503: resolve(import.meta.dirname, "errors/503.html") } },
  },
});
