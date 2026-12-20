import {useCallback, useLayoutEffect, useRef, useState} from 'react';

type Preview<T> = {from: T; file: any; editions: any[]};

// A preview changes Details immediately without moving ownership of the live stream.
// Native archive registration cannot be interrupted, so serialize it and let the
// superseded operation release its reservation before starting the latest one.
export function useEpisodeSwitch<T>() {
  const [preview, setPreview] = useState<Preview<T> | null>(null);
  const pending = useRef<{controller: AbortController; file: any} | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef(Promise.resolve());

  const abort = useCallback(() => {
    clearTimeout(timer.current);
    pending.current?.controller.abort();
    pending.current = null;
  }, []);
  useLayoutEffect(() => abort, [abort]);

  const cancel = useCallback(() => {
    abort();
    setPreview(null);
  }, [abort]);

  const queue = useCallback((next: Preview<T>, load: (signal: AbortSignal) => Promise<void>) => {
    abort();
    const controller = new AbortController();
    pending.current = {controller, file: next.file};
    setPreview(next);
    timer.current = setTimeout(() => {
      running.current = running.current.then(async () => {
        if (controller.signal.aborted) return;
        try {
          await load(controller.signal);
        } finally {
          if (pending.current?.controller === controller) {
            pending.current = null;
            setPreview(null);
          }
        }
      });
    }, 400);
  }, [abort]);

  return {preview, pending, cancel, queue};
}
