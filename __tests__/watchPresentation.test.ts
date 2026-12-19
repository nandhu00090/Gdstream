import {restoredOffset} from '../src/components/useCatalogViewport';
import {dragProgress, dismissSettings, dockGesture, initialWatchMode, watchBack, watchBounds, miniDestination} from '../watchPresentation';

it('returns through portrait, ignores stale Back callbacks and leaves TV fullscreen-first', () => {
  expect(initialWatchMode(false)).toBe('portrait');
  expect(initialWatchMode(true)).toBe('fullscreen');
  expect(watchBack('fullscreen', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'portrait', false)).toBe('mini');
  expect(watchBack('mini', 'mini', false)).toBe('mini');
  expect(watchBack('fullscreen', 'fullscreen', true)).toBeNull();
});
it('keeps the touched pixel under the finger and docks past 30% or on a downward flick', () => {
  for (const y of [0, 100, 200]) {
    const p = dragProgress(160, 560, 0.52, y);
    expect(p * 560 + y * (1 - 0.52 * p)).toBeCloseTo(160 + y);
  }
  expect(dragProgress(-20, 560, 0.52, 100)).toBe(0);
  expect(dragProgress(900, 560, 0.52, 100)).toBe(1);
  expect(dockGesture(10, 160, 0, 0.3)).toBe(false);
  expect(dockGesture(10, 161, 0, 0.301)).toBe(true);
  expect(dockGesture(4, 32, 1, 0.05)).toBe(true);
  expect(dockGesture(99, 75, 1, 0.4)).toBe(false);
  expect(dockGesture(0, -100, -2, 0)).toBe(false);
});

it('dismisses the settings sheet on a deliberate pull or flick', () => {
  expect(dismissSettings(100, 0, 400)).toBe(false);
  expect(dismissSettings(115, 0, 400)).toBe(true);
  expect(dismissSettings(30, 1, 400)).toBe(true);
});

const screen = {width: 400, height: 840, top: 30, header: 82, bottom: 16, navigation: 72, left: 8, right: 6};

it.each([16, 48])('keeps the dock above navigation and sheet below 16:9 at inset %i', bottom => {
  const bounds = watchBounds({...screen, width: 320, top: 24, bottom});
  expect(bounds.below).toBe(204);
  expect(bounds.dock).toBe(bottom + 80);
  expect(bounds.picture).toBe(320 * 0.48);
});


it.each(['Home', 'Movies', 'TV'])('preserves the %s row coordinate, even across header and membership changes', () => {
  const before = {items: ['a','b','c','d','e','f'], key: String, header: 200, columns: 2, row: 120};
  expect(restoredOffset(before, before, 337)).toBe(337);
  expect(restoredOffset(before, {...before, header: 360}, 337)).toBe(497);
  expect(restoredOffset(before, {...before, items: ['d','e','f']}, 337)).toBe(217);
  expect(restoredOffset(before, {...before, items: []}, 337)).toBe(0);
  expect(restoredOffset(before, before, 451)).toBe(451);
});

it.each([false, true])('bounds the floating player on both sides and preserves free vertical positioning (large %s)', large => {
  const b = watchBounds(screen, large);
  expect(b.picture).toBe(large ? 288 : 192);
  expect(b.miniHeight).toBe(b.picture * 9 / 16);
  expect(b.maxX + b.picture).toBe(400 - 6 - 12);
  expect(b.minX).toBe(8 + 12);
  expect(b.minY).toBe(screen.header + 8);
  expect(b.maxY + b.miniHeight).toBe(840 - 16 - 8 - 60 - 12);
  expect(miniDestination(b, b.minX, -10, -90, 0)).toEqual({left: true, y: b.minY, dismiss: false});
  expect(miniDestination(b, b.maxX, 390, 90, 1)).toEqual({left: false, y: 390, dismiss: false});
  expect(miniDestination(b, b.minX, 2000, 0, 0)).toEqual({left: true, y: b.maxY, dismiss: false});
  expect(miniDestination(b, b.maxX + 20, 300, 20, 0).dismiss).toBe(false);
  expect(miniDestination(b, b.maxX + 20, 300, 20, 1.3).dismiss).toBe(true);
  expect(miniDestination(b, b.maxX + b.picture / 2, 250, 120, 0).dismiss).toBe(true);
});
