import {useCallback, useLayoutEffect, useRef} from 'react';
import {cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {createPosterBridge, returnHero} from './PosterFlight';

type Page = 'series' | 'episode';

export function browseFrame(page: Page, entry: number, exit: number, fadeOnly: boolean) {
  'worklet';
  const series = page === 'series';
  const y = (1 - entry) * (series ? 24 : 18) + exit * 18;
  const scale = 1 - (series ? 0 : .04 * (1 - entry)) - .06 * exit;
  return {
    opacity: entry * (1 - exit),
    transform: [{translateY: fadeOnly ? 0 : y}, {scale: fadeOnly ? 1 : scale}],
  };
}

// Navigation owns these phases. Hydration, season changes and player ticks
// must never replay a route's entrance or schedule a second Back operation.
export function useBrowseMotion(page: Page, route: string | null, fadeOnly: boolean, bridge: ReturnType<typeof createPosterBridge>, covered = false) {
  const entry = useSharedValue(1);
  const exit = useSharedValue(0);
  const previous = useRef<string | null>(null);
  const closing = useRef<(() => void) | null>(null);
  const active = route !== null && !covered;
  useLayoutEffect(() => {
    const opening = previous.current !== route;
    previous.current = route;
    exit.value = 0;
    if (active && opening) {
      entry.value = 0;
      entry.value = withTiming(1, {
        duration: fadeOnly ? 140 : page === 'series' ? 220 : 200,
        easing: Easing.out(Easing.cubic),
      });
    } else entry.value = 1;
    return () => { closing.current = null; };
  }, [route, active, entry, exit, page, fadeOnly]);

  const dismiss = useCallback((pop: () => void) => {
    if (!active) { pop(); return; }
    if (closing.current) return;
    const finish = () => {
      if (closing.current !== finish) return;
      pop();
    };
    closing.current = finish;
    const fallback = () => {
      cancelAnimation(entry);
      exit.value = withTiming(1, {
        duration: fadeOnly || page === 'series' ? 140 : 160,
        easing: Easing.out(Easing.cubic),
      }, finished => {
        if (finished) scheduleOnRN(finish);
      });
    };
    if (fadeOnly) fallback();
    else returnHero(bridge, page === 'episode', () => closing.current === finish, finish, fallback);
  }, [active, page, fadeOnly, entry, exit, bridge]);

  // Only inner content enters. The opaque root stays still until a fallback exit.
  const style = useAnimatedStyle(() => browseFrame(page, entry.value, 0, fadeOnly));
  const root = useAnimatedStyle(() => browseFrame(page, 1, exit.value, fadeOnly || page === 'series'));
  const underlay = useAnimatedStyle(() => ({
    opacity: active && exit.value === 0 ? 0 : 1,
  }));
  return {style, root, underlay, dismiss};
}

// Inline playback can remove the title before another episode is selected.
// Keep the fade independent of any one native header's lifetime.
export function useEpisodeTextMotion(group: string | null, file: string, instant: boolean) {
  const opacity = useSharedValue(1);
  const previous = useRef({group, file});
  useLayoutEffect(() => {
    const replace = group && previous.current.group === group && previous.current.file !== file;
    previous.current = {group, file};
    if (replace && !instant) {
      opacity.value = .72;
      opacity.value = withTiming(1, {duration: 120, easing: Easing.out(Easing.cubic)});
    } else opacity.value = 1;
  }, [group, file, instant, opacity]);
  return useAnimatedStyle(() => ({opacity: opacity.value}));
}
