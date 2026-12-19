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
  const anchor = useRef<{scope: string; grid: GridLayout; offset: number} | null>(null);
  const reconcile = useCallback((covered: boolean, grid: GridLayout) => {
    if (covered) {
      if (!anchor.current) anchor.current = {scope, grid, offset: hero.current.offset};
      return;
    }
    const saved = anchor.current;
    anchor.current = null;
    if (!saved || saved.scope !== scope || saved.offset <= 0) return;
    const offset = restoredOffset(saved.grid, grid, saved.offset);
    if (offset !== saved.offset) {
      // The native list clamps at the end of its actual measured content.
      list.current?.scrollToOffset({offset, animated: false});
      updateHero(offset);
    }
  }, [scope, updateHero]);
  return {reconcile, release, inputs: held?.scope === scope ? held.inputs : inputs, attachList, hold, onScroll, reset, heroVisible, measureHero};
}

export type GridLayout = {
  items: readonly unknown[]; key: (item: any) => string;
  header: number; columns: number; row: number;
};

// A held list normally needs no scroll command at all. If the layout changed,
// anchor the nearest surviving card at its previous distance from the top.
export function restoredOffset(before: GridLayout, after: GridLayout, offset: number) {
  if (offset < before.header || !before.items.length || before.row <= 0) return offset;
  if (!after.items.length) return 0;
  const first = Math.min(before.items.length - 1, Math.floor((offset - before.header) / before.row) * before.columns);
  const position = (grid: GridLayout, index: number) => grid.header + Math.floor(index / grid.columns) * grid.row;
  if (before.items === after.items) return Math.max(0, offset + position(after, first) - position(before, first));
  const indices = new Map(after.items.map((item, index) => [after.key(item), index]));
  for (let distance = 0; distance < before.items.length; distance++) {
    for (const index of [first + distance, first - distance]) {
      if (index < 0 || index >= before.items.length) continue;
      const next = indices.get(before.key(before.items[index]));
      if (next !== undefined) return Math.max(0, offset + position(after, next) - position(before, index));
    }
  }
  return 0;
}
