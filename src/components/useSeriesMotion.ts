import {useCallback, useLayoutEffect, useMemo, useRef} from 'react';
import {cancelAnimation, Easing, useAnimatedStyle, useDerivedValue, useSharedValue, withTiming} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {canFlyPoster, type CardAnchor, type createPosterBridge} from './PosterFlight';

type Rect = NonNullable<CardAnchor['rect']>;
const OPEN = 230;
const CLOSE = 200;
const FADE = 140;

// Linear clocks let the clip and its contents share a frame without JS timers.
export function seriesFrame(rect: Rect | null, width: number, height: number, entry: number, exit: number) {
  'worklet';
  const closing = exit < .5 ? 4 * exit ** 3 : 1 - 4 * (1 - exit) ** 3;
  // Distance left for cubic ease-out on entry, cubic ease-in-out on Back.
  const remaining = rect ? closing + (1 - closing) * (1 - entry) ** 3 : 0;
  const x = rect ? (rect.x + (rect.width - width) / 2) * remaining : 0;
  const y = rect ? (rect.y + (rect.height - height) / 2) * remaining : 0;
  const sx = rect ? 1 + (rect.width / width - 1) * remaining : 1;
  const sy = rect ? 1 + (rect.height / height - 1) * remaining : 1;
  const reveal = rect ? (1 - Math.min(1, (1 - entry) * OPEN / 110) ** 3) *
    Math.max(0, 1 - exit * CLOSE / 70) : entry;
  return {
    root: {
      opacity: rect ? 1 : 1 - exit,
      borderRadius: 12 * remaining / Math.min(sx, sy),
      transform: [{translateX: x}, {translateY: y}, {scaleX: sx}, {scaleY: sy}],
    },
    // Invert the expanding clip. Images, text and the list keep their native aspect ratio.
    style: {
      opacity: reveal,
      transform: [{scaleX: 1 / sx}, {scaleY: 1 / sy}, {translateX: -x},
        {translateY: -y + (rect ? 12 * (1 - reveal) : 0)}],
    },
    hero: {transform: [{scale: rect ? 1 + .03 * (1 - reveal) : 1}]},
  };
}

export function useSeriesMotion(route: string | null, lightweight: boolean,
  bridge: ReturnType<typeof createPosterBridge>, covered: boolean, width: number, height: number) {
  const source = useMemo(() => route && bridge.source?.keys.includes(route) ? bridge.source : null, [route, bridge]);
  const active = !!route && !covered;
  const previous = useRef<string | null>(null);
  const closing = useRef<(() => void) | null>(null);
  const from = source?.rect;
  const origin = active && from && canFlyPoster(from, {width, height}, true, lightweight, false) ? from : null;
  // Undefined until Back, null when the original card is no longer available.
  const landing = useSharedValue<Rect | null | undefined>(undefined);
  const entry = useSharedValue(0);
  const exit = useSharedValue(0);

  useLayoutEffect(() => {
    const opening = active && previous.current !== route;
    previous.current = route;
    if (source && bridge.source === source) bridge.source = null;
    exit.value = 0;
    landing.value = undefined;
    if (opening) {
      entry.value = 0;
      entry.value = withTiming(1, {duration: origin ? OPEN : FADE, easing: Easing.linear});
    } else entry.value = route ? 1 : 0;
    return () => { closing.current = null; };
  }, [route, active, origin, source, bridge, landing, entry, exit]);

  const dismiss = useCallback((pop: () => void) => {
    if (!active) { pop(); return; }
    if (closing.current) return;
    const finish = () => {
      if (closing.current === finish) pop();
    };
    closing.current = finish;
    const collapse = (target: Rect | null) => {
      if (closing.current !== finish) return;
      cancelAnimation(entry);
      landing.value = target;
      exit.value = withTiming(1, {duration: target ? CLOSE : FADE, easing: Easing.linear},
        done => { if (done) scheduleOnRN(finish); });
    };
    // Only Back measures. A recycled FlashList cell loses its original ref.
    const node = source?.node.current;
    if (!origin || !node?.measureInWindow) return collapse(null);
    let waiting = true;
    const deadline = setTimeout(() => { waiting = false; collapse(null); }, 48);
    node.measureInWindow((x, y, w, h) => {
      if (!waiting) return;
      clearTimeout(deadline);
      const rect = {x, y, width: w, height: h};
      collapse(canFlyPoster(rect, {width, height}, source?.node.current === node, false, false) ? rect : null);
    });
  }, [active, source, origin, width, height, landing, entry, exit]);

  const frame = useDerivedValue(() => {
    const rect = landing.value === undefined ? origin : landing.value;
    return seriesFrame(rect, width, height, active ? entry.value : 1, active ? exit.value : 0);
  });
  const root = useAnimatedStyle(() => frame.value.root);
  const style = useAnimatedStyle(() => frame.value.style);
  const hero = useAnimatedStyle(() => frame.value.hero);
  const underlay = useAnimatedStyle(() => ({
    opacity: active && (!origin || entry.value === 1) && exit.value === 0 ? 0 : 1,
  }));
  return {root, style, hero, underlay, dismiss};
}
