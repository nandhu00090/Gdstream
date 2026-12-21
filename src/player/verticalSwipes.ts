import {useEffect, useMemo} from 'react';
import {Gesture} from 'react-native-gesture-handler';
import {cancelAnimation, useAnimatedStyle, useSharedValue, withSpring} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {clamp} from '../../watchPresentation';

const spring = {stiffness: 625, damping: 50, overshootClamping: true};

export function watchDragProgress(start: number, dy: number, height: number) {
  'worklet';
  return Math.max(0, Math.min(1, start - dy / Math.max(1, height)));
}

export function watchSnapOpen(progress: number, vy: number) {
  'worklet';
  return Math.abs(vy) >= 0.45 ? vy < 0 : progress >= 0.5;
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
  return clamp(clamp(initial, 0, 1) - dy / Math.max(1, height * 0.60), brightness ? 0.01 : 0, 1);
}

export function useTrailerPan(fullscreen: boolean, enabled: boolean, change: () => void) {
  const dy = useSharedValue(0);
  const start = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const lift = liftTransform(dy.value);
    return {transform: [{translateY: lift.translateY}, {scale: lift.scale}]};
  });
  const pan = useMemo(() => Gesture.Pan().withTestId('trailer-pan').enabled(enabled)
    .maxPointers(1).hitSlop({bottom: fullscreen ? -76 : -52})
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
  const origin = useSharedValue(0);
  const start = useSharedValue(0);
  const offset = useSharedValue(0);
  const meter = useSharedValue(0);
  const left = useSharedValue(false);
  const intent = useSharedValue<'tray' | 'exit' | 'level' | 'none'>('none');
  const controls = useSharedValue(false);
  const sequence = useSharedValue(0);
  const baseline = useSharedValue({brightness: 0.65, volume: 0.8});
  const style = useAnimatedStyle(() => {
    const lift = liftTransform(offset.value);
    return {transform: [{translateY: lift.translateY}, {scale: lift.scale}]};
  });

  // Query before crossing touch slop. Late reads must never reset a drag
  // already in progress or a second contact that replaced it.
  const sample = useMemo(() => async (id: number) => {
    const levels = await readLevels();
    if (sequence.value === id) baseline.value = levels;
  }, [baseline, readLevels, sequence]);

  // Prime the first fast flick even when the native read takes longer than touch slop.
  useEffect(() => {
    if (enabled && !visible && !open) void sample(sequence.value);
  }, [enabled, visible, open, sample, sequence]);

  const pan = useMemo(() => Gesture.Pan().withTestId('landscape-pan').enabled(enabled)
    .maxPointers(1).activeOffsetY(open ? 9 : [-9, 9]).failOffsetX([-14, 14])
    .onTouchesDown((event, manager) => {
      'worklet';
      const {x, absoluteX, absoluteY} = event.allTouches[0];
      const bar = seekbar.value;
      const scrub = visible && !open && bar.width > 0 &&
        absoluteX >= bar.x && absoluteX <= bar.x + bar.width &&
        absoluteY >= bar.y && absoluteY <= bar.y + bar.height;
      if (scrub || (open && scrollY.value > 1) || (!open && !visible && zoomed && x >= width * 0.22 && x <= width * 0.78)) {
        manager.fail();
      }
    })
    .onBegin(event => {
      'worklet';
      intent.value = 'none';
      origin.value = event.absoluteY;
      controls.value = visible || open;
      left.value = event.x < width / 2;
      sequence.value += 1;
      if (!controls.value) scheduleOnRN(sample, sequence.value);
    })
    .onStart(event => {
      'worklet';
      sequence.value += 1;
      const dy = event.absoluteY - origin.value;
      if (!controls.value) {
        if (visible || open) return;
        intent.value = 'level';
        start.value = left.value ? baseline.value.brightness : baseline.value.volume;
        meter.value = swipeLevel(start.value, dy, height, left.value);
        scheduleOnRN(apply, left.value, meter.value, false);
      } else if (open || (dy < 0 && available)) {
        intent.value = 'tray';
        cancelAnimation(phase);
        start.value = phase.value;
        scheduleOnRN(begin, !open);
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
      if (intent.value === 'level' && !visible && !open) {
        meter.value = swipeLevel(start.value, dy, height, left.value);
        scheduleOnRN(apply, left.value, meter.value, false);
      }
    })
    .onEnd((event, success) => {
      'worklet';
      if (intent.value === 'tray') {
        const expand = success ? watchSnapOpen(phase.value, event.velocityY / 1000) : open;
        scheduleOnRN(settle, open ? (expand ? 'stay' : 'close') : (expand ? 'open' : 'cancel'));
      } else if (intent.value === 'exit') {
        offset.value = withSpring(0, spring);
        const exit = success && commitSwipe(event.absoluteY - origin.value, event.velocityY);
        scheduleOnRN(settle, exit ? 'exit' : 'cancel');
      } else if (intent.value === 'level') {
        baseline.value = {...baseline.value, [left.value ? 'brightness' : 'volume']: meter.value};
        scheduleOnRN(apply, left.value, meter.value, true);
      }
      intent.value = 'none';
    }), [enabled, visible, open, available, zoomed, width, height, scrollY, seekbar, phase, travel, origin,
      start, left, controls, intent, offset, meter, sequence, baseline, sample, apply, begin, settle]);
  return {pan, style, meter};
}
