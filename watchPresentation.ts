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

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

// The point touched moves up within the shrinking picture. Match PortraitDragView
// so that the native tracking and JS release decision use exactly the same path.
export function dragProgress(dy: number, topTravel: number, shrink: number, touchY: number) {
  return clamp(dy / Math.max(1, topTravel - shrink * touchY), 0, 1);
}

export function dockGesture(dx: number, dy: number, vy: number, progress: number) {
  return dy > Math.abs(dx) * 1.35 && (progress > 0.30 || (dy >= 18 && vy > 0.65));
}

export type WatchWindow = {
  width: number; height: number; top: number; bottom: number; left: number; right: number;
  navigation: number; header: number;
};

export function watchBounds(window: WatchWindow, large = false) {
  const {width, height: screen, top, bottom, navigation, header, left, right} = window;
  const height = width * 9 / 16;
  // The floating bar's top edge is 4dp below the clearance reserved by Home.
  // Keep that space even while a Details overlay temporarily hides navigation.
  const dock = bottom + (navigation ? navigation + 8 : 12);
  const minY = Math.max(top, header) + 8;
  const picture = Math.max(1, Math.min(width * (large ? 0.72 : 0.48), width - left - right - 24,
    (screen - dock - minY) * 16 / 9));
  const miniHeight = picture * 9 / 16;
  return {height, below: top + height, dock, picture, miniHeight, minY, maxY: screen - dock - miniHeight,
    minX: left + 12, maxX: width - right - 12 - picture};
}

export type MiniBounds = ReturnType<typeof watchBounds>;
export function miniDestination(b: MiniBounds, x: number, y: number, dx: number, vx: number) {
  const beyond = x - b.maxX;
  // Crossing from the left edge should dock on the right unless the drag
  // continues past that edge. Vertical drags never dismiss the session.
  const dismiss = dx > 0 && (beyond > b.picture * 0.32 || (beyond > 12 && vx > 0.9));
  const left = x + vx * 90 < (b.minX + b.maxX) / 2;
  return {dismiss, left, y: clamp(y, b.minY, b.maxY)};
}

export function dismissSettings(dy: number, vy: number, height: number) {
  return dy > height * 0.27 || (dy >= 18 && vy > 0.65);
}
