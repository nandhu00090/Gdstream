import React from 'react';
import {PanResponder, ScrollView, StyleSheet} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {PortraitSettingsSheet} from '../src/components/PortraitSettingsSheet';

it('tracks a header pull and only hands off list drags at the top of the portrait sheet', async () => {
  const create = jest.spyOn(PanResponder, 'create');
  const dismiss = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  jest.useFakeTimers();
  try {
    await act(async () => {
      tree = Renderer.create(<PortraitSettingsSheet tab="audio" screenHeight={800} below={240} left={0} right={0} dismiss={dismiss}>
        {props => <ScrollView {...props}/>}
      </PortraitSettingsSheet>);
    });
    const sheet = tree.root.findByProps({testID: 'portrait-settings'});
    const list = tree.root.findByType(ScrollView);
    const pan = create.mock.calls[create.mock.results.findIndex(r =>
      r.value.panHandlers.onResponderGrant === sheet.props.onResponderGrant)][0];
    const touch = (pageY: number) => ({nativeEvent: {pageY}} as any);
    const move = (dy: number) => ({dx: 0, dy, vy: 0, numberActiveTouches: 1} as any);
    const start = (y: number) => {
      pan.onStartShouldSetPanResponderCapture!(touch(y), move(0));
      return pan.onMoveShouldSetPanResponderCapture!(touch(y + 10), move(10));
    };
    list.props.onScroll({nativeEvent: {contentOffset: {y: 70}}});
    expect(start(610)).toBe(false);
    expect(start(470)).toBe(true);
    await act(async () => {
      pan.onPanResponderGrant!(touch(480), move(0));
      pan.onPanResponderMove!(touch(510), move(30));
    });
    const pull = StyleSheet.flatten(sheet.props.style).transform[0].translateY;
    expect(typeof pull === 'number' ? pull : pull.__getValue()).toBe(40);
    await act(async () => {
      pan.onPanResponderRelease!(touch(510), move(30));
      jest.advanceTimersByTime(850);
    });
    expect(dismiss).not.toHaveBeenCalled();
    list.props.onScroll({nativeEvent: {contentOffset: {y: 0}}});
    expect(start(610)).toBe(true);
    await act(async () => {
      pan.onPanResponderGrant!(touch(620), move(0));
      pan.onPanResponderMove!(touch(740), move(120));
      pan.onPanResponderRelease!(touch(740), move(120));
      jest.advanceTimersByTime(200);
    });
    expect(dismiss).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => tree?.unmount());
    create.mockRestore();
    jest.useRealTimers();
  }
}, 30000);
