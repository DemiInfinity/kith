// "Make a scene" from a world in the OC workshop: the scene composer's character picker starts on
// that world. Kept apart from Scene.tsx so the workshop doesn't pull the 3D composer into its bundle.

let pendingWorld: number | null = null;
export function openSceneFor(worldId: number, go: (to: string) => void) {
  pendingWorld = worldId;
  go("/scene");
}
/** The world asked for, once. */
export function takeSceneWorld(): number | null {
  const w = pendingWorld;
  pendingWorld = null;
  return w;
}
