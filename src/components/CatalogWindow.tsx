import React, {createContext, useCallback, useContext, useLayoutEffect, useRef, useState} from 'react';
import {Dimensions, Platform, type ScaledSize, useWindowDimensions} from 'react-native';
import type {EdgeInsets, SafeAreaListenerProps} from 'react-native-safe-area-context';

export const CatalogWindow = createContext<ScaledSize | null>(null);

export function useCatalogWindow() {
  return useContext(CatalogWindow) ?? Dimensions.get('window');
}

// Keep transient WindowManager sizes local to this observer. Publishing them
// through the app root would resize every mounted rail behind the player.
export const CatalogWindowObserver = React.memo(function CatalogWindowObserver({frozen, current, update}: {
  frozen: boolean; current: ScaledSize; update: (size: ScaledSize) => void;
}) {
  const next = useWindowDimensions();
  useLayoutEffect(() => {
    if (!Platform.isTV && (frozen || next.width > next.height)) return;
    if (next.width !== current.width || next.height !== current.height ||
        next.scale !== current.scale || next.fontScale !== current.fontScale) update(next);
  }, [current, frozen, next, update]);
  return null;
});

// Native inset callbacks still arrive on covered screens. Remember only the
// latest measurement and publish it when the screen becomes visible again.
export function useCatalogInsets(active: boolean, initial: EdgeInsets) {
  const [insets, setInsets] = useState(initial);
  const latest = useRef(initial);
  // CatalogSurface can retain the original callback across a covered render.
  const visible = useRef(active);
  const onChange = useCallback<SafeAreaListenerProps['onChange']>(({frame, insets: next}) => {
    if (frame && (frame.width <= 0 || frame.height <= 0)) return;
    const prev = latest.current;
    if (prev.top === next.top && prev.left === next.left && prev.right === next.right && prev.bottom === next.bottom) return;
    latest.current = next;
    if (visible.current) setInsets(next);
  }, []);
  useLayoutEffect(() => {
    visible.current = active;
    if (active) setInsets(latest.current);
  }, [active]);
  return [insets, onChange] as const;
}
