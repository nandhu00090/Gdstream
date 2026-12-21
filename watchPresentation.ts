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

export function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.max(min, Math.min(value, max));
}

export function shouldDock(progress: number, velocityY: number) {
  'worklet';
  return progress > 0.25 || velocityY > 650;
}

export type WatchWindow = {
  width: number; height: number; top: number; bottom: number; left: number; right: number;
  navigation: number; header: number;
};

export function watchBounds(window: WatchWindow, keyboard?: {height: number; screenY?: number}) {
  const {width, height: screen, top, bottom, navigation, header, left, right} = window;
  const height = width * 9 / 16;
  // The floating bar's top edge is 4dp below the clearance reserved by Home.
  // Keep that space even while a Details overlay temporarily hides navigation.
  // Android adjustResize may already have shortened the window. screenY is
  // the IME's top edge, so don't subtract its height from that edge again.
  const keyboardOpen = keyboard && keyboard.height > 0;
  const visibleBottom = keyboardOpen
    ? Math.min(screen, keyboard.screenY && keyboard.screenY > 0 ? keyboard.screenY : screen - keyboard.height)
    : screen;
  const dock = keyboardOpen ? screen - visibleBottom + 12 : bottom + (navigation ? navigation + 8 : 12);
  const minY = Math.max(top, header) + 8;
  const picture = Math.max(1, Math.min(width * 0.48, width - left - right - 24,
    (screen - dock - minY) * 16 / 9));
  const miniHeight = picture * 9 / 16;
  return {width, top, height, below: top + height, dock, picture, miniHeight, minY, maxY: screen - dock - miniHeight,
    minX: left + 12, maxX: width - right - 12 - picture};
}

export type MiniBounds = ReturnType<typeof watchBounds>;

// A point below the top edge moves upward inside the shrinking frame.
// Account for that shift so the touched pixel travels exactly translationY.
export function collapseDistance(b: MiniBounds, touchY: number, dockY = b.maxY) {
  'worklet';
  return Math.max(1, dockY - b.top - clamp(touchY, 0, b.height) * (1 - b.picture / b.width));
}

// Negative phase is the upward portrait lift, zero is the inline slot,
// and positive phase is the original continuous path to the dock.
export const liftDistance = 96;
export function portraitPhase(startPixels: number, deltaY: number, distance: number) {
  'worklet';
  const pixels = startPixels + deltaY;
  return clamp(pixels / (pixels < 0 ? liftDistance : distance), -1, 1);
}

// The surface always measures the full portrait slot. Only its compositor
// transform, corner mask and opacity change, in either direction.
export function watchTransform(b: MiniBounds, progress: number, x: number, y: number, maxY = b.maxY, feedback = 0) {
  'worklet';
  const p = clamp(progress, 0, 1);
  const scale = 1 - p * (1 - b.picture / b.width) - feedback * 0.025;
  const translateX = p * (x + (b.picture - b.width) / 2);
  const translateY = p * (clamp(y, b.minY, maxY) - b.top + (b.miniHeight - b.height) / 2) + feedback * 16;
  return {transform: [{translateX}, {translateY}, {scale}], borderRadius: 12 * p / scale};
}

export function miniDestination(b: MiniBounds, x: number, y: number, dx: number, vx: number, vy: number) {
  'worklet';
  // RNGH velocities are dp/s. Project a short coast; reaching the right
  // dock from the left isn't a dismissal unless we actually cross it.
  const coast = 0.14;
  const beyond = x - b.maxX;
  const dismiss = dx > 0 && (beyond > b.picture * 0.32 || (beyond > 12 && vx > 900));
  const left = x + vx * coast < (b.minX + b.maxX) / 2;
  return {dismiss, left, y: clamp(y + vy * coast, b.minY, b.maxY)};
}

export function dismissSettings(dy: number, vy: number, height: number) {
  return dy > height * 0.27 || (dy >= 18 && vy > 0.65);
}
