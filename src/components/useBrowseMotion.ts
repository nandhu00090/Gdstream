import {useLayoutEffect, useRef} from 'react';
import {Easing, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';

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
