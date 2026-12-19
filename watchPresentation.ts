export type WatchMode = 'portrait' | 'fullscreen' | 'mini';
export type WatchSession<File, Season> = {
  file: File;
  path: string;
  show: string;
  season: Season | null;
  seasons: Season[];
  siblings: File[];
  editions: File[];
  listKey: string;
};

export function initialWatchMode(tv: boolean): WatchMode {
  return tv ? 'fullscreen' : 'portrait';
}

// Actions carry the mode which rendered the control. A second Back from the
// outgoing viewport cannot accidentally dismiss the incoming one.
export function watchBack(current: WatchMode, from: WatchMode, tv: boolean): WatchMode | null {
  if (current !== from || current === 'mini') return current;
  if (tv) return null;
  return from === 'fullscreen' ? 'portrait' : 'mini';
}

export function dockGesture(dx: number, dy: number, vy: number) {
  return dy > Math.abs(dx) * 1.35 && (dy >= 68 || (dy >= 24 && vy > 0.65));
}

export const miniHeight = 64;
export function watchBounds(width: number, top: number, bottom: number, navigation: number) {
  const height = Math.round(width * 9 / 16);
  return {height, below: top + height, dock: bottom + navigation + 8, picture: Math.round(miniHeight * 16 / 9)};
}
