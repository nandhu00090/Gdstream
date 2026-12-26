import React, {useCallback, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Keyboard, Pressable, StyleSheet, View} from 'react-native';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Motion, {type SharedValue, cancelAnimation, useAnimatedStyle, useSharedValue, withSpring, withTiming} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import Icon from 'react-native-vector-icons/Feather';
import {clamp, collapseDistance, liftDistance, portraitPhase, miniDestination, shouldDock, watchBounds, watchTransform,
  type WatchWindow, type WatchMode} from '../../watchPresentation';
import {commitSwipe} from '../player/verticalSwipes';
import type {PlayerValue} from '../player/playerValue';

const spring = {stiffness: 324, damping: 36, mass: 1, overshootClamping: true};

// Reanimated 4 stops on relative energy. Critical damping, ~280 ms to rest.
const dockSpring = {stiffness: 1156, damping: 68, mass: 1, energyThreshold: 1e-6, overshootClamping: true};

function edgeOpacity(width: number, rightDock: number, x: number) {
  'worklet';
  return clamp((width - x) / (width - rightDock), 0, 1);
}

// Removing a Reanimated style can leave the last opacity on a mounted view.
// Explicitly restore static Details and the underlying episode list after docking.
export function useWatchDetailOpacity(phase: {value: number}, inline: boolean) {
  return useAnimatedStyle(() => ({opacity: inline ? 1 - timelineMix(phase.value) : 1}));
}

export function useFloatingPlayer(mode: WatchMode, session: object | null, window: WatchWindow) {
  const {width, height, top, bottom, navigation, header, left, right} = window;
  // Keep the dock geometry through reverse expansion if Search still owns the IME.
  const trackKeyboard = mode !== 'fullscreen' && !!session;
  const [ime, setIme] = useState<ReturnType<typeof Keyboard.metrics>>();
  useLayoutEffect(() => {
    if (!trackKeyboard) return;
    const show = Keyboard.addListener('keyboardDidShow', event => setIme(event.endCoordinates));
    const hide = Keyboard.addListener('keyboardDidHide', () => setIme(undefined));
    setIme(Keyboard.metrics());
    return () => { show.remove(); hide.remove(); };
  }, [trackKeyboard]);
  const keyboard = trackKeyboard ? ime ?? undefined : undefined;
  const bounds = useMemo(() => watchBounds({width, height, top, bottom, navigation, header, left, right}, keyboard),
    [width, height, top, bottom, navigation, header, left, right, keyboard]);
  const phase = useSharedValue(0);
  const [settling, setSettling] = useState(false);
  const revision = useRef(0);
  const committed = useSharedValue(mode === 'mini');
  const expanding = useRef<object | null>(null);
  const dockingOverDestination = useRef(false);
  const x = useSharedValue(bounds.maxX);
  const y = useSharedValue(bounds.maxY);

  // A Search header/IME resize must preserve the chosen horizontal dock.
  useLayoutEffect(() => { x.value = bounds.maxX; }, [session, bounds.maxX, x]);

  // Move the render limit with the picture and its hit targets. The gesture
  // itself always clamps against the new target, even midway through a lift.
  const limitY = useSharedValue(bounds.maxY);
  const previous = useRef({session, maxY: bounds.maxY});
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = {session, maxY: bounds.maxY};
    if (last.session === session && last.maxY === bounds.maxY) return;
    if (trackKeyboard && last.session === session) {
      limitY.value = withTiming(bounds.maxY, {duration: 210});
      y.value = withTiming(bounds.maxY, {duration: 210});
    } else {
      limitY.value = bounds.maxY;
      y.value = bounds.maxY;
    }
  }, [trackKeyboard, session, bounds.maxY, limitY, y]);

  useLayoutEffect(() => {
    ++revision.current;
    setSettling(false);
    committed.value = mode === 'mini';
    // Keep the actual dock coordinates throughout reverse expansion.
    if (mode === 'portrait' && session) {
      cancelAnimation(x);
      cancelAnimation(y);
      if (expanding.current !== session) phase.value = withSpring(0, dockSpring);
    } else if (mode === 'mini' && dockingOverDestination.current) {
      if (phase.value <= 0) y.value = bounds.maxY;
      phase.value = withSpring(1, dockSpring);
    } else phase.value = mode === 'mini' ? 1 : 0;
    expanding.current = null;
    dockingOverDestination.current = false;
    return () => { ++revision.current; };
  }, [mode, session, phase, committed]);

  // Recommendations replace the page immediately. Animate only the video
  // over that destination instead of fading the outgoing page over Home.
  const dockOverDestination = () => { dockingOverDestination.current = true; };

  const reverseDock = useCallback(() => {
    // Invalidate even a completion already queued on the JS thread.
    ++revision.current;
    setSettling(false);
    committed.value = false;
    cancelAnimation(x);
    cancelAnimation(y);
    if (mode === 'mini') expanding.current = session;
    phase.value = withSpring(0, dockSpring);
  }, [phase, committed, mode, session, x, y]);

  const collapse = (finish: () => void, immediate: boolean, velocity = 0) => {
    committed.value = true;
    const id = ++revision.current;
    if (immediate) {
      phase.value = 1;
      finish();
      return;
    }
    if (phase.value <= 0) y.value = bounds.maxY;
    setSettling(true);
    const commit = () => {
      if (revision.current !== id) return;
      setSettling(false);
      finish();
    };
    phase.value = withSpring(1, {...dockSpring, velocity}, finished => {
      if (finished) scheduleOnRN(commit);
    });
  };

  const detailStyle = useWatchDetailOpacity(phase, true);
  const scrimStyle = useAnimatedStyle(() => ({opacity: 0.5 * (1 - clamp(phase.value, 0, 1))}));
  const controls = useMemo(() => ({bounds, phase, x, y, limitY, committed}),
    [bounds, phase, x, y, limitY, committed]);
  return {controls, bounds, committed, phase, x, y, limitY, detailStyle, scrimStyle, collapse, settling, reverseDock, dockOverDestination};
}

