import {useCallback, useLayoutEffect, useRef, useState} from 'react';

type Size = {width: number; height: number};

// Keep the decoder surface at its inline size while Android still reports the
// outgoing portrait window. Only the root measures the incoming window.
export function useFullscreenFrame(active: boolean, syncHud: (size: Size) => void) {
  const root = useRef<Size | null>(null);
  const schedule = useRef<(() => void) | null>(null);
  const [frame, setFrame] = useState<Size | null>(null);
  const measure = useCallback(({width, height}: Size) => {
    if (width <= 0 || height <= 0 ||
        (root.current?.width === width && root.current.height === height)) return;
    root.current = {width, height};
    schedule.current?.();
  }, []);

  useLayoutEffect(() => {
    if (!active) {
      setFrame(null);
      return;
    }
    let pending = 0;
    let allowPortrait = false;
    const queue = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const size = root.current;
        if (!size || (!allowPortrait && size.width <= size.height)) return;
        clearTimeout(fallback);
        allowPortrait = true;
        syncHud(size);
        setFrame(size);
      });
    };
    // Split-screen and orientation-locked windows may never report landscape.
    const fallback = setTimeout(() => { allowPortrait = true; queue(); }, 450);
    schedule.current = queue;
    queue();
    return () => {
      schedule.current = null;
      cancelAnimationFrame(pending);
      clearTimeout(fallback);
    };
  }, [active, syncHud]);
  return [active ? frame : null, measure] as const;
}
