import {useLayoutEffect, useMemo, useRef} from 'react';
import {Animated, PanResponder} from 'react-native';

// PanResponder supplies touch samples. One native tracking spring follows that target for the whole gesture.
export function useDismissDrag(direction: 1 | -1, enabled: boolean, dismiss: () => void) {
  const distance = useRef(new Animated.Value(0)).current;
  const target = useRef(new Animated.Value(0)).current;
  const height = useRef(0);
  const contentY = useRef(0);
  const latest = useRef({enabled, dismiss});
  useLayoutEffect(() => { latest.current = {enabled, dismiss}; }, [enabled, dismiss]);
  const gestures = useMemo(() => {
    let generation = 0;
    const makeResponder = (body: boolean) => {
      let captured = 0, origin = 0, delta = 0, startScroll = 0;
      let grantId = -1, tracking = false;
      const isCurrent = () => grantId === generation && latest.current.enabled;
      const sample = () => Math.min(height.current, Math.max(0, origin + captured + delta));
      const settle = (accept: boolean) => {
        generation++;
        tracking = false;
        distance.stopAnimation();
        if (accept && latest.current.enabled) latest.current.dismiss();
        else Animated.spring(distance, {toValue: 0, stiffness: 340, damping: 30, mass: 0.8,
          overshootClamping: true, useNativeDriver: true, isInteraction: false}).start();
      };
      return PanResponder.create({
        onStartShouldSetPanResponderCapture: () => {
          startScroll = body ? Math.max(0, contentY.current) : 0;
          return false;
        },
        onMoveShouldSetPanResponderCapture: (_, g) => {
          const travel = direction * g.dy - startScroll;
          if (isCurrent() || !latest.current.enabled || height.current <= 0 || g.numberActiveTouches !== 1 || travel < 7 ||
              travel < Math.abs(g.dx) * 1.2 || (body && contentY.current > 1)) return false;
          captured = travel;
          return true;
        },
        onPanResponderGrant: () => {
          // RN resets dy on grant. Retain the travel that crossed the capture threshold.
          const id = ++generation;
          grantId = id;
          tracking = false;
          delta = origin = 0;
          distance.stopAnimation(value => {
            if (id !== generation || !latest.current.enabled) return;
            origin = value;
            target.setValue(sample());
            Animated.spring(distance, {toValue: target, stiffness: 1800, damping: 38, mass: 0.24,
              overshootClamping: true, useNativeDriver: true, isInteraction: false}).start();
            tracking = true;
          });
        },
        onPanResponderMove: (_, g) => {
          if (!isCurrent()) return;
          delta = direction * g.dy;
          if (tracking) target.setValue(sample());
        },
        onPanResponderRelease: (_, g) => {
          if (!isCurrent()) return;
          delta = direction * g.dy;
          settle(sample() >= height.current * 0.27 || direction * g.vy > 0.6);
        },
        onPanResponderTerminate: () => { if (isCurrent()) settle(false); },
      }).panHandlers;
    };
    return {header: makeResponder(false), body: makeResponder(true), stop: () => {
      generation++;
      distance.stopAnimation();
    }};
  }, [direction, distance, target]);
  useLayoutEffect(() => {
    if (enabled) distance.setValue(0);
    return gestures.stop;
  }, [enabled, gestures, distance]);
  return {distance, height, contentY, gestures};
}
