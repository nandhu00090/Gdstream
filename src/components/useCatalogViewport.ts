import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import type {FlatList, NativeScrollEvent, NativeSyntheticEvent} from 'react-native';

// Keep the same rows (and header footprint) under the reader until they return
// to the top. Card artwork and progress can still update in their existing slots.
export function useCatalogViewport<T>(inputs: T, scope: string) {
  const list = useRef<FlatList<any>>(null);
  const [held, setHeld] = useState<{scope: string; inputs: T} | null>(null);
  const current = useRef({scope, inputs});
  const away = useRef(false);
  useLayoutEffect(() => { current.current = {scope, inputs}; }, [scope, inputs]);
  useLayoutEffect(() => {
    away.current = false;
    setHeld(null);
  }, [scope]);

  const hold = useCallback(() => {
    if (away.current) return;
    away.current = true;
    setHeld(current.current);
  }, []);
  const release = useCallback(() => {
    if (!away.current) return;
    away.current = false;
    setHeld(null);
  }, []);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (event.nativeEvent.contentOffset.y > 0) hold();
    else release();
  }, [hold, release]);
  const reset = useCallback(() => {
    list.current?.scrollToOffset({offset: 0, animated: false});
    release();
  }, [release]);
  return {inputs: held?.scope === scope ? held.inputs : inputs, list, hold, onScroll, reset};
}
