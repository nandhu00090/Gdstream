import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import type {FlatList, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent} from 'react-native';

// Keep the same rows (and header footprint) under the reader until they return
// to the top. Card artwork and progress can still update in their existing slots.
export function useCatalogViewport<T>(inputs: T, scope: string, trackHero = false) {
  const list = useRef<Pick<FlatList<any>, 'scrollToOffset'> | null>(null);
  const attachList = useCallback((node: typeof list.current) => { list.current = node; }, []);
  const [held, setHeld] = useState<{scope: string; inputs: T} | null>(null);
  const current = useRef({scope, inputs});
  const away = useRef(false);
  const hero = useRef({height: 0, offset: 0, visible: true});
  const [heroVisible, setHeroVisible] = useState(true);
  const updateHero = useCallback((offset: number) => {
    if (!trackHero) return;
    const state = hero.current;
    state.offset = offset;
    // Let a full return to the top restart the timer. A partial reveal during a fling should stay quiet.
    const visible = offset <= 0 || (state.visible && (!state.height || offset <= state.height));
    if (visible !== state.visible) {
      state.visible = visible;
      setHeroVisible(visible);
    }
  }, [trackHero]);
  const measureHero = useCallback((event: LayoutChangeEvent) => {
    hero.current.height = event.nativeEvent.layout.height;
    updateHero(hero.current.offset);
  }, [updateHero]);
  useLayoutEffect(() => { current.current = {scope, inputs}; }, [scope, inputs]);
  useLayoutEffect(() => {
    away.current = false;
    setHeld(null);
    updateHero(0);
  }, [scope, updateHero]);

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
    const y = event.nativeEvent.contentOffset.y;
    updateHero(y);
    if (y > 0) hold();
    else release();
  }, [hold, release, updateHero]);
  const reset = useCallback(() => {
    list.current?.scrollToOffset({offset: 0, animated: false});
    release();
    updateHero(0);
  }, [release, updateHero]);
  return {inputs: held?.scope === scope ? held.inputs : inputs, attachList, hold, onScroll, reset, heroVisible, measureHero};
}
