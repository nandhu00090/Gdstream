import {useLayoutEffect, useMemo} from 'react';
import {Gesture} from 'react-native-gesture-handler';
import {cancelAnimation, useAnimatedStyle, useSharedValue, withSpring} from 'react-native-reanimated';
import {scheduleOnRN, scheduleOnUI} from 'react-native-worklets';
import {clamp} from '../../watchPresentation';
import {onyxHaptics} from '../utils/onyxHaptics';

export function enteredBoost(previous: number, next: number) {
  'worklet';
  return previous <= 1 && next > 1;
}

const spring = {stiffness: 625, damping: 50, overshootClamping: true};

export function watchDragProgress(start: number, dy: number, height: number) {
  'worklet';
  return Math.max(0, Math.min(1, start - dy / Math.max(1, height)));
}

export function watchSnapOpen(progress: number, velocityY: number, wasOpen: boolean) {
  'worklet';
  if (Math.abs(velocityY) > 400) return velocityY < 0;
  return wasOpen ? progress > 0.75 : progress >= 0.25;
}

export function useWatchMotion() {
  const phase = useSharedValue(0);
  const travel = useSharedValue(180);
  const scrollY = useSharedValue(0);
  const seekbar = useSharedValue({x: 0, y: 0, width: 0, height: 0});
  return useMemo(() => ({
    phase, travel, scrollY, seekbar,
    snap(open: boolean, done?: () => void) {
      phase.value = withSpring(open ? 1 : 0, {damping: 48, stiffness: 576, overshootClamping: true},
        finished => { if (finished && done) scheduleOnRN(done); });
    },
  }), [phase, travel, scrollY, seekbar]);
}
export type WatchMotion = ReturnType<typeof useWatchMotion>;

export function commitSwipe(distance: number, speed: number) {
  'worklet';
  return distance >= 56 || (distance >= 9 && speed >= 650);
}

export function liftTransform(dy: number) {
  'worklet';
  const lift = clamp(dy / 96, -1, 1);
  return {translateY: lift * 16, scale: 1 - lift * 0.025};
}

export function swipeLevel(initial: number, dy: number, height: number, brightness: boolean) {
  'worklet';
  const ceiling = brightness ? 1 : 2;
  const travel = Math.max(1, height * (brightness ? 0.60 : 0.42));
  return clamp(clamp(initial, 0, ceiling) - dy / travel, brightness ? 0.01 : 0, ceiling);
}

export function useTrailerPan(fullscreen: boolean, enabled: boolean, change: () => void) {
  const dy = useSharedValue(0);
  const start = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const lift = liftTransform(dy.value);
    return {transform: [{translateY: lift.translateY}, {scale: lift.scale}]};
  });
  // Keep an interrupted inline swipe from moving the fullscreen hit targets.
  useLayoutEffect(() => {
    cancelAnimation(dy);
    dy.value = 0;
  }, [dy, fullscreen]);
  const pan = useMemo(() => Gesture.Pan().withTestId('trailer-pan').enabled(enabled)
    .maxPointers(1).hitSlop(fullscreen ? {top: -88, bottom: -76} : {bottom: -52})
    .activeOffsetY(fullscreen ? 9 : -9).failOffsetY(fullscreen ? -8 : 8).failOffsetX([-14, 14])
    .onBegin(event => {
      'worklet';
      start.value = event.absoluteY;
    })
    .onUpdate(event => {
      'worklet';
      const delta = event.absoluteY - start.value;
      dy.value = fullscreen ? Math.max(0, delta) : Math.min(0, delta);
    })
    .onEnd((event, success) => {
      'worklet';
      const sign = fullscreen ? 1 : -1;
      if (success && commitSwipe(sign * (event.absoluteY - start.value), sign * event.velocityY)) {
        scheduleOnRN(change);
      }
      dy.value = withSpring(0, spring);
    }), [fullscreen, enabled, dy, start, change]);
  return {pan, style};
}

type LandscapeOptions = {
  enabled: boolean; visible: boolean; open: boolean; available: boolean; zoomed: boolean;
  width: number; height: number; motion: WatchMotion;
  begin: (preview: boolean) => void;
  settle: (action: 'open' | 'close' | 'cancel' | 'exit' | 'stay') => void;
  readLevels: () => Promise<{brightness: number; volume: number}>;
  apply: (brightness: boolean, value: number, end: boolean) => void;
};

