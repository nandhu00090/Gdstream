import {useCallback, useLayoutEffect, useRef} from 'react';
import {Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';

const fade = {duration: 140, easing: Easing.linear, reduceMotion: ReduceMotion.Never};
const push = {duration: 200, easing: Easing.out(Easing.cubic)};
const pop = {duration: 180, easing: Easing.inOut(Easing.cubic)};

// One UI-thread phase owns both planes. The grid and every poster stay mounted,
// so Back works even if the original card has been recycled.
export function useSeriesMotion(route: string | null, lightweight: boolean, covered: boolean) {
  const phase = useSharedValue(0);
  const previous = useRef<string | null>(null);
  const closing = useRef<(() => void) | null>(null);
  const active = !!route && !covered;

  useLayoutEffect(() => {
    const opening = active && previous.current !== route;
    previous.current = route;
    if (opening) {
      phase.value = 0;
      phase.value = withTiming(1, lightweight ? fade : push);
    } else if (!active) {
      // Covering the list with Episode Details must not replay Series on return.
      phase.value = route ? 1 : 0;
    }
  }, [route, active, lightweight, phase]);

  useLayoutEffect(() => () => { closing.current = null; }, [route, active]);
  const dismiss = useCallback((goBack: () => void) => {
    if (!active) { goBack(); return; }
    if (closing.current) return;
    const finish = () => {
      if (closing.current === finish) goBack();
    };
    closing.current = finish;
    // Retarget the current phase, including Back before the push has settled.
    phase.value = withTiming(0, lightweight ? fade : pop, finished => {
      if (finished) scheduleOnRN(finish);
    });
  }, [active, lightweight, phase]);

  const screen = useAnimatedStyle(() => {
    const p = phase.value;
    return {
      opacity: p,
      transform: lightweight ? [] : [{translateY: 22 * (1 - p)}, {scale: .94 + .06 * p}],
    };
  });
  const grid = useAnimatedStyle(() => {
    if (lightweight || !active) return {opacity: 1, transform: []};
    const p = phase.value;
    return {opacity: 1 - .28 * p, transform: [{scale: 1 - .03 * p}]};
  });
  return {screen, grid, dismiss};
}
