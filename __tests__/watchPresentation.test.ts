import {restoredOffset} from '../src/components/useCatalogViewport';
import {dockGesture, initialWatchMode, watchBack, watchBounds, miniDestination} from '../watchPresentation';

it('returns through portrait, ignores stale Back callbacks and leaves TV fullscreen-first', () => {
  expect(initialWatchMode(false)).toBe('portrait');
  expect(initialWatchMode(true)).toBe('fullscreen');
  expect(watchBack('fullscreen', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'portrait', false)).toBe('mini');
  expect(watchBack('mini', 'mini', false)).toBe('mini');
  expect(watchBack('fullscreen', 'fullscreen', true)).toBeNull();
});
it('accepts an intentional downward swipe or flick, never a scrub or short drag', () => {
  expect(dockGesture(10, 72, 0)).toBe(true);
  expect(dockGesture(4, 32, 1)).toBe(true);
  expect(dockGesture(8, 28, 0)).toBe(false);
  expect(dockGesture(99, 75, 1)).toBe(false);
  expect(dockGesture(0, -100, -2)).toBe(false);
});
it.each([16, 48])('keeps the dock above navigation and sheet below 16:9 at inset %i', bottom => {
  const bounds = watchBounds(320, 24, bottom, 72);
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

it('docks a 16:9 picture clear of either edge, the cutout and the Home bar', () => {
  const bounds = watchBounds(400, 30, 16, 72, 8, 6);
  expect(bounds.picture).toBe(192);
  expect(bounds.miniHeight).toBe(108);
  expect(bounds.x + bounds.picture).toBe(400 - 6 - 12);
  expect(bounds.x - bounds.travel).toBe(8 + 12);
  expect(bounds.dock - (16 + 8 + 60)).toBe(12);
  expect(watchBounds(400, 30, 16, 0).dock).toBe(28);
  expect(miniDestination(-120, 0, 0, 0, bounds.travel, bounds.miniHeight)).toBe('left');
  expect(miniDestination(-45, 5, 0, 0, bounds.travel, bounds.miniHeight)).toBe('right');
  expect(miniDestination(-30, 5, -1, 0, bounds.travel, bounds.miniHeight)).toBe('left');
  expect(miniDestination(-5, 72, 0, 0, bounds.travel, bounds.miniHeight)).toBe('dismiss');
  expect(miniDestination(-5, 22, 0, 1.2, bounds.travel, bounds.miniHeight)).toBe('dismiss');
});
