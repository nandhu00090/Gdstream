import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import Motion, {useSharedValue} from 'react-native-reanimated';
import {useFloatingPlayer, usePortraitPan, useWatchFrameStyle} from '../src/components/FloatingPlayer';
import {watchTransform} from '../watchPresentation';

jest.mock('react-native-vector-icons/Feather', () => 'Icon');

test('catching a reverse spring retains the dock coordinates and passes continuously through portrait', async () => {
  const session = {};
  const expand = jest.fn(), dock = jest.fn();
  let motion!: ReturnType<typeof useFloatingPlayer>, pan: any;
  function Surface() {
    motion = useFloatingPlayer('portrait', session, {width: 400, height: 840, top: 30, header: 82,
      bottom: 16, navigation: 72, left: 8, right: 6});
    const frame = useWatchFrameStyle(motion, false, useSharedValue(0));
    pan = usePortraitPan(motion, true, dock, expand).config;
    return <Motion.View testID="frame" style={frame}/>;
  }
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Surface/>); });
  try {
    const frame = (): ReturnType<typeof watchTransform> =>
      StyleSheet.flatten(tree.root.findByProps({testID: 'frame'}).props.style);
    const {x, y, bounds, phase} = motion;
    x.value = bounds.minX;
    y.value = bounds.maxY - 140;
    // Freeze the UI halfway through the reverse spring and grab the same pixel.
    phase.value = 0.5;
    const half = watchTransform(bounds, 0.5, x.value, y.value);
    expect(frame().transform).toEqual(half.transform);
    pan.onBegin({y: 0, absoluteY: 320});
    pan.onStart();
    pan.onUpdate({absoluteY: 320});
    expect(frame().transform).toEqual(half.transform);
    pan.onUpdate({absoluteY: 330});
    // The touched top pixel also moves as the picture scales about its center.
    const top = (style: ReturnType<typeof watchTransform>) =>
      style.transform[1].translateY! + bounds.height * (1 - style.transform[2].scale!) / 2;
    expect(top(frame())).toBeCloseTo(top(half) + 10);
    pan.onUpdate({absoluteY: 320});
    expect(frame().transform).toEqual(half.transform);
    const home = 320 - (y.value - bounds.top) / 2;
    pan.onUpdate({absoluteY: home});
    expect(frame().transform[0].translateX).toBeCloseTo(0);
    expect(frame().transform[1].translateY).toBeCloseTo(0);
    expect(frame().transform[2].scale).toBe(1);
    pan.onUpdate({absoluteY: home - 24});
    expect(frame().transform[1].translateY).toBeCloseTo(-4);
    expect(frame().transform[2].scale).toBeGreaterThan(1);
    pan.onEnd({velocityY: 0}, false);
    expect(phase.value).toBe(0);
    expect(frame().borderRadius).toBe(0);
    expect(dock).not.toHaveBeenCalled();
    expect(expand).not.toHaveBeenCalled();
  } finally { await act(async () => tree.unmount()); }
});