type MotionState = ReturnType<typeof useFloatingPlayer>;

// Keep one transform owner and the same operation order in every mode.
// Swapping animated styles on the mounted Android surface can leave stale offsets.
export function useWatchFrameStyle({bounds, phase, x, y, limitY}: MotionState,
  fullscreen: boolean, exitDrag: SharedValue<number>) {
  return useAnimatedStyle(() => {
    const progress = fullscreen ? 0 : phase.value;
    const feedback = fullscreen ? clamp(exitDrag.value / liftDistance, 0, 1) : clamp(progress, -1, 0);
    const fade = 1 - edgeOpacity(bounds.width, bounds.maxX, x.value);
    return {
      ...watchTransform(bounds, progress, x.value, y.value, limitY.value, feedback),
      opacity: 1 - clamp(progress, 0, 1) * fade,
    };
  });
}

export function usePortraitPan({bounds, phase, y, limitY, committed}: MotionState, enabled: boolean, dock: (velocity: number) => void, expand: () => void) {
  const distance = useSharedValue(1);
  const origin = useSharedValue(0);
  const startPixels = useSharedValue(0);
  return useMemo(() => Gesture.Pan().withTestId('portrait-pan').enabled(enabled)
    .maxPointers(1).activeOffsetY([-9, 4]).failOffsetX([-14, 14])
    .onBegin(event => {
      'worklet';
      origin.value = event.absoluteY;
      // A high side dock can be almost level with the touch. Avoid mapping
      // a single pixel of movement to a complete collapse on a re-grab.
      const dockY = phase.value > 0 ? clamp(y.value, bounds.minY, limitY.value) : bounds.maxY;
      distance.value = Math.max(bounds.height * 0.5, collapseDistance(bounds, event.y, dockY));
    })
    .onStart(() => {
      'worklet';
      cancelAnimation(phase);
      // Grabbing a reversing spring starts at its current pixels, not at
      // the top of the screen or a newly assigned bottom dock.
      if (phase.value <= 0) y.value = bounds.maxY;
      startPixels.value = phase.value * (phase.value < 0 ? liftDistance : distance.value);
    })
    .onUpdate(event => {
      'worklet';
      // Use screen coordinates: the detector itself scales under the finger
      // and Android resets relative translation when activation slop passes.
      const translationY = event.absoluteY - origin.value;
      phase.value = portraitPhase(startPixels.value, translationY, distance.value);
    })
    .onEnd((event, success) => {
      'worklet';
      const velocity = success ? event.velocityY : 0;
      // The release can carry the last few pixels of a fast upward flick.
      const delta = event.absoluteY == null ? phase.value * (phase.value < 0 ? liftDistance : distance.value)
        : startPixels.value + event.absoluteY - origin.value;
      if (success && delta < 0 && commitSwipe(-delta, -velocity)) {
        phase.value = withSpring(0, dockSpring);
        scheduleOnRN(expand);
        return;
      }
      const commit = success && delta >= 0 && shouldDock(phase.value, velocity);
      if (commit) {
        committed.value = true;
        scheduleOnRN(dock, velocity / distance.value);
      }
      else phase.value = withSpring(0, {...dockSpring, velocity: delta < 0 ? 0 : velocity / distance.value});
    }), [bounds, committed, enabled, distance, origin, startPixels, phase, y, limitY, dock, expand]);
}

