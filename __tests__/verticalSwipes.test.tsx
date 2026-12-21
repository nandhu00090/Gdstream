import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {useWatchMotion, useLandscapePan, swipeLevel, commitSwipe, liftTransform} from '../src/player/verticalSwipes';

test('vertical swipe feedback, cancellation thresholds and proportional levels', () => {
  expect(liftTransform(-50).translateY).toBeLessThan(0);
  expect(liftTransform(-50).scale).toBeGreaterThan(1);
  expect(liftTransform(0)).toEqual({translateY: 0, scale: 1});
  expect(commitSwipe(20, 400)).toBe(false);
  expect(commitSwipe(20, 700)).toBe(true);
  expect(commitSwipe(56, 0)).toBe(true);
  for (const brightness of [true, false]) {
    expect(swipeLevel(0.42, -24, 400, brightness)).toBeCloseTo(0.52);
    expect(swipeLevel(0.42, 24, 400, brightness)).toBeCloseTo(0.32);
    expect(swipeLevel(0.8, -200, 400, brightness)).toBe(1);
    expect(swipeLevel(0.15, 400, 400, brightness)).toBe(brightness ? 0.01 : 0);
  }
});

test('vertical swipe keeps a captured side, yields zoom pans and scrolls, and cancels interrupted previews', async () => {
  const settle = jest.fn(), begin = jest.fn(), apply = jest.fn();
  const readLevels = async () => ({brightness: 0.45, volume: 0.8});
  let pan: any, motion!: ReturnType<typeof useWatchMotion>;
  function Surface({visible, open = false, available = true}: {visible: boolean; open?: boolean; available?: boolean}) {
    motion = useWatchMotion();
    const gesture = useLandscapePan({visible, enabled: true, zoomed: true, width: 800, height: 400,
      open, available, motion, begin, settle, readLevels, apply});
    pan = gesture.pan.config;
    return null;
  }
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Surface visible={false}/>); });
  try {
    const fail = jest.fn();
    pan.onTouchesDown({allTouches: [{x: 400}]}, {fail});
    expect(fail).toHaveBeenCalled();
    expect(pan.failOffsetX).toEqual([-14, 14]);
    await act(async () => pan.onBegin({x: 100, absoluteY: 150}));
    pan.onStart({absoluteY: 140});
    pan.onUpdate({x: 700, absoluteY: 126});
    expect(apply).toHaveBeenLastCalledWith(true, 0.55, false);
    pan.onEnd({absoluteY: 126, velocityY: -900}, true);
    expect(settle).not.toHaveBeenCalled();

    await act(async () => tree.update(<Surface visible/>));
    motion.seekbar.value = {x: 80, y: 205, width: 650, height: 28};
    pan.onTouchesDown({allTouches: [{x: 400, absoluteX: 400, absoluteY: 220}]}, {fail});
    expect(fail).toHaveBeenCalledTimes(2);
    motion.phase.value = 0.2;
    motion.travel.value = 200;
    pan.onBegin({x: 400, absoluteY: 150});
    pan.onStart({absoluteY: 138});
    pan.onUpdate({absoluteY: 90});
    expect(motion.phase.value).toBeCloseTo(0.50);
    expect(begin).toHaveBeenCalledWith(true);
    pan.onEnd({absoluteY: 90, velocityY: -900}, false);
    expect(settle).toHaveBeenLastCalledWith('cancel');
    await act(async () => tree.update(<Surface visible open/>));
    motion.scrollY.value = 30;
    pan.onTouchesDown({allTouches: [{x: 400}]}, {fail});
    expect(fail).toHaveBeenCalledTimes(3);
    await act(async () => tree.update(<Surface visible available={false}/>));
    pan.onBegin({x: 650, absoluteY: 120});
    pan.onStart({absoluteY: 132});
    pan.onEnd({absoluteY: 142, velocityY: 740}, true);
    expect(settle).toHaveBeenLastCalledWith('exit');
  } finally { await act(async () => tree.unmount()); }
});
