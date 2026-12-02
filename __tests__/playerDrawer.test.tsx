import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Animated, Dimensions, StyleSheet} from 'react-native';
import {PlayerPanel} from '../src/components/PlayerGlass';

test('landscape picker floats inside the viewport and closes after the exit motion', async () => {
  jest.useFakeTimers();
  const original = {window: Dimensions.get('window'), screen: Dimensions.get('screen')};
  const screen = {width: 960, height: 540, scale: 1, fontScale: 1};
  const spring = jest.spyOn(Animated, 'spring');
  const closed = jest.fn(), dismiss = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  try {
    Dimensions.set({window: screen, screen});
    await act(async () => { tree = Renderer.create(<PlayerPanel closing={false} dismiss={dismiss} onClosed={closed} />); });
    const drawer = tree.root.findByProps({testID: 'player-drawer'});
    expect(StyleSheet.flatten(drawer.props.style)).toMatchObject({width: 960 * 0.33, height: 516, marginRight: 12, borderRadius: 20});
    expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({useNativeDriver: true, toValue: 1}));
    await act(async () => tree.update(<PlayerPanel closing dismiss={dismiss} onClosed={closed} />));
    expect(drawer.props.pointerEvents).toBe('none');
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(closed).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => tree?.unmount());
    Dimensions.set(original);
    spring.mockRestore();
    jest.useRealTimers();
  }
});
