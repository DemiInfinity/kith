// What Pip is doing right now, as the app shows it: the server's answer (/api/state, from the desk,
// quiet hours, Low power, the time and her hobbies), with what only the app knows on top: music
// playing on her Mac, and the screen she's on (study, languages, art). The rules are the shared pure
// function in server/src/pip/activity.ts.

/** The server's activity, adjusted for the app. Desk work, browsing, quiet hours and resting win. */
export function liveActivity(server: { activity: string; why: string } | null, music: boolean, path: string): string {
  const strong = server && ["quiet hours", "resting", "desk job", "browsing"].includes(server.why);
  if (strong) return server.activity;
  if (music) return "music";
  if (path === "/study") return "flashcards";
  if (path === "/languages") return "reading";
  if (path === "/art") return "sketchpad";
  return server?.activity ?? "none";
}
