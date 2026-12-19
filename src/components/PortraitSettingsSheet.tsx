import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Animated, PanResponder, StyleSheet, type ScrollViewProps} from 'react-native';
import {clamp, dismissSettings} from '../../watchPresentation';

type Props = {
  tab: string; screenHeight: number; below: number; left: number; right: number;
  dismiss: () => void;
  children: (scroll: ScrollViewProps) => React.ReactNode;
};

export function PortraitSettingsSheet({tab, screenHeight, below, left, right, dismiss, children}: Props) {
  const height = Math.min(screenHeight * 0.45, Math.max(0, screenHeight - below));
  const [pull] = useState(() => new Animated.Value(0));
  const listTop = useRef(96);
  const offset = useRef(0);
  useLayoutEffect(() => { offset.current = 0; }, [tab]);
  const pan = useMemo(() => {
    let startY = 0, initial = 0, header = false;
    const reset = () => Animated.spring(pull, {toValue: 0, speed: 28, bounciness: 0, useNativeDriver: true}).start();
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: event => {
        startY = event.nativeEvent.pageY;
        header = startY < screenHeight - height + listTop.current;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 &&
        (header || offset.current <= 0) && g.dy > Math.max(6, Math.abs(g.dx) * 1.3),
      onPanResponderGrant: event => {
        initial = Math.max(0, event.nativeEvent.pageY - startY);
        pull.setValue(initial);
      },
      onPanResponderMove: (_, g) => pull.setValue(clamp(initial + g.dy, 0, height)),
      onPanResponderRelease: (_, g) => {
        if (!dismissSettings(initial + g.dy, g.vy, height)) return reset();
        Animated.timing(pull, {toValue: height, duration: 135, useNativeDriver: true}).start();
        dismiss();
      },
      onPanResponderTerminate: reset,
    });
  }, [screenHeight, height, pull, dismiss]);
  return <Animated.View testID="portrait-settings" {...pan.panHandlers}
    style={[styles.sheet, {height, left, right, transform: [{translateY: pull}]}]}>
    {children({
      onLayout: event => { listTop.current = event.nativeEvent.layout.y; },
      onScroll: event => { offset.current = event.nativeEvent.contentOffset.y; },
      bounces: false, overScrollMode: 'never', scrollEventThrottle: 16,
    })}
  </Animated.View>;
}

const styles = StyleSheet.create({
  sheet: {position: 'absolute', bottom: 0, maxHeight: '48%', zIndex: 157, backgroundColor: '#14161D',
    borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden'},
});
