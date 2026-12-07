import {useCallback, useLayoutEffect, useRef} from 'react';

// Coalesce completed lookups. Flush at the end of a scan even when moving to
// another directory, since completed entries have already been marked fetched.
export function catalogBatch<T>(publish: (entries: Record<string, T>) => void, delay = 300) {
  let pending: Record<string, T> = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    const entries = pending;
    pending = {};
    publish(entries);
  };
  return {
    add(entries: Record<string, T>) {
      Object.assign(pending, entries);
      timer ??= setTimeout(flush, delay);
    },
    flush,
  };
}

// Completed lookups may already be marked fetched when a screen is covered.
// Keep them for the next visible commit, including a scan's final flush.
export function useVisibleCatalogUpdates<T>(visible: boolean, publish: (rows: Record<string, T>) => void) {
  const active = useRef(visible);
  const held = useRef<Record<string, T>>({});
  useLayoutEffect(() => {
    active.current = visible;
    if (visible && Object.keys(held.current).length) {
      publish(held.current);
      held.current = {};
    }
  }, [visible, publish]);
  return useCallback((rows: Record<string, T>) => {
    if (active.current) publish(rows);
    else Object.assign(held.current, rows);
  }, [publish]);
}