export function useLandscapePan({enabled, visible, open, available, zoomed, width, height,
  motion: {phase, travel, scrollY, seekbar}, begin, settle, readLevels, apply}: LandscapeOptions) {
  // Publish one coherent layout + mode snapshot, including after rotation. Do
  // not replace the recognizer when cards arrive or the HUD auto-hides.
  const screen = useSharedValue({enabled, visible, open, available, zoomed, width, height});
  const sequence = useSharedValue(0);
  useLayoutEffect(() => {
    screen.value = {enabled, visible, open, available, zoomed, width, height};
  }, [screen, enabled, visible, open, available, zoomed, width, height]);
  useLayoutEffect(() => () => { sequence.value += 1; }, [sequence, enabled, visible, open, apply]);

  const origin = useSharedValue(0);
  const start = useSharedValue(0);
  const offset = useSharedValue(0);
  const meter = useSharedValue(0);
  const previousLevel = useSharedValue(0);
  const ticked = useSharedValue(false);
  const left = useSharedValue(false);
  const intent = useSharedValue<'tray' | 'exit' | 'level' | 'released' | 'none'>('none');
  const controls = useSharedValue(false);
  const delta = useSharedValue(0);

  return useMemo(() => {
    function updateLevel() {
      'worklet';
      const state = screen.value;
      if (!state.enabled || state.visible || state.open || start.value < 0) return;
      const next = swipeLevel(start.value, delta.value, state.height, left.value);
      if (!left.value && !ticked.value && enteredBoost(previousLevel.value, next)) {
        ticked.value = true;
        scheduleOnRN(onyxHaptics.tick);
      }
      previousLevel.value = next;
      meter.value = next;
      scheduleOnRN(apply, left.value, meter.value, false);
    }

    // Sample at touch-down, before crossing slop. If the native read arrives
    // late, replay the latest displacement once, never a guessed start value.
    const sample = async (id: number) => {
      const levels = await readLevels();
      scheduleOnUI(() => {
        'worklet';
        if (id !== sequence.value) return;
        start.value = left.value ? levels.brightness : levels.volume;
        previousLevel.value = start.value;
        ticked.value = false;
        if (intent.value === 'level' || intent.value === 'released') updateLevel();
        if (intent.value === 'released') {
          scheduleOnRN(apply, left.value, meter.value, true);
          intent.value = 'none';
        }
      });
    };

    const pan = Gesture.Pan().withTestId('landscape-pan').enabled(enabled)
      .maxPointers(1).activeOffsetY(open ? 10 : [-10, 10]).failOffsetX([-20, 20])
      .onTouchesDown((event, manager) => {
        'worklet';
        const state = screen.value;
        const {x, absoluteX, absoluteY} = event.allTouches[0];
        const bar = seekbar.value;
        const scrub = state.visible && !state.open && bar.width > 0 &&
          absoluteX >= bar.x && absoluteX <= bar.x + bar.width &&
          absoluteY >= bar.y && absoluteY <= bar.y + bar.height;
        const zoomPan = !state.open && !state.visible && state.zoomed &&
          x >= state.width * 0.22 && x <= state.width * 0.78;
        if (!state.enabled || scrub || zoomPan || (state.open && scrollY.value > 1)) manager.fail();
      })
      .onBegin(event => {
        'worklet';
        const state = screen.value;
        intent.value = 'none';
        origin.value = event.absoluteY;
        controls.value = state.visible || state.open;
        left.value = event.x < state.width / 2;
        start.value = -1;
        sequence.value += 1;
        if (state.enabled && !controls.value) scheduleOnRN(sample, sequence.value);
      })
      .onStart(event => {
        'worklet';
        const state = screen.value;
        if (!state.enabled || controls.value !== (state.visible || state.open)) return;
        // Absolute coordinates include Android activation slop and don't move
        // as the drawer or the exit feedback moves under the finger.
        const dy = event.absoluteY - origin.value;
        if (!controls.value) {
          intent.value = 'level';
          delta.value = dy;
          updateLevel();
        } else if (state.open || (dy < 0 && state.available)) {
          intent.value = 'tray';
          cancelAnimation(phase);
          start.value = phase.value;
          phase.value = watchDragProgress(start.value, dy, travel.value);
          scheduleOnRN(begin, !state.open);
        } else if (dy > 0) {
          intent.value = 'exit';
          scheduleOnRN(begin, false);
        }
      })
      .onUpdate(event => {
        'worklet';
        const dy = event.absoluteY - origin.value;
        if (intent.value === 'tray') phase.value = watchDragProgress(start.value, dy, travel.value);
        if (intent.value === 'exit') offset.value = Math.max(0, dy);
        if (intent.value === 'level') {
          delta.value = dy;
          updateLevel();
        }
      })
      .onEnd((event, success) => {
        'worklet';
        if (intent.value === 'tray') {
          const wasOpen = screen.value.open;
          const expand = success ? watchSnapOpen(phase.value, event.velocityY, wasOpen) : wasOpen;
          scheduleOnRN(settle, wasOpen ? (expand ? 'stay' : 'close') : (expand ? 'open' : 'cancel'));
        } else if (intent.value === 'exit') {
          offset.value = withSpring(0, spring);
          const exit = success && commitSwipe(event.absoluteY - origin.value, event.velocityY);
          scheduleOnRN(settle, exit ? 'exit' : 'cancel');
        } else if (intent.value === 'level') {
          if (start.value < 0) {
            intent.value = success ? 'released' : 'none';
            return;
          }
          scheduleOnRN(apply, left.value, meter.value, true);
        }
        intent.value = 'none';
      });
    return {pan, offset, meter};
  }, [screen, enabled, open, scrollY, seekbar, phase, travel, origin, start, left, controls, intent,
    offset, delta, meter, previousLevel, ticked, sequence, readLevels, apply, begin, settle]);
}