export function timelineMix(phase: number) {
  'worklet';
  return clamp(phase / .35, 0, 1);
}

export function playbackFraction(time: number, duration: number) {
  'worklet';
  return duration > 0 ? clamp(time / duration, 0, 1) : 0;
}

export function MiniProgress({clock, duration, width, phase}: {phase: SharedValue<number>; clock: PlayerValue<number>; duration: PlayerValue<number>; width: number}) {
  const fraction = useSharedValue(playbackFraction(clock.current, duration.current));
  useLayoutEffect(() => {
    const update = () => { fraction.value = playbackFraction(clock.current, duration.current); };
    update();
    const stopClock = clock.subscribe(update);
    const stopLength = duration.subscribe(update);
    return () => { stopClock(); stopLength(); };
  }, [clock, duration, fraction]);
  const fill = useAnimatedStyle(() => ({transform: [{translateX: (fraction.value - 1) * width}]}));
  const alpha = useAnimatedStyle(() => ({opacity: timelineMix(phase.value)}));
  return <Motion.View pointerEvents="none" style={[styles.track, alpha]}>
    <Motion.View testID="mini-progress" style={[styles.fill, fill]}/>
  </Motion.View>;
}

export const FloatingControls = React.memo(function FloatingControls({motion, clock, duration, paused, toggle, close, expand, Button}: {
  motion: MotionState['controls']; clock: PlayerValue<number>; duration: PlayerValue<number>; paused: boolean;
  toggle: () => void; close: () => void; expand: () => void; Button: React.ComponentType<any>;
}) {
  const {x, y, bounds, phase, committed, limitY} = motion;
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const moved = useSharedValue(false);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  // Keep the same recognizers alive when the dock spring finishes mid-swipe.
  const pan = useMemo(() => {
    const drag = (horizontal: boolean) => {
      const gesture = Gesture.Pan().maxPointers(1);
      if (horizontal) gesture.withTestId('mini-pan').activeOffsetX([-10, 10]).failOffsetY([-18, 18]);
      else gesture.withTestId('mini-vertical').activeOffsetY([-10, 10]).failOffsetX([-10, 10]);
      return gesture
        .onTouchesDown(event => {
          'worklet';
          const finger = event.allTouches[0];
          if (!finger) return;
          moved.value = false;
          touchX.value = finger.absoluteX;
          touchY.value = finger.absoluteY;
        })
        .onTouchesMove(event => {
          'worklet';
          const finger = event.allTouches[0];
          if (finger && (Math.abs(finger.absoluteX - touchX.value) > 8 ||
            Math.abs(finger.absoluteY - touchY.value) > 8)) moved.value = true;
        })
        .onBegin(event => {
          'worklet';
          startX.value = x.value - event.absoluteX;
          startY.value = y.value - event.absoluteY;
        })
        .onStart(() => {
          'worklet';
          moved.value = true;
          cancelAnimation(x);
          cancelAnimation(y);
        })
        .onUpdate(event => {
          'worklet';
          x.value = clamp(startX.value + event.absoluteX, bounds.minX, bounds.width);
          y.value = clamp(startY.value + event.absoluteY, bounds.minY, bounds.maxY);
        })
        .onEnd((event, success) => {
          'worklet';
          const vx = success ? event.velocityX : 0;
          const vy = success ? event.velocityY : 0;
          if (!committed.value) return;
          // Fast flicks may end before Android delivers the first update.
          if (success && event.absoluteX != null) x.value = clamp(startX.value + event.absoluteX, bounds.minX, bounds.width);
          const dx = Math.max(event.translationX, event.absoluteX == null ? 0 : event.absoluteX - touchX.value);
          const target = miniDestination(bounds, x.value, y.value, success ? dx : 0, vx, vy);
          if (target.dismiss) {
            x.value = withTiming(bounds.width, {duration: 160}, finished => {
              if (finished) scheduleOnRN(close);
            });
            return;
          }
          x.value = withSpring(target.left ? bounds.minX : bounds.maxX, {...spring, velocity: vx});
          y.value = withSpring(target.y, {...spring, velocity: vy});
        });
    };
    return Gesture.Race(drag(true), drag(false));
  }, [bounds, close, committed, moved, startX, startY, touchX, touchY, x, y]);

  // The controls have the final mini size. Match the moving picture's
  // center and scale so taps land on the visible frame throughout docking.
  const cardStyle = useAnimatedStyle(() => {
    const p = clamp(phase.value, 0, 1);
    return {
      transform: [
        {translateX: p * x.value + (1 - p) * (bounds.width - bounds.picture) / 2},
        {translateY: p * clamp(y.value, bounds.minY, limitY.value) + (1 - p) * (bounds.top + (bounds.height - bounds.miniHeight) / 2)},
        {scale: p + (1 - p) * bounds.width / bounds.picture},
      ],
      opacity: edgeOpacity(bounds.width, bounds.maxX, x.value),
    };
  });
  return <GestureDetector gesture={pan}>
    <Motion.View testID="miniplayer" collapsable={false} style={[styles.card, {width: bounds.picture}, cardStyle]}>
      <Pressable testID="mini-body" accessibilityLabel="Expand player" accessibilityRole="button"
        style={StyleSheet.absoluteFill} onPress={event => {
          if (committed.value && (!event || !moved.value)) expand();
        }}/>
      <Button catalog touchScaleOnly focusId="mini_pause" accessibilityRole="button" accessibilityLabel={paused ? 'Play' : 'Pause'}
        style={[styles.button, {left: 3}]} onPress={toggle}>
        <Icon name={paused ? 'play' : 'pause'} size={20} color="#FFFFFF"/>
      </Button>
      <Button catalog touchScaleOnly focusId="mini_close" accessibilityRole="button" accessibilityLabel="Close player"
        style={[styles.button, {right: 3}]} onPress={close}>
        <Icon name="x" size={22} color="#FFFFFF"/>
      </Button>
      <MiniProgress phase={phase} clock={clock} duration={duration} width={bounds.picture}/>
    </Motion.View>
  </GestureDetector>;
});

const styles = StyleSheet.create({
  card: {position: 'absolute', top: 0, left: 0, aspectRatio: 16 / 9, borderRadius: 12, overflow: 'hidden', zIndex: 121, elevation: 2, shadowColor: 'transparent'},
  button: {position: 'absolute', top: 3, width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: 22, backgroundColor: 'rgba(7,8,12,0.54)'},
  fill: {height: 2, backgroundColor: '#E11D48'},
  track: {position: 'absolute', overflow: 'hidden', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(255,255,255,0.3)'},
});
