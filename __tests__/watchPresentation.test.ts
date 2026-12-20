import {restoredOffset} from '../src/components/useCatalogViewport';
import {collapseDistance, dismissSettings, shouldDock, watchTransform, initialWatchMode, watchBack, watchBounds, miniDestination} from '../watchPresentation';

it('returns through portrait, ignores stale Back callbacks and leaves TV fullscreen-first', () => {
  expect(initialWatchMode(false)).toBe('portrait');
  expect(initialWatchMode(true)).toBe('fullscreen');
  expect(watchBack('fullscreen', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'fullscreen', false)).toBe('portrait');
  expect(watchBack('portrait', 'portrait', false)).toBe('mini');
  expect(watchBack('mini', 'mini', false)).toBe('mini');
  expect(watchBack('fullscreen', 'fullscreen', true)).toBeNull();
});
it('keeps the touched pixel under the finger, with a reversible transform and no layout writes', () => {
  const b = watchBounds(screen);
  for (const y of [0, 100, 200]) {
    const p = 160 / collapseDistance(b, y);
    const style = watchTransform(b, p, b.maxX, b.maxY);
    expect(Object.keys(style).sort()).toEqual(['borderRadius', 'transform']);
    const [, {translateY}, {scale}] = style.transform;
    expect(translateY! + b.height / 2 + (y - b.height / 2) * scale!).toBeCloseTo(160 + y);
    expect(style.borderRadius * scale!).toBeCloseTo(12 * p);
  }
  expect(watchTransform(b, -1, b.maxX, b.maxY).transform[2].scale).toBe(1);
  const mini = watchTransform(b, 1.1, b.minX, b.maxY + 200);
  expect(mini.transform[2].scale).toBeCloseTo(0.48);
  expect(mini.transform[1].translateY! + (b.height - b.miniHeight) / 2 + b.top).toBeCloseTo(b.maxY);
  expect(shouldDock(0.25, 650)).toBe(false);
  expect(shouldDock(0.251, 0)).toBe(true);
  expect(shouldDock(0.05, 651)).toBe(true);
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

it('projects both velocities, docks on either edge and clamps above the tabs', () => {
  const b = watchBounds(screen);
  expect(b.picture).toBe(192);
  expect(b.miniHeight).toBe(b.picture * 9 / 16);
  expect(b.maxX + b.picture).toBe(400 - 6 - 12);
  expect(b.minX).toBe(8 + 12);
  expect(b.minY).toBe(screen.header + 8);
  expect(b.maxY + b.miniHeight).toBe(840 - 16 - 8 - 60 - 12);
  expect(miniDestination(b, b.minX, 200, -90, 0, -1500)).toEqual({left: true, y: b.minY, dismiss: false});
  expect(miniDestination(b, 75, 320, 55, 750, 500)).toEqual({left: false, y: 390, dismiss: false});
  expect(miniDestination(b, 135, 450, -50, -600, 2000)).toEqual({left: true, y: b.maxY, dismiss: false});
  expect(miniDestination(b, b.maxX, 300, 100, 1500, 0).dismiss).toBe(false);
  expect(miniDestination(b, b.maxX + 20, 300, 20, 0, 0).dismiss).toBe(false);
  expect(miniDestination(b, b.maxX + 20, 300, 20, 1300, 0).dismiss).toBe(true);
  expect(miniDestination(b, b.maxX + b.picture / 2, 250, 120, 0, 0).dismiss).toBe(true);
});

it.each([840, 620, 520])('uses the keyboard edge once, including adjustResize to %i dp', height => {
  const keyboard = {height: 304, screenY: 520};
  const b = watchBounds({...screen, height}, keyboard);
  expect(b.maxY + b.miniHeight).toBe(508);
  expect(miniDestination(b, b.minX, 350, 0, 0, 2200).y).toBe(b.maxY);
  const frame = watchTransform(b, 1, b.minX, 999);
  expect(frame.transform[1].translateY! + b.top + (b.height + b.miniHeight) / 2).toBeCloseTo(508);
});

it('uses height when IME coordinates are unavailable and restores the navigation clearance after hide', () => {
  const lifted = watchBounds(screen, {height: 320});
  expect(lifted.maxY + lifted.miniHeight).toBe(508);
  const resting = watchBounds(screen, {height: 0});
  expect(resting).toEqual(watchBounds(screen));
  expect(resting.maxY + resting.miniHeight).toBe(744);
});
