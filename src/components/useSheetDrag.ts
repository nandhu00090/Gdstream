import {useLayoutEffect, useMemo, useRef, type ComponentRef} from 'react';
import {Animated, Easing, PanResponder, Platform, ScrollView, type PanResponderGestureState} from 'react-native';

export function useSheetDrag(close: () => void, onClosed: () => void, instant = false, springExit = false, onLightweightEntry?: () => void) {
  const translateY = useMemo(() => new Animated.Value(420), []);
  const height = useRef(420);
  const scrollOffset = useRef(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const gestures = useMemo(() => {
    let generation = 0;
    let animating = false;
    let closing = false;
    let presented = false;
    let scrollHeld = false;
    let dragging = false;

    // Android's native ScrollView can cancel JS touches as soon as it crosses touch slop.
    // At the top, reserve the direction decision after DOWN. Upward motion immediately
    // returns the same touch sequence to native scrolling. Row taps still reach Pressable.
    const holdScroll = (hold: boolean) => {
      if (Platform.OS !== 'android' || scrollHeld === hold) return;
      scrollHeld = hold;
      scroll.current?.getNativeScrollRef()?.setNativeProps({scrollEnabled: !hold});
    };
    const releaseScroll = () => holdScroll(false);

    const springHome = (opening = false) => {
      const id = ++generation;
      dragging = false;
      if (instant) { animating = false; translateY.setValue(0); onLightweightEntry?.(); return; }
      animating = true;
      const base = {toValue: 0, isInteraction: false, useNativeDriver: true};
      const motion = opening && onLightweightEntry
        ? Animated.timing(translateY, {...base, duration: 210, easing: Easing.out(Easing.cubic)})
        : Animated.spring(translateY, {...base, stiffness: 320, damping: 32, mass: 0.8, overshootClamping: true});
      motion.start(({finished}) => {
        if (id !== generation) return;
        animating = false;
        if (finished) onLightweightEntry?.();
      });
    };

    const makeResponder = (body: boolean) => {
      let initialOffset = 0;
      let captured = 0;
      let travel = 0;
      let origin: number | undefined;
      let verticalDrag = false;
      const capture = (g: PanResponderGestureState) => {
        if (closing || dragging) return false;
        if (body && (g.dy < -4 || Math.abs(g.dx) > Math.max(4, Math.abs(g.dy)) || g.numberActiveTouches !== 1)) releaseScroll();
        if (g.numberActiveTouches !== 1) return false;
        // Only the part of the pull beyond the scroll boundary belongs to the sheet.
        const pull = g.dy - initialOffset;
        const vertical = body ? scrollOffset.current <= 1 && pull > 8 && pull > Math.abs(g.dx) * 1.2
          : pull > 4 && pull > Math.abs(g.dx);
        if (vertical) captured = pull;
        return vertical;
      };
      return PanResponder.create({
        onStartShouldSetPanResponderCapture: (_, g) => {
          if (dragging) return false;
          captured = 0;
          initialOffset = body && scrollOffset.current > 1 ? scrollOffset.current : 0;
          if (body) holdScroll(!closing && scrollOffset.current <= 1 && g.numberActiveTouches === 1);
          return false;
        },
        // Bubble on start so the close button wins taps. Capture on move also covers drags starting on it.
        onStartShouldSetPanResponder: (_, g) => !body && !closing && g.numberActiveTouches === 1,
        onMoveShouldSetPanResponder: (_, g) => !body && capture(g),
        onMoveShouldSetPanResponderCapture: (_, g) => capture(g),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          const id = ++generation;
          dragging = true;
          verticalDrag = captured > 0;
          travel = captured; // PanResponder resets dy on grant, after it has already crossed slop.
          if (animating) {
            animating = false;
            origin = undefined;
            translateY.stopAnimation(value => {
              if (id !== generation || !dragging) return;
              origin = value;
              translateY.setValue(Math.max(0, value + travel));
            });
          } else {
            origin = 0;
            translateY.setValue(Math.max(0, travel));
          }
        },
        onPanResponderMove: (_, g) => {
          if (!dragging || closing) return;
          if (!verticalDrag) {
            if (g.dy <= 4 || g.dy <= Math.abs(g.dx)) return;
            verticalDrag = true;
          }
          travel = captured + g.dy;
          if (origin !== undefined) translateY.setValue(Math.max(0, origin + travel));
        },
        onPanResponderRelease: (_, g) => {
          releaseScroll();
          if (!dragging || closing) return;
          dragging = false;
          const dy = captured + g.dy;
          if (verticalDrag && (dy >= Math.min(110, height.current * 0.24) || (g.vy >= 0.55 && dy > 24))) {
            closing = true;
            close();
          } else springHome();
        },
        onPanResponderTerminate: () => {
          releaseScroll();
          if (dragging && !closing) springHome();
        },
      }).panHandlers;
    };

    return {
      header: makeResponder(false), body: makeResponder(true), releaseScroll,
      enter() {
        closing = false;
        if (!presented) translateY.setValue(height.current);
        presented = true;
        springHome(true);
      },
      exit() {
        closing = true;
        dragging = false;
        releaseScroll();
        const id = ++generation;
        if (instant) { onClosed(); return; }
        const config = {toValue: height.current + 40, isInteraction: false, useNativeDriver: true};
        const motion = springExit
          ? Animated.spring(translateY, {...config, stiffness: 540, damping: 35, mass: 0.7, overshootClamping: true})
          : Animated.timing(translateY, {...config, duration: 200, easing: Easing.out(Easing.cubic)});
        motion.start(({finished}) => {
          if (finished && id === generation) onClosed();
        });
      },
      stop() {
        generation++;
        dragging = false;
        releaseScroll();
        translateY.stopAnimation();
      },
    };
  }, [close, onClosed, translateY, instant, springExit, onLightweightEntry]);
  useLayoutEffect(() => gestures.stop, [gestures]);
  return {translateY, height, scrollOffset, scroll, gestures};
}
