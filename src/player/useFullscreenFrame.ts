import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import type {EdgeInsets, SafeAreaListenerProps} from 'react-native-safe-area-context';

type Size = {width: number; height: number};

// Keep the decoder surface at its inline size while Android still reports the
// outgoing portrait window. Only the root measures the incoming window.
export function useFullscreenFrame(active: boolean, syncHud: (size: Size) => void,
  syncInsets: (insets: EdgeInsets) => void) {
  const root = useRef<Size | null>(null);
  const schedule = useRef<(() => void) | null>(null);
  // A cutout, status bar and navigation bar can each publish insets for the
  // outgoing bounds. Apply only the last sample with the root's frame commit.
  const resizing = useRef(false);
  const pendingInsets = useRef<EdgeInsets | null>(null);
  const measureInsets = useCallback<SafeAreaListenerProps['onChange']>(({insets}) => {
    if (resizing.current) pendingInsets.current = insets;
    else syncInsets(insets);
  }, [syncInsets]);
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
      resizing.current = true;
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => {
        const size = root.current;
        if (!size || (!allowPortrait && size.width <= size.height)) return;
        clearTimeout(fallback);
        allowPortrait = true;
        resizing.current = false;
        if (pendingInsets.current) {
          syncInsets(pendingInsets.current);
          pendingInsets.current = null;
        }
        syncHud(size);
        setFrame(size);
      });
    };
    // Split-screen and orientation-locked windows may never report landscape.
    const fallback = setTimeout(() => { allowPortrait = true; queue(); }, 450);
    schedule.current = queue;
    queue();
    return () => {
      resizing.current = false;
      pendingInsets.current = null;
      schedule.current = null;
      cancelAnimationFrame(pending);
      clearTimeout(fallback);
    };
  }, [active, syncHud, syncInsets]);
  return [active ? frame : null, measure, measureInsets] as const;
}
