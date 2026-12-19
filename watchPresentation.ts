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

export function watchBounds(width: number, top: number, bottom: number, navigation: number, left = 0, right = 0) {
  const height = width * 9 / 16;
  const picture = Math.min(width * 0.48, width - left - right - 24);
  const x = width - right - 12 - picture;
  // The floating navigation bar includes 4dp of clearance above its top edge.
  return {height, below: top + height, dock: bottom + navigation + (navigation ? 8 : 12),
    picture, miniHeight: picture * 9 / 16, x, travel: x - left - 12};
}

export function miniDestination(x: number, dy: number, vx: number, vy: number, travel: number, height: number) {
  if (dy > height * 0.55 || (dy > 18 && vy > 0.8)) return 'dismiss';
  return x + vx * 90 < -travel / 2 ? 'left' : 'right';
}
